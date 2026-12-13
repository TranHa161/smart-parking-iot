from dataclasses import dataclass, field
from fastapi import WebSocket
from typing import Any
import json
import logging

logger = logging.getLogger("websocket")

# Sự kiện được phát cho mọi trình duyệt (trang khách). Dữ liệu được lọc bỏ trường nhạy cảm.
# RFID_SCANNED chỉ phát trên kênh /ws/staff (không còn trên kênh công khai).
PUBLIC_EVENTS = {
    "SLOT_UPDATED", "SLOT_DISTANCE", "BOOKING_EXPIRED", "BOOKING_CANCELLED",
    "BOOKING_VERIFIED", "ENTRY_EXPIRED", "VEHICLE_EXITED", "GATE_EVENT",
}
SENSITIVE_KEYS = {"card_uid", "phone_number", "total_fee", "reason", "actor_id", "license_plate"}


def _public_view(data: Any) -> Any:
    if isinstance(data, dict):
        return {k: v for k, v in data.items() if k not in SENSITIVE_KEYS}
    return data


@dataclass(frozen=True)
class IssueTarget:
    actor_id: int | None = None
    qr_token: str = field(default="", repr=False)
    slot_id: int | None = None
    conflict: bool = False


class ConnectionManager:
    """Hai nhóm kết nối: public (/ws/parking) và staff (/ws/staff, đã xác thực guard/admin).

    Cờ chế độ cấp thẻ (ISSUE_MODE) gắn theo từng kết nối staff; khi ngắt kết nối sẽ tự xóa.
    """

    def __init__(self):
        self.public: list[WebSocket] = []
        self.staff: list[WebSocket] = []
        self.issue_mode_clients: dict[WebSocket, IssueTarget] = {}

    @property
    def active_connections(self) -> list[WebSocket]:
        return self.public + self.staff

    @property
    def is_issue_mode_active(self) -> bool:
        return len(self.issue_mode_clients) > 0

    def set_issue_mode(self, websocket: WebSocket, enabled: bool, target: IssueTarget = IssueTarget()):
        if enabled and websocket in self.staff:
            self.issue_mode_clients[websocket] = target
        else:
            self.issue_mode_clients.pop(websocket, None)

    @property
    def issue_target(self) -> IssueTarget | None:
        # One reader for the lot. An idle tab must not override a QR or a chosen slot.
        targets = list(self.issue_mode_clients.values())
        selected = {t for t in targets if t.qr_token or t.slot_id is not None}
        if len(selected) > 1:
            return IssueTarget(conflict=True)
        return next(iter(selected), targets[-1] if targets else None)

    async def connect(self, websocket: WebSocket, staff: bool = False):
        await websocket.accept()
        (self.staff if staff else self.public).append(websocket)
        logger.info("WebSocket %s connected. public=%d staff=%d",
                    "staff" if staff else "public", len(self.public), len(self.staff))

    def disconnect(self, websocket: WebSocket):
        self.issue_mode_clients.pop(websocket, None)
        for group in (self.public, self.staff):
            if websocket in group:
                group.remove(websocket)

    async def _send(self, group: list[WebSocket], message: str):
        for connection in list(group):
            try:
                await connection.send_text(message)
            except Exception as e:
                logger.error(f"Lỗi khi gửi WebSocket message: {e}")
                self.disconnect(connection)

    async def broadcast(self, event_type: str, data: Any):
        await self._send(self.staff, json.dumps({"event": event_type, "data": data}, default=str))
        if event_type in PUBLIC_EVENTS:
            await self._send(self.public, json.dumps({"event": event_type, "data": _public_view(data)},
                                                     default=str))


ws_manager = ConnectionManager()
