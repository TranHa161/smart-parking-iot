import asyncio
import glob
import heapq
import json
import logging
import os
import re
import select
import threading
import time
from collections import deque
from datetime import datetime
from typing import Optional

import paho.mqtt.client as mqtt

from app.core.config import settings
from app.core.time import format_utc_iso, utc_now

logger = logging.getLogger("mqtt")

_SLOTS_RE = re.compile(r"SLOTS:([0-2](?:\s*,\s*[0-2])*(?:\s*;\s*[0-9]+(?:\s*,\s*[0-9]+)*)?)")
_RFID_RE = re.compile(r"(?:RFID:|UID:\s*)([0-9A-Fa-f]{4,32})")
_SENSOR_CM_RE = re.compile(r"\[SENSOR\]\s*Xac nhan Slot\s*(\d+):.*?\(Khoang cach:\s*(\d+)\s*cm\)")


def _command_priority(command: str) -> int:
    """Ưu tiên OPEN_GATE lên đầu hàng đợi, tiếp theo là phản hồi RFID, cuối cùng là đèn LED/SYNC."""
    if command == "OPEN_GATE":
        return 0
    if command == "DENY" or command == "SCAN_OK" or command.startswith("FEE:"):
        return 1
    return 2


def parse_slots_payload(raw_values: str) -> tuple[list[int], Optional[list[int]]]:
    """Đọc cả 2 dạng bản tin SLOTS (mục 0.2):
      - Dạng cũ:  s1,s2,s3
      - Dạng mới: s1,s2,s3;d1,d2,d3  (d=999 nghĩa là đo lỗi)
    """
    sections = raw_values.split(";")
    if len(sections) > 2:
        raise ValueError("Invalid SLOTS format: too many ';' separators")

    status_parts = [p.strip() for p in sections[0].split(",") if p.strip()]
    if not status_parts:
        raise ValueError("Empty SLOTS payload")
    codes = [int(p) for p in status_parts]
    if any(c not in (0, 1, 2) for c in codes):
        raise ValueError("SLOTS status code must be 0, 1, or 2")

    distances: Optional[list[int]] = None
    if len(sections) == 2 and sections[1].strip():
        dist_parts = [p.strip() for p in sections[1].split(",") if p.strip()]
        if len(dist_parts) != len(codes):
            raise ValueError("SLOTS distances count does not match slot count")
        distances = [int(p) for p in dist_parts]
        if any(d < 0 for d in distances):
            raise ValueError("SLOTS distance must be non-negative")

    return codes, distances


class MQTTService:
    def __init__(self):
        self.client: Optional[mqtt.Client] = None
        self.is_connected = False
        # Tách riêng trạng thái online của gateway MQTT và cầu nối USB Serial (A8 / F4)
        self.mqtt_gateway_online = False
        self.mqtt_gateway_last_seen: Optional[datetime] = None
        self.usb_gateway_online = False
        self.usb_gateway_last_seen: Optional[datetime] = None

        self.last_scanned_uid: Optional[str] = None
        self.loop: Optional[asyncio.AbstractEventLoop] = None

        # Bộ đệm chống xử lý trùng
        self._last_gateway_slots_state: Optional[tuple] = None
        self._recent_rfid_swipes: dict[str, float] = {}

        # Hàng đợi ưu tiên điều tiết lệnh gửi xuống mạch (cách nhau >= 150ms, OPEN_GATE ưu tiên)
        self._cmd_heap: list[tuple[int, int, str]] = []
        self._cmd_seq: int = 0
        self._cmd_event: Optional[asyncio.Event] = None
        self._cmd_worker_task: Optional[asyncio.Task] = None
        self._last_down_sent_at: float = 0.0

        # Bản tin gần nhất cho trang Thiết bị (chỉ giữ trong bộ nhớ, mất khi khởi động lại)
        self._message_seq = 0
        self._message_lock = threading.Lock()
        self.message_log: deque[dict] = deque(maxlen=200)

        # Cầu nối USB Serial
        self._serial_stop = False
        self._serial_thread: Optional[threading.Thread] = None
        self._serial_fds: dict[str, int] = {}
        self._serial_lock = threading.Lock()

    def record_message(self, direction: str, topic: str, payload: str, source: str = "MQTT"):
        """Ghi một bản tin đã nhận (UP) hoặc đã gửi (DOWN). Được gọi từ cả luồng paho lẫn event loop."""
        with self._message_lock:
            self._message_seq += 1
            self.message_log.append({
                "id": self._message_seq,
                "time": format_utc_iso(utc_now()),
                "direction": direction,
                "source": source,
                "topic": topic,
                "payload": payload[:200],
            })

    def recent_messages(self) -> list[dict]:
        """Mới nhất trước."""
        with self._message_lock:
            return list(reversed(self.message_log))

    @property
    def gateway_online(self) -> bool:
        return self.is_mqtt_gateway_online() or self.usb_gateway_online

    @gateway_online.setter
    def gateway_online(self, value: bool):
        self.mqtt_gateway_online = bool(value)

    @property
    def gateway_last_seen(self) -> Optional[datetime]:
        times = [t for t in (self.mqtt_gateway_last_seen, self.usb_gateway_last_seen) if t is not None]
        return max(times) if times else None

    @gateway_last_seen.setter
    def gateway_last_seen(self, value: Optional[datetime]):
        self.mqtt_gateway_last_seen = value

    def is_mqtt_gateway_online(self, now: Optional[datetime] = None) -> bool:
        """Gateway MQTT được coi là online nếu status='online' hoặc có bản tin MQTT trong 30 giây gần nhất."""
        if self.mqtt_gateway_online:
            return True
        if self.mqtt_gateway_last_seen is not None:
            ref = now or utc_now()
            return (ref - self.mqtt_gateway_last_seen).total_seconds() <= 30
        return False

    def reset_runtime_state(self):
        """Dùng cho test để xóa cache/trạng thái runtime giữa các test case."""
        self.mqtt_gateway_online = False
        self.mqtt_gateway_last_seen = None
        self.usb_gateway_online = False
        self.usb_gateway_last_seen = None
        self.last_scanned_uid = None
        self._last_gateway_slots_state = None
        self._recent_rfid_swipes.clear()
        self._cmd_heap.clear()
        self._last_down_sent_at = 0.0
        self.message_log.clear()

    def set_event_loop(self, loop: asyncio.AbstractEventLoop):
        self.loop = loop
        self.start_command_worker()

    def start_command_worker(self):
        """Khởi chạy task asyncio điều tiết hàng đợi lệnh gửi xuống mạch (không chặn request)."""
        if not self.loop:
            return
        if self._cmd_worker_task and not self._cmd_worker_task.done():
            return
        self._cmd_event = asyncio.Event()
        self._cmd_worker_task = self.loop.create_task(self._command_queue_worker())

    async def stop_command_worker(self):
        if self._cmd_worker_task and not self._cmd_worker_task.done():
            self._cmd_worker_task.cancel()
            try:
                await self._cmd_worker_task
            except asyncio.CancelledError:
                pass
        self._cmd_worker_task = None
        self._cmd_event = None
        self._cmd_heap.clear()

    async def _command_queue_worker(self):
        while True:
            if not self._cmd_heap:
                if self._cmd_event:
                    self._cmd_event.clear()
                    await self._cmd_event.wait()
                else:
                    await asyncio.sleep(0.05)
                continue

            interval_sec = settings.GATEWAY_CMD_INTERVAL_MS / 1000.0
            if self._last_down_sent_at > 0 and interval_sec > 0:
                elapsed = time.monotonic() - self._last_down_sent_at
                if elapsed < interval_sec:
                    await asyncio.sleep(interval_sec - elapsed)
                    # Kiểm tra lại sau khi ngủ: nếu có OPEN_GATE mới vào hàng đợi sẽ được ưu tiên pop trước!

            if not self._cmd_heap:
                continue
            _, _, command = heapq.heappop(self._cmd_heap)
            self._last_down_sent_at = time.monotonic()
            self._send_gateway_down_now(command)

    def _enqueue_command_on_loop(self, command: str):
        self._cmd_seq += 1
        heapq.heappush(self._cmd_heap, (_command_priority(command), self._cmd_seq, command))
        if self._cmd_event:
            self._cmd_event.set()

    def connect(self):
        try:
            # Hỗ trợ cả Paho MQTT v1 và v2; không cố định client_id để tránh đá nhau giữa các instance
            try:
                self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
            except AttributeError:
                self.client = mqtt.Client()

            if settings.MQTT_USERNAME:
                self.client.username_pw_set(settings.MQTT_USERNAME, settings.MQTT_PASSWORD)

            self.client.on_connect = self._on_connect
            self.client.on_disconnect = self._on_disconnect
            self.client.on_message = self._on_message

            logger.info(f"Đang kết nối tới MQTT Broker tại {settings.MQTT_BROKER_HOST}:{settings.MQTT_BROKER_PORT}...")
            self.client.connect_async(
                settings.MQTT_BROKER_HOST,
                settings.MQTT_BROKER_PORT,
                settings.MQTT_KEEP_ALIVE,
            )
            self.client.loop_start()
        except Exception as e:
            logger.warning(f"Không thể kết nối MQTT Broker lúc này: {e}. Hệ thống vẫn chạy ở chế độ offline/giả lập.")

        if settings.ENABLE_USB_SERIAL_BRIDGE:
            self._start_usb_serial_bridge()
        else:
            logger.info("Cầu nối USB Serial đã tắt (ENABLE_USB_SERIAL_BRIDGE=false).")

    def disconnect(self):
        self._serial_stop = True
        self._last_gateway_slots_state = None
        if self._cmd_worker_task and not self._cmd_worker_task.done():
            self._cmd_worker_task.cancel()
        self._cmd_worker_task = None
        with self._serial_lock:
            for port, fd in list(self._serial_fds.items()):
                try:
                    os.close(fd)
                except OSError:
                    pass
            self._serial_fds.clear()
        self.usb_gateway_online = False
        if self.client:
            self.client.loop_stop()
            self.client.disconnect()
            logger.info("Đã ngắt kết nối MQTT Broker.")

    def _start_usb_serial_bridge(self):
        """Tự động đọc/ghi trực tiếp cổng USB Serial của ESP32 nếu cắm vào máy tính (A8/N7)."""
        if os.name == "nt":
            logger.warning(
                "Cầu nối USB Serial (termios) không hỗ trợ trên Windows; "
                "hãy kết nối qua MQTT hoặc đặt ENABLE_USB_SERIAL_BRIDGE=false."
            )
            return
        try:
            import termios  # noqa: F401
        except ImportError:
            logger.warning("Hệ điều hành không có module termios — cầu nối USB Serial không khả dụng.")
            return
        if self._serial_thread and self._serial_thread.is_alive():
            return
        self._serial_stop = False
        self._serial_thread = threading.Thread(target=self._usb_serial_loop, daemon=True)
        self._serial_thread.start()

    @staticmethod
    def _discover_serial_ports() -> list[str]:
        patterns = (
            "/dev/cu.usbserial*",
            "/dev/cu.wchusbserial*",
            "/dev/cu.SLAB_USBtoUART*",
            "/dev/cu.usbmodem*",
            "/dev/ttyUSB*",
            "/dev/ttyACM*",
        )
        found: list[str] = []
        for pat in patterns:
            found.extend(glob.glob(pat))
        return sorted(set(found))

    @staticmethod
    def _open_serial_115200(port: str) -> Optional[int]:
        if os.name == "nt":
            logger.warning("Cầu nối USB Serial (termios) không hỗ trợ trên Windows.")
            return None
        try:
            import termios
            fd = os.open(port, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
            attrs = termios.tcgetattr(fd)
            attrs[0] = 0
            attrs[1] = 0
            attrs[2] = termios.CS8 | termios.CREAD | termios.CLOCAL
            attrs[3] = 0
            attrs[4] = termios.B115200
            attrs[5] = termios.B115200
            termios.tcsetattr(fd, termios.TCSANOW, attrs)
            return fd
        except Exception as exc:
            logger.warning("Không mở được cổng USB Serial %s: %s", port, exc)
            return None

    def _usb_serial_loop(self):
        buffers: dict[str, str] = {}
        last_scan = 0.0

        while not self._serial_stop:
            now = time.monotonic()
            if now - last_scan >= 2.5:
                last_scan = now
                for port in self._discover_serial_ports():
                    with self._serial_lock:
                        already = port in self._serial_fds
                    if not already:
                        fd = self._open_serial_115200(port)
                        if fd is not None:
                            with self._serial_lock:
                                self._serial_fds[port] = fd
                            buffers[port] = ""
                            self.usb_gateway_online = True
                            self.usb_gateway_last_seen = utc_now()
                            logger.info("🔌 [USB Serial] Đã kết nối trực tiếp mạch phần cứng tại %s (115200)", port)
                            if self.loop:
                                asyncio.run_coroutine_threadsafe(
                                    self._handle_gateway_text("parking/gate/status", "online", source="USB"),
                                    self.loop,
                                )

            with self._serial_lock:
                items = list(self._serial_fds.items())

            if not items:
                self.usb_gateway_online = False
                time.sleep(1.5)
                continue

            fds = [fd for _, fd in items]
            fd_to_port = {fd: port for port, fd in items}
            try:
                readable, _, _ = select.select(fds, [], [], 0.3)
            except Exception:
                time.sleep(0.5)
                continue

            for fd in readable:
                port = fd_to_port.get(fd, "")
                try:
                    chunk = os.read(fd, 512)
                    if not chunk:
                        raise OSError("EOF")
                except BlockingIOError:
                    continue
                except OSError:
                    logger.warning("🔌 [USB Serial] Mất kết nối cổng %s", port)
                    with self._serial_lock:
                        self._serial_fds.pop(port, None)
                        if not self._serial_fds:
                            self.usb_gateway_online = False
                    buffers.pop(port, None)
                    try:
                        os.close(fd)
                    except OSError:
                        pass
                    continue

                buf = buffers.get(port, "") + chunk.decode("utf-8", errors="ignore")
                while "\n" in buf or "\r" in buf:
                    sep_idx = min(i for i in (buf.find("\n"), buf.find("\r")) if i != -1)
                    line = buf[:sep_idx].strip()
                    buf = buf[sep_idx + 1 :]
                    if line:
                        self._process_serial_line(line)
                buffers[port] = buf[-256:]

    def _process_serial_line(self, line: str):
        if not self.loop:
            return
        # Bỏ qua các dòng echo hướng xuống từ máy tính hoặc server
        if line.startswith("[DOWN]") or line.startswith("[PC -> STM32]") or line.startswith("[RX <- ESP32]"):
            return

        self.usb_gateway_online = True
        self.usb_gateway_last_seen = utc_now()

        # F4 / A8: Khi gateway MQTT đang online thì bỏ qua RFID: và SLOTS: đọc từ USB để tránh xử lý 2 lần
        mqtt_online = self.is_mqtt_gateway_online()

        m_slots = _SLOTS_RE.search(line)
        if m_slots:
            if mqtt_online:
                logger.debug("🔌 [USB Serial] Bỏ qua SLOTS từ USB vì MQTT gateway đang online: %s", line)
                return
            cmd = f"SLOTS:{m_slots.group(1).replace(' ', '')}"
            fut = asyncio.run_coroutine_threadsafe(
                self._handle_gateway_text("parking/gate/up", cmd, source="USB"), self.loop
            )
            fut.add_done_callback(self._report_result)
            return

        m_rfid = _RFID_RE.search(line)
        if m_rfid and ("RFID:" in line or "[RFID]" in line):
            if mqtt_online:
                logger.info("🔌 [USB Serial] Bỏ qua RFID từ USB vì MQTT gateway đang online: %s", m_rfid.group(1))
                return
            cmd = f"RFID:{m_rfid.group(1).upper()}"
            logger.info("🔌 [USB Serial] Nhận quẹt thẻ từ mạch: %s", cmd)
            fut = asyncio.run_coroutine_threadsafe(
                self._handle_gateway_text("parking/gate/up", cmd, source="USB"), self.loop
            )
            fut.add_done_callback(self._report_result)
            return

        m_cm = _SENSOR_CM_RE.search(line)
        if m_cm:
            slot_hw_idx = int(m_cm.group(1))
            cm_val = float(m_cm.group(2))
            fut = asyncio.run_coroutine_threadsafe(
                self._update_slot_distance_only(slot_hw_idx, cm_val), self.loop
            )
            fut.add_done_callback(self._report_result)
            return

        if line == "BOOT" or line.endswith(" BOOT"):
            if mqtt_online:
                return
            fut = asyncio.run_coroutine_threadsafe(
                self._handle_gateway_text("parking/gate/up", "BOOT", source="USB"), self.loop
            )
            fut.add_done_callback(self._report_result)

    async def _update_slot_distance_only(self, slot_hw_idx: int, cm_val: float):
        """Chỉ cập nhật khoảng cách lên Web qua sự kiện SLOT_DISTANCE, không phát lệnh LED (N4)."""
        from sqlalchemy import select
        from app.api.websocket import ws_manager
        from app.models.models import Slot
        from app.services import parking_state

        async with parking_state.AsyncSessionLocal() as db:
            slot = await db.scalar(select(Slot).where(Slot.hw_index == slot_hw_idx))
            if not slot:
                return
            slot.distance_cm = cm_val
            slot.distance_measured = True
            await db.commit()
            payload = {
                "id": slot.id,
                "hw_index": slot.hw_index,
                "code": slot.code,
                "distance_cm": slot.distance_cm,
                "distance_measured": True,
            }
        await ws_manager.broadcast("SLOT_DISTANCE", payload)

    def _on_connect(self, client, userdata, flags, rc, properties=None):
        if rc == 0:
            self.is_connected = True
            logger.info("✅ Đã kết nối thành công tới MQTT Broker!")
            # 1. Topic JSON (Simulator / API chuẩn)
            client.subscribe("parking/slot/+/occupancy")
            client.subscribe("parking/gate/rfid_read")
            # 2. Topic Text (Cầu nối UART <-> MQTT của ESP32 + STM32F401RE)
            client.subscribe("parking/gate/up")
            client.subscribe("parking/gate/status")
        else:
            logger.error(f"Kết nối MQTT Broker thất bại, mã lỗi rc={rc}")

    def _on_disconnect(self, client, userdata, disconnect_flags, reason_code, properties=None):
        self.is_connected = False
        self.mqtt_gateway_online = False
        logger.warning(f"Bị mất kết nối với MQTT Broker (reason={reason_code})")

    def _on_message(self, client, userdata, msg):
        if not self.loop:
            return
        try:
            text = msg.payload.decode("utf-8").strip()
            self.record_message("UP", msg.topic, text)
            if msg.topic in ("parking/gate/up", "parking/gate/status"):
                if not text:
                    return
                coroutine = self._handle_gateway_text(msg.topic, text, source="MQTT")
            else:
                payload = json.loads(text)
                if not isinstance(payload, dict):
                    raise ValueError("Payload must be an object")
                if msg.topic.startswith("parking/slot/") and msg.topic.endswith("/occupancy"):
                    coroutine = self._handle_occupancy(msg.topic, payload)
                elif msg.topic == "parking/gate/rfid_read":
                    coroutine = self._handle_rfid(payload)
                else:
                    return
            future = asyncio.run_coroutine_threadsafe(coroutine, self.loop)
            future.add_done_callback(self._report_result)
        except (UnicodeDecodeError, ValueError):
            logger.warning("MQTT payload không hợp lệ trên topic %s", msg.topic)

    @staticmethod
    def _report_result(future):
        try:
            future.result()
        except Exception:
            logger.exception("Không thể xử lý sự kiện MQTT")

    async def _handle_occupancy(self, topic: str, payload: dict):
        from sqlalchemy import select
        from app.models.models import Slot
        from app.schemas.schemas import OccupancyEvent
        from app.services.parking_state import dispatch, state_transaction, sync_slot

        event = OccupancyEvent.model_validate(payload)
        slot_ref = int(topic.split("/")[2])
        if event.slot_id is not None and event.slot_id != slot_ref:
            raise ValueError("slot_id does not match topic")
        events = []
        async with state_transaction() as db:
            slot = await db.scalar(select(Slot).where(Slot.hw_index == slot_ref)) or await db.get(Slot, slot_ref)
            if not slot:
                raise ValueError("Unknown slot")
            slot.physical_occupied = event.occupied
            slot.distance_cm = event.distance_cm
            slot.distance_measured = True
            await sync_slot(db, slot, events)
        await dispatch(events)

    async def _handle_rfid(self, payload: dict):
        from app.schemas.schemas import GateRfidEvent
        from app.services.gate_service import process_rfid_swipe

        event = GateRfidEvent.model_validate(payload)
        await process_rfid_swipe(event.gate, event.card_uid)

    async def _handle_gateway_text(self, topic: str, line: str, *, source: str = "MQTT"):
        """Xử lý giao thức dòng lệnh từ ESP32 Gateway (parking/gate/up, parking/gate/status)."""
        from app.api.websocket import ws_manager

        now = utc_now()
        if source == "USB":
            self.record_message("UP", topic, line, source)
        if topic == "parking/gate/status":
            logger.info("Trạng thái Gateway (%s): %s", source, line)
            online = line.strip().lower() == "online"
            if source == "MQTT":
                self.mqtt_gateway_online = online
                self.mqtt_gateway_last_seen = now
            else:
                self.usb_gateway_online = online
                self.usb_gateway_last_seen = now
            self._last_gateway_slots_state = None
            await ws_manager.broadcast(
                "GATEWAY_STATUS",
                {
                    "online": self.gateway_online,
                    "mqtt_gateway_online": self.is_mqtt_gateway_online(now),
                    "usb_gateway_online": self.usb_gateway_online,
                    "last_seen": format_utc_iso(self.gateway_last_seen),
                },
            )
            if online:
                await self._sync_reserved_slots_to_gateway()
            return

        if source == "MQTT":
            self.mqtt_gateway_online = True
            self.mqtt_gateway_last_seen = now
        else:
            self.usb_gateway_online = True
            self.usb_gateway_last_seen = now

        if line == "BOOT":
            logger.info("STM32 khởi động (BOOT) -> đồng bộ trạng thái giữ chỗ xuống mạch")
            self._last_gateway_slots_state = None
            await self._sync_reserved_slots_to_gateway()
        elif line.startswith("SLOTS:"):
            await self._handle_gateway_slots(line[6:])
        elif line.startswith("RFID:"):
            await self._handle_gateway_rfid(line[5:])
        else:
            logger.warning("Bỏ qua dòng lệnh không xác định trên %s: %s", topic, line)

    async def _sync_reserved_slots_to_gateway(self):
        from sqlalchemy import select
        from app.models.models import Slot, SlotStatus
        from app.services.parking_state import dispatch, expire_holds, state_transaction

        events = []
        reserved_hw_indices = []
        async with state_transaction() as db:
            await expire_holds(db, events)
            slots = (await db.scalars(select(Slot).order_by(Slot.hw_index.asc(), Slot.id.asc()))).all()
            for slot in slots:
                if slot.status == SlotStatus.RESERVED and not slot.physical_occupied:
                    reserved_hw_indices.append(slot.hw_index)
        await dispatch(events)
        for hw_idx in reserved_hw_indices:
            self.publish_gateway_down(f"RESERVE:{hw_idx}")

    async def _handle_gateway_slots(self, raw_values: str):
        """Cập nhật trạng thái cảm biến từ bản tin SLOTS (hỗ trợ dạng cũ & dạng mới kèm khoảng cách)."""
        from sqlalchemy import select
        from app.models.models import Slot, SlotStatus
        from app.services.parking_state import dispatch, expire_holds, state_transaction, sync_slot

        codes, distances = parse_slots_payload(raw_values)
        cache_key = (tuple(codes), tuple(distances) if distances is not None else None)
        if cache_key == self._last_gateway_slots_state:
            return

        events = []
        fixup_commands = []
        async with state_transaction() as db:
            await expire_holds(db, events)
            slots_by_hw = {
                s.hw_index: s
                for s in (await db.scalars(select(Slot).order_by(Slot.hw_index.asc()))).all()
            }
            for idx, code in enumerate(codes, start=1):
                slot = slots_by_hw.get(idx)
                if not slot:
                    continue
                occupied = code == 2
                prev_occupied = slot.physical_occupied
                prev_dist = slot.distance_cm
                prev_measured = bool(slot.distance_measured)

                if distances is not None:
                    d_val = distances[idx - 1]
                    if d_val == 999:
                        slot.distance_measured = False
                        slot.distance_cm = 0.0
                    else:
                        slot.distance_measured = True
                        slot.distance_cm = float(d_val)
                else:
                    slot.distance_measured = False
                    slot.distance_cm = 0.0

                if prev_occupied != occupied:
                    slot.physical_occupied = occupied
                    await sync_slot(db, slot, events)
                else:
                    if (
                        slot.distance_cm != prev_dist
                        or bool(slot.distance_measured) != prev_measured
                    ):
                        events.append((
                            "SLOT_DISTANCE",
                            {
                                "id": slot.id,
                                "hw_index": slot.hw_index,
                                "code": slot.code,
                                "distance_cm": slot.distance_cm,
                                "distance_measured": bool(slot.distance_measured),
                            },
                        ))
                    if not occupied:
                        # Đồng bộ lại cờ giữ chỗ trên STM32 nếu lệch với DB
                        if slot.status == SlotStatus.RESERVED and code == 0:
                            fixup_commands.append(f"RESERVE:{slot.hw_index}")
                        elif slot.status == SlotStatus.AVAILABLE and code == 1:
                            fixup_commands.append(f"CANCEL:{slot.hw_index}")

        self._last_gateway_slots_state = cache_key
        await dispatch(events)
        for cmd in fixup_commands:
            self.publish_gateway_down(cmd)

    def _is_duplicate_rfid(self, card_uid: str) -> bool:
        """Chống xử lý trùng cùng 1 UID trong vòng RFID_DEDUP_SECONDS (mặc định 2 giây)."""
        dedup_sec = settings.RFID_DEDUP_SECONDS
        if dedup_sec <= 0:
            return False
        now_mono = time.monotonic()
        # Dọn các mục cũ
        expired = [k for k, ts in self._recent_rfid_swipes.items() if now_mono - ts > dedup_sec * 5]
        for k in expired:
            self._recent_rfid_swipes.pop(k, None)
        last_ts = self._recent_rfid_swipes.get(card_uid)
        if last_ts is not None and (now_mono - last_ts) < dedup_sec:
            return True
        self._recent_rfid_swipes[card_uid] = now_mono
        return False

    async def _handle_gateway_rfid(self, raw_uid: str):
        """Xử lý bản tin RFID:<UID> từ 1 đầu đọc RC522 theo đúng bảng quyết định 0.4."""
        from app.api.websocket import ws_manager
        from app.services.gate_service import handle_gateway_rfid_swipe

        card_uid = raw_uid.strip().upper()
        if not card_uid:
            raise ValueError("Empty RFID UID")

        if self._is_duplicate_rfid(card_uid):
            logger.info("Bỏ qua lần quẹt RFID trùng lặp trong %.1fs: %s", settings.RFID_DEDUP_SECONDS, card_uid)
            return None

        target = ws_manager.issue_target
        return await handle_gateway_rfid_swipe(card_uid, issue_mode=target is not None, target=target)

    def _has_gateway_transport(self) -> bool:
        if self.client and self.is_connected:
            return True
        with self._serial_lock:
            return bool(self._serial_fds)

    def _send_gateway_down_now(self, command: str) -> bool:
        """Gửi trực tiếp 1 dòng lệnh xuống MQTT (parking/gate/down) và USB Serial (nếu có)."""
        topic = "parking/gate/down"
        sent = False
        if self.client and self.is_connected:
            info = self.client.publish(topic, command, qos=1)
            logger.info("Đã phát MQTT tới [%s]: %s", topic, command)
            sent = info.rc == mqtt.MQTT_ERR_SUCCESS
            if sent:
                self.record_message("DOWN", topic, command)

        with self._serial_lock:
            serial_items = list(self._serial_fds.items())
        for port, fd in serial_items:
            try:
                os.write(fd, f"{command}\n".encode("utf-8"))
                logger.info("🔌 [USB Serial -> %s]: %s", port, command)
                self.record_message("DOWN", topic, command, "USB")
                sent = True
            except OSError:
                pass

        if not sent:
            logger.info("[Offline Mode] Lệnh xuống Gateway [%s]: %s", topic, command)
        return sent

    def publish_gateway_down(self, command: str) -> bool:
        """Đưa lệnh vào hàng đợi ưu tiên (cách nhau >= 150ms, OPEN_GATE ưu tiên) không chặn request (A4)."""
        if self.loop and self._cmd_worker_task and not self._cmd_worker_task.done():
            try:
                running = asyncio.get_running_loop()
            except RuntimeError:
                running = None
            if running is self.loop:
                self._enqueue_command_on_loop(command)
            else:
                self.loop.call_soon_threadsafe(self._enqueue_command_on_loop, command)
            return self._has_gateway_transport()
        return self._send_gateway_down_now(command)

    def publish_barrier_command(self, gate: str = "IN", action: str = "OPEN", duration_seconds: int = 5):
        """Gửi lệnh mở/đóng động cơ Servo Barrier (hỗ trợ cả JSON Simulator và Text Gateway)."""
        topic = "parking/gate/barrier_cmd"
        payload = json.dumps({
            "gate": gate,
            "action": action,
            "duration_seconds": duration_seconds,
        })
        down_sent = False
        if action == "OPEN":
            down_sent = self.publish_gateway_down("OPEN_GATE")
        if self.client and self.is_connected:
            info = self.client.publish(topic, payload, qos=1)
            logger.info(f"Đã phát MQTT tới [{topic}]: {payload}")
            if info.rc == mqtt.MQTT_ERR_SUCCESS:
                self.record_message("DOWN", topic, payload)
            # OPEN_GATE on gate/down controls the real reader, barrier_cmd is for the simulator.
            return down_sent if action == "OPEN" else info.rc == mqtt.MQTT_ERR_SUCCESS
        logger.info(f"[Offline Mode] Lệnh Barrier được tạo: {payload}")
        return down_sent

    def publish_led_command(self, hw_index: int, color: str):
        """Gửi lệnh đổi màu đèn LED slot theo hw_index (GREEN, YELLOW, RED)."""
        topic = f"parking/slot/{hw_index}/led_cmd"
        payload = json.dumps({
            "slot_id": hw_index,
            "hw_index": hw_index,
            "color": color,
        })
        if color == "YELLOW":
            self.publish_gateway_down(f"RESERVE:{hw_index}")
        elif color == "GREEN":
            self.publish_gateway_down(f"CANCEL:{hw_index}")
        if self.client and self.is_connected:
            info = self.client.publish(topic, payload, qos=1)
            logger.info(f"Đã phát MQTT tới [{topic}]: {payload}")
            if info.rc == mqtt.MQTT_ERR_SUCCESS:
                self.record_message("DOWN", topic, payload)
            return info.rc == mqtt.MQTT_ERR_SUCCESS
        logger.info(f"[Offline Mode] Lệnh đổi đèn LED slot hw_index={hw_index} sang {color}")
        return False


mqtt_service = MQTTService()
