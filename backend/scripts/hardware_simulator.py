#!/usr/bin/env python3
"""
hardware_simulator.py — Mô phỏng mạch STM32F401RE + ESP32 Gateway theo giao thức Text (mục 0.2).

Topics:
  - Mạch -> Server : parking/gate/up      (BOOT, SLOTS:s1,s2,s3[;d1,d2,d3], RFID:<UID>)
  - Server -> Mạch : parking/gate/down    (OPEN_GATE, DENY, FEE:<n>, SCAN_OK, RESERVE:<n>, CANCEL:<n>, SYNC)
  - Trạng thái     : parking/gate/status  ("online"/"offline", retained + LWT)

Ví dụ chạy:
  python scripts/hardware_simulator.py
  python scripts/hardware_simulator.py --host localhost --port 1883 --single-slot --with-distance
"""

import argparse
import sys
import threading
import time
import paho.mqtt.client as mqtt


class HardwareSimulator:
    def __init__(
        self,
        *,
        host: str = "localhost",
        port: int = 1883,
        username: str = "",
        password: str = "",
        slot_count: int = 3,
        single_slot: bool = False,
        with_distance: bool = False,
        heartbeat_sec: float = 10.0,
    ):
        self.host = host
        self.port = port
        self.username = username
        self.password = password
        self.slot_count = slot_count
        self.single_slot = single_slot
        self.with_distance = with_distance
        self.heartbeat_sec = heartbeat_sec

        self.occupied = [False] * slot_count
        self.reserved = [False] * slot_count
        self.distances = [120] * slot_count

        self.barrier_open = False
        self.waiting_reply = False
        self.wait_deadline = 0.0
        self.lcd_l1 = "SMART PARKING"
        self.lcd_l2 = f"SLOT TRONG: {slot_count}/{slot_count}"

        self._lock = threading.Lock()
        self._busy_until = 0.0
        self._stop_event = threading.Event()
        self.client: mqtt.Client | None = None

    def _slot_codes(self) -> list[int]:
        codes = []
        for i in range(self.slot_count):
            if self.occupied[i]:
                codes.append(2)
            elif self.reserved[i]:
                codes.append(1)
            else:
                codes.append(0)
        return codes

    def format_slots_line(self) -> str:
        codes_str = ",".join(str(c) for c in self._slot_codes())
        if self.with_distance:
            dist_str = ",".join(str(d) for d in self.distances)
            return f"SLOTS:{codes_str};{dist_str}"
        return f"SLOTS:{codes_str}"

    def _publish_up(self, line: str):
        if self.client and self.client.is_connected():
            self.client.publish("parking/gate/up", line, qos=1)
            print(f"\n📤 [UP]   {line}")
        else:
            print(f"\n⚠️  [DROP] {line} (MQTT offline)")

    def _on_connect(self, client, userdata, flags, rc, properties=None):
        if rc == 0:
            print("\n" + "=" * 64)
            print("✅ [SIMULATOR] Đã kết nối MQTT Broker!")
            print(f"   Giao thức: Text UART/MQTT | {self.slot_count} slot | "
                  f"single-slot={'ON' if self.single_slot else 'OFF'} | "
                  f"distance={'ON' if self.with_distance else 'OFF'}")
            print("=" * 64)
            client.publish("parking/gate/status", "online", qos=1, retain=True)
            client.subscribe("parking/gate/down", qos=1)
            self._publish_up("BOOT")
            self._publish_up(self.format_slots_line())
        else:
            print(f"❌ Kết nối MQTT thất bại, rc={rc}")

    def _on_message(self, client, userdata, msg):
        if msg.topic != "parking/gate/down":
            return
        cmd = msg.payload.decode("utf-8", errors="ignore").strip()
        if not cmd:
            return

        now = time.monotonic()
        with self._lock:
            if self.single_slot and now < self._busy_until:
                print(f"\n🗑️  [DROPPED - single-slot busy] Bỏ mất lệnh: {cmd}")
                return
            if self.single_slot:
                # Giả lập firmware cũ bận xử lý ~100 ms (đo siêu âm / LCD)
                self._busy_until = now + 0.10

        self._handle_down_command(cmd)

    def _open_barrier(self):
        self.barrier_open = True
        print("   🚧 [SERVO SG90] MỞ BARRIER (90°) — sẽ tự đóng sau 4 giây")

        def auto_close():
            time.sleep(4.0)
            self.barrier_open = False
            print("\n   ⬇️  [SERVO SG90] Tự động ĐÓNG BARRIER (0°)")

        threading.Thread(target=auto_close, daemon=True).start()

    def _handle_down_command(self, cmd: str):
        print(f"\n📥 [DOWN] {cmd}")
        if cmd == "OPEN_GATE":
            self.waiting_reply = False
            self.lcd_l1, self.lcd_l2 = "MOI QUA CONG", "XIN CAM ON"
            print("   🔊 Buzzer: BÍP (1 tiếng) | LCD: MOI QUA CONG")
            self._open_barrier()
        elif cmd == "DENY":
            self.waiting_reply = False
            self.lcd_l1, self.lcd_l2 = "THE KHONG HOP LE", "LIEN HE BAO VE"
            print("   🔊 Buzzer: BÍP-BÍP-BÍP (3 tiếng) | LCD: THE KHONG HOP LE / LIEN HE BAO VE")
        elif cmd.startswith("FEE:"):
            self.waiting_reply = False
            fee = cmd[4:].strip()
            self.lcd_l1, self.lcd_l2 = "PHI GUI XE:", f"{fee} VND"
            print(f"   🔊 Buzzer: BÍP-BÍP (2 tiếng) | LCD: PHI GUI XE: {fee} VND")
        elif cmd == "SCAN_OK":
            self.waiting_reply = False
            self.lcd_l1, self.lcd_l2 = "DA NHAN THE", "CHO CAP THE..."
            print("   🔊 Buzzer: Bíp ngắn | LCD: DA NHAN THE")
        elif cmd.startswith("RESERVE:"):
            idx = self._parse_idx(cmd[8:])
            if idx is not None:
                self.reserved[idx] = True
                print(f"   🟡 Slot {idx + 1}: Đèn VÀNG (Giữ chỗ)")
                self._publish_up(self.format_slots_line())
        elif cmd.startswith("CANCEL:"):
            idx = self._parse_idx(cmd[7:])
            if idx is not None:
                self.reserved[idx] = False
                print(f"   🟢 Slot {idx + 1}: Hủy giữ chỗ")
                self._publish_up(self.format_slots_line())
        elif cmd == "SYNC":
            self._publish_up(self.format_slots_line())
        else:
            print(f"   ℹ️  Lệnh không nhận diện (bỏ qua): {cmd}")

    def _parse_idx(self, s: str) -> int | None:
        try:
            n = int(s.strip())
            if 1 <= n <= self.slot_count:
                return n - 1
        except ValueError:
            pass
        return None

    def _background_loop(self):
        next_hb = time.monotonic() + self.heartbeat_sec
        while not self._stop_event.is_set():
            now = time.monotonic()
            if self.waiting_reply and now >= self.wait_deadline:
                self.waiting_reply = False
                self.lcd_l1, self.lcd_l2 = "SERVER TIMEOUT", "THU LAI SAU"
                print("\n⏱️  [LCD] SERVER TIMEOUT — THU LAI SAU (quá 5 giây không nhận phản hồi!)")
            if now >= next_hb:
                next_hb = now + self.heartbeat_sec
                if self.client and self.client.is_connected():
                    self.client.publish("parking/gate/up", self.format_slots_line(), qos=0)
            time.sleep(0.2)

    def swipe_card(self, uid: str):
        uid = uid.strip().upper()
        if not uid:
            return
        self.waiting_reply = True
        self.wait_deadline = time.monotonic() + 5.0
        self.lcd_l1, self.lcd_l2 = "DANG XU LY...", f"UID:{uid[:12]}"
        self._publish_up(f"RFID:{uid}")

    def set_slot_occupied(self, slot_num: int, occupied: bool, distance_cm: int | None = None):
        idx = slot_num - 1
        if not (0 <= idx < self.slot_count):
            print(f"❌ Slot phải từ 1 đến {self.slot_count}")
            return
        self.occupied[idx] = occupied
        if occupied:
            self.reserved[idx] = False
        self.distances[idx] = distance_cm if distance_cm is not None else (8 if occupied else 120)
        self._publish_up(self.format_slots_line())

    def print_dashboard(self):
        codes = self._slot_codes()
        icons = {0: "🟢 TRỐNG", 1: "🟡 GIỮ CHỖ", 2: "🔴 CÓ XE"}
        print("\n" + "-" * 56)
        print("🚗 [TRẠNG THÁI MÔ HÌNH STM32 + ESP32 SIMULATOR]")
        for i in range(self.slot_count):
            print(f"   Slot {i + 1}: {icons[codes[i]]:<14} | Khoảng cách: {self.distances[i]} cm")
        print(f"   Barrier : {'OPEN 🚧' if self.barrier_open else 'CLOSED ⬇️'}")
        print(f"   LCD     : [{self.lcd_l1}] / [{self.lcd_l2}]")
        print("-" * 56)

    def start(self):
        try:
            self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
        except AttributeError:
            self.client = mqtt.Client()

        if self.username:
            self.client.username_pw_set(self.username, self.password)
        self.client.will_set("parking/gate/status", "offline", qos=1, retain=True)
        self.client.on_connect = self._on_connect
        self.client.on_message = self._on_message

        print(f"Đang kết nối MQTT Broker tại {self.host}:{self.port}...")
        try:
            self.client.connect(self.host, self.port, 60)
        except Exception as e:
            print(f"❌ Không thể kết nối MQTT Broker: {e}")
            sys.exit(1)

        self.client.loop_start()
        threading.Thread(target=self._background_loop, daemon=True).start()
        time.sleep(0.8)

        menu = f"""
================= MÔ PHỎNG MẠCH (GIAO THỨC TEXT 0.2) =================
  r <UID>        : Quẹt thẻ RFID (vd: r CARD1 hoặc r 04A1B2C3D4E5F6)
  p <1..{self.slot_count}> [cm] : Xe ĐỖ vào slot (vd: p 1 hoặc p 1 9)
  l <1..{self.slot_count}> [cm] : Xe RỜI khỏi slot (vd: l 1)
  b              : Gửi lại BOOT (mô phỏng STM32 khởi động lại)
  s              : Gửi ngay SLOTS
  d              : Xem trạng thái mạch & LCD hiện tại
  q              : Thoát
======================================================================
Lệnh> """
        try:
            while True:
                raw = input(menu).strip()
                if not raw:
                    continue
                parts = raw.split()
                cmd = parts[0].lower()
                if cmd == "q":
                    break
                elif cmd == "d":
                    self.print_dashboard()
                elif cmd == "b":
                    self._publish_up("BOOT")
                elif cmd == "s":
                    self._publish_up(self.format_slots_line())
                elif cmd == "r":
                    uid = parts[1] if len(parts) > 1 else "CARD1"
                    self.swipe_card(uid)
                elif cmd in ("p", "l") and len(parts) >= 2:
                    try:
                        slot_num = int(parts[1])
                        dist = int(parts[2]) if len(parts) >= 3 else None
                        self.set_slot_occupied(slot_num, occupied=(cmd == "p"), distance_cm=dist)
                    except ValueError:
                        print("❌ Cú pháp: p <slot> [cm] hoặc l <slot> [cm]")
                else:
                    print("❌ Lệnh không hợp lệ.")
        except (KeyboardInterrupt, EOFError):
            pass
        finally:
            self._stop_event.set()
            if self.client:
                self.client.publish("parking/gate/status", "offline", qos=1, retain=True)
                time.sleep(0.2)
                self.client.loop_stop()
                self.client.disconnect()
            print("Đã dừng simulator.")


def main():
    parser = argparse.ArgumentParser(description="Smart Parking STM32/ESP32 Text Protocol Simulator")
    parser.add_argument("--host", default="localhost", help="MQTT Broker host (mặc định: localhost)")
    parser.add_argument("--port", type=int, default=1883, help="MQTT Broker port (mặc định: 1883)")
    parser.add_argument("--user", default="", help="MQTT username")
    parser.add_argument("--password", default="", help="MQTT password")
    parser.add_argument("--slots", type=int, default=3, help="Số slot cảm biến (mặc định: 3)")
    parser.add_argument(
        "--single-slot",
        action="store_true",
        help="Mô phỏng firmware cũ chỉ giữ 1 lệnh chờ (bỏ lệnh tới khi đang bận)",
    )
    parser.add_argument(
        "--with-distance",
        action="store_true",
        help="Gửi SLOTS dạng mới kèm khoảng cách (SLOTS:s1,s2,s3;d1,d2,d3)",
    )
    parser.add_argument("--heartbeat", type=float, default=10.0, help="Chu kỳ nhịp tim SLOTS (giây)")
    args = parser.parse_args()

    sim = HardwareSimulator(
        host=args.host,
        port=args.port,
        username=args.user,
        password=args.password,
        slot_count=args.slots,
        single_slot=args.single_slot,
        with_distance=args.with_distance,
        heartbeat_sec=args.heartbeat,
    )
    sim.start()


if __name__ == "__main__":
    main()
