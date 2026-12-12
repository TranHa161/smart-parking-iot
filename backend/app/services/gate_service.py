import math
from datetime import timedelta
from fastapi import HTTPException
from sqlalchemy import func, select

from app.core.config import settings
from app.core.time import format_utc_iso, utc_now
from app.models.models import (
    Booking,
    BookingStatus,
    GateEvent,
    GateEventType,
    ParkingSession,
    PaymentStatus,
    RfidCard,
    SessionStatus,
    Slot,
)
from app.services.audit import log_gate_event
from app.services.booking_service import claim_available_slot, get_assignable_card
from app.services.mqtt_service import mqtt_service
from app.services.parking_state import dispatch, expire_holds, state_transaction, sync_slot


async def ensure_registered_card(
    db,
    card_uid: str,
    *,
    actor_id: int | None = None,
    source: str = "DEVICE",
    detail: str | None = None,
) -> tuple[RfidCard, bool]:
    """Đăng ký thẻ mới vào kho (ACTIVE) nếu chưa tồn tại. Trả (card, newly_registered)."""
    uid = card_uid.strip().upper()
    existing = await db.scalar(select(RfidCard).where(RfidCard.card_uid == uid))
    if existing:
        return existing, False
    card = RfidCard(card_uid=uid, status="ACTIVE")
    db.add(card)
    await db.flush()
    log_gate_event(
        db,
        GateEventType.CARD_REGISTERED,
        actor_id=actor_id,
        source=source,
        card_uid=uid,
        detail=detail,
    )
    return card, True


async def register_card(card_uid: str, actor_id: int | None = None):
    card_uid = card_uid.strip().upper()
    async with state_transaction() as db:
        existing = await db.scalar(select(RfidCard).where(RfidCard.card_uid == card_uid))
        if existing:
            raise HTTPException(409, "Thẻ đã được đăng ký")
        await ensure_registered_card(db, card_uid, actor_id=actor_id, source="WEB")
    return {"card_uid": card_uid, "status": "ACTIVE"}


async def assign_walk_in(card_uid: str, slot_id: int | None = None, actor_id: int | None = None):
    events = []
    async with state_transaction() as db:
        await expire_holds(db, events)
        card = await get_assignable_card(db, card_uid)
        slot = await claim_available_slot(db, slot_id)
        card.status = "ASSIGNED"
        parking = ParkingSession(
            card_uid=card.card_uid,
            slot_id=slot.id,
            issued_by=actor_id,
            authorized_until=utc_now() + timedelta(minutes=settings.ENTRY_AUTHORIZATION_MINUTES),
        )
        db.add(parking)
        await sync_slot(db, slot, events)
        log_gate_event(
            db,
            GateEventType.WALK_IN_ISSUED,
            actor_id=actor_id,
            card_uid=card.card_uid,
            session_id=parking.id,
            detail=f"Khách vãng lai -> {slot.code}",
        )
        result = {
            "success": True,
            "session_id": parking.id,
            "slot_id": slot.id,
            "card_uid": card.card_uid,
            "authorized_until": format_utc_iso(parking.authorized_until),
        }
    await dispatch(events)
    return result


async def process_rfid_swipe(gate: str, card_uid: str, actor_id=None, source="DEVICE"):
    if gate not in {"IN", "OUT"}:
        raise HTTPException(422, "Cổng phải là IN hoặc OUT")
    card_uid = card_uid.strip().upper()
    events = []
    open_gate = False
    error = None
    result = None
    async with state_transaction() as db:
        await expire_holds(db, events)
        card = await db.scalar(select(RfidCard).where(RfidCard.card_uid == card_uid))
        if not card or card.status == "BLOCKED":
            error = HTTPException(403, "Thẻ chưa đăng ký hoặc bị khóa")
        else:
            parking = await db.scalar(
                select(ParkingSession).where(
                    ParkingSession.card_uid == card_uid,
                    ParkingSession.time_out.is_(None),
                )
            )
            if not parking:
                error = HTTPException(409, "Thẻ chưa được cấp quyền vào hoặc không có lượt hoạt động")
            elif gate == "IN":
                if parking.status != SessionStatus.AUTHORIZED:
                    # No new session or command on repeated IN swipes.
                    result = {
                        "success": True,
                        "duplicate": True,
                        "session_id": parking.id,
                        "status": parking.status.value,
                        "command_sent": False,
                    }
                elif card.status != "ASSIGNED":
                    error = HTTPException(409, "Thẻ không ở trạng thái được cấp")
                else:
                    slot = await db.get(Slot, parking.slot_id)
                    if slot.physical_occupied:
                        error = HTTPException(409, "Slot được cấp đang có xe; bảo vệ cần kiểm tra")
                    else:
                        parking.status = SessionStatus.PARKING
                        parking.time_in = utc_now()
                        parking.authorized_until = None
                        card.status = "IN_USE"
                        if parking.booking_id:
                            booking = await db.get(Booking, parking.booking_id)
                            booking.status = BookingStatus.CHECKED_IN
                        open_gate = True
                        result = {
                            "success": True,
                            "duplicate": False,
                            "gate": gate,
                            "card_uid": card_uid,
                            "session_id": parking.id,
                            "status": parking.status.value,
                            "time_in": format_utc_iso(parking.time_in),
                        }
                        events.append(("GATE_EVENT", result))
                        log_gate_event(
                            db,
                            GateEventType.ENTRY,
                            actor_id=actor_id,
                            source=source,
                            gate="IN",
                            card_uid=card_uid,
                            session_id=parking.id,
                        )
            elif parking.status in {SessionStatus.PARKING, SessionStatus.PAYMENT_PENDING}:
                if parking.status == SessionStatus.PARKING:
                    now = utc_now()
                    hours = max(1, math.ceil((now - parking.time_in).total_seconds() / 3600))
                    parking.total_fee = hours * settings.HOURLY_RATE
                    parking.exit_requested_at = now
                    parking.status = SessionStatus.PAYMENT_PENDING
                    log_gate_event(
                        db,
                        GateEventType.EXIT_REQUESTED,
                        actor_id=actor_id,
                        source=source,
                        gate="OUT",
                        card_uid=card_uid,
                        session_id=parking.id,
                        detail=f"Phí {parking.total_fee} VND",
                    )
                result = {
                    "success": True,
                    "session_id": parking.id,
                    "card_uid": card_uid,
                    "status": parking.status.value,
                    "total_fee": parking.total_fee,
                    "time_in": format_utc_iso(parking.time_in),
                    "exit_requested_at": format_utc_iso(parking.exit_requested_at),
                }
                events.append(("PAYMENT_REQUIRED", result))
            elif parking.status == SessionStatus.PAID:
                result = {
                    "success": True,
                    "duplicate": True,
                    "session_id": parking.id,
                    "status": parking.status.value,
                    "command_sent": False,
                }
            else:
                error = HTTPException(409, "Xe chưa quẹt thẻ vào")
        if error:
            # Transaction vẫn commit: lưu lại lần quẹt bị từ chối để admin đối soát.
            log_gate_event(
                db,
                GateEventType.DENIED,
                actor_id=actor_id,
                source=source,
                gate=gate,
                card_uid=card_uid,
                detail=str(error.detail),
            )
    await dispatch(events)
    if error:
        raise error
    if open_gate:
        result["command_sent"] = mqtt_service.publish_barrier_command(
            gate="IN", action="OPEN", duration_seconds=5
        )
    return result


async def handle_gateway_rfid_swipe(
    raw_uid: str,
    *,
    issue_mode: bool = False,
    now=None,
) -> dict:
    """Xử lý 1 lần quẹt thẻ từ đầu đọc RC522 duy nhất trên mạch theo Hợp đồng 0.2 & 0.4.

    Thứ tự kiểm tra bắt buộc:
        BLOCKED -> GATE_FLOW -> EXIT_REOPEN -> ISSUE_CANDIDATE -> DENIED

    Đảm bảo:
        - Luôn gửi ĐÚNG MỘT phản hồi xuống mạch: OPEN_GATE | DENY | FEE:<x> | SCAN_OK
        - Luôn phát ĐÚNG MỘT sự kiện RFID_SCANNED lên kênh /ws/staff
    """
    card_uid = raw_uid.strip().upper()
    if not card_uid:
        raise ValueError("Empty RFID UID")

    now = now or utc_now()
    events = []
    action = "DENIED"
    card_status = "UNKNOWN"
    newly_registered = False
    device_command = "DENY"
    open_barrier_gate: str | None = None

    async with state_transaction() as db:
        await expire_holds(db, events, now=now)
        card = await db.scalar(select(RfidCard).where(RfidCard.card_uid == card_uid))

        # 1. BLOCKED
        if card and card.status == "BLOCKED":
            action = "BLOCKED"
            card_status = "BLOCKED"
            device_command = "DENY"
            reason = "Thẻ đã bị khóa"
            log_gate_event(
                db, GateEventType.DENIED, source="DEVICE", gate="IN",
                card_uid=card_uid, detail=reason,
            )
            events.append(("GATE_DENIED", {"card_uid": card_uid, "gate": "IN", "reason": reason}))

        else:
            active_session = await db.scalar(
                select(ParkingSession).where(
                    ParkingSession.card_uid == card_uid,
                    ParkingSession.time_out.is_(None),
                )
            )

            # 2. GATE_FLOW (thẻ đang có phiên chưa kết thúc)
            if card and active_session:
                if active_session.status == SessionStatus.AUTHORIZED:
                    slot = await db.get(Slot, active_session.slot_id)
                    if card.status != "ASSIGNED":
                        reason = "Thẻ không ở trạng thái được cấp"
                        action = "DENIED"
                        card_status = card.status
                        device_command = "DENY"
                        log_gate_event(
                            db, GateEventType.DENIED, source="DEVICE", gate="IN",
                            card_uid=card_uid, session_id=active_session.id, detail=reason,
                        )
                        events.append(("GATE_DENIED", {"card_uid": card_uid, "gate": "IN", "reason": reason}))
                    elif slot and slot.physical_occupied:
                        reason = "Slot được cấp đang có xe; bảo vệ cần kiểm tra"
                        action = "DENIED"
                        card_status = card.status
                        device_command = "DENY"
                        log_gate_event(
                            db, GateEventType.DENIED, source="DEVICE", gate="IN",
                            card_uid=card_uid, session_id=active_session.id, detail=reason,
                        )
                        events.append(("GATE_DENIED", {"card_uid": card_uid, "gate": "IN", "reason": reason}))
                    else:
                        active_session.status = SessionStatus.PARKING
                        active_session.time_in = now
                        active_session.authorized_until = None
                        card.status = "IN_USE"
                        if active_session.booking_id:
                            booking = await db.get(Booking, active_session.booking_id)
                            if booking:
                                booking.status = BookingStatus.CHECKED_IN
                        action = "GATE_FLOW"
                        card_status = "IN_USE"
                        device_command = "OPEN_GATE"
                        open_barrier_gate = "IN"
                        gate_payload = {
                            "success": True,
                            "duplicate": False,
                            "gate": "IN",
                            "card_uid": card_uid,
                            "session_id": active_session.id,
                            "status": active_session.status.value,
                            "time_in": format_utc_iso(active_session.time_in),
                        }
                        events.append(("GATE_EVENT", gate_payload))
                        log_gate_event(
                            db, GateEventType.ENTRY, source="DEVICE", gate="IN",
                            card_uid=card_uid, session_id=active_session.id,
                        )
                elif active_session.status in {SessionStatus.PARKING, SessionStatus.PAYMENT_PENDING}:
                    if active_session.status == SessionStatus.PARKING:
                        hours = max(1, math.ceil((now - active_session.time_in).total_seconds() / 3600))
                        active_session.total_fee = hours * settings.HOURLY_RATE
                        active_session.exit_requested_at = now
                        active_session.status = SessionStatus.PAYMENT_PENDING
                        log_gate_event(
                            db, GateEventType.EXIT_REQUESTED, source="DEVICE", gate="OUT",
                            card_uid=card_uid, session_id=active_session.id,
                            detail=f"Phí {active_session.total_fee} VND",
                        )
                    action = "GATE_FLOW"
                    card_status = card.status
                    device_command = f"FEE:{active_session.total_fee}"
                    pay_payload = {
                        "success": True,
                        "session_id": active_session.id,
                        "card_uid": card_uid,
                        "status": active_session.status.value,
                        "total_fee": active_session.total_fee,
                        "time_in": format_utc_iso(active_session.time_in),
                        "exit_requested_at": format_utc_iso(active_session.exit_requested_at),
                    }
                    events.append(("PAYMENT_REQUIRED", pay_payload))
                elif active_session.status == SessionStatus.PAID:
                    # Phiên PAID cũ chưa đóng: mở lại cổng ra thay vì im lặng gây SERVER TIMEOUT
                    action = "EXIT_REOPEN"
                    card_status = card.status
                    device_command = "OPEN_GATE"
                    open_barrier_gate = "OUT"
                    log_gate_event(
                        db, GateEventType.EXIT_REOPEN, source="DEVICE", gate="OUT",
                        card_uid=card_uid, session_id=active_session.id,
                        detail="Mở lại cổng cho phiên PAID cũ",
                    )
                else:
                    reason = "Trạng thái phiên không hợp lệ"
                    action = "DENIED"
                    card_status = card.status
                    device_command = "DENY"
                    log_gate_event(
                        db, GateEventType.DENIED, source="DEVICE", gate="IN",
                        card_uid=card_uid, session_id=active_session.id, detail=reason,
                    )
                    events.append(("GATE_DENIED", {"card_uid": card_uid, "gate": "IN", "reason": reason}))

            else:
                # Không có phiên hoạt động -> kiểm tra EXIT_REOPEN trước ISSUE_CANDIDATE
                handled = False

                # 3. EXIT_REOPEN (thẻ ACTIVE vừa trả tiền trong vòng EXIT_REOPEN_WINDOW_MINUTES phút)
                if card and card.status == "ACTIVE":
                    last_session = await db.scalar(
                        select(ParkingSession)
                        .where(ParkingSession.card_uid == card_uid)
                        .order_by(ParkingSession.id.desc())
                        .limit(1)
                    )
                    window = timedelta(minutes=settings.EXIT_REOPEN_WINDOW_MINUTES)
                    if (
                        last_session
                        and last_session.status == SessionStatus.EXITED
                        and last_session.payment_status == PaymentStatus.PAID
                        and last_session.paid_at is not None
                        and (now - last_session.paid_at) <= window
                    ):
                        reopen_count = await db.scalar(
                            select(func.count())
                            .select_from(GateEvent)
                            .where(
                                GateEvent.event_type == GateEventType.EXIT_REOPEN.value,
                                GateEvent.session_id == last_session.id,
                            )
                        ) or 0
                        handled = True
                        card_status = card.status
                        if reopen_count < settings.EXIT_REOPEN_MAX:
                            action = "EXIT_REOPEN"
                            device_command = "OPEN_GATE"
                            open_barrier_gate = "OUT"
                            log_gate_event(
                                db,
                                GateEventType.EXIT_REOPEN,
                                source="DEVICE",
                                gate="OUT",
                                card_uid=card_uid,
                                session_id=last_session.id,
                                detail=f"Mở lại cổng lần {reopen_count + 1}/{settings.EXIT_REOPEN_MAX}",
                            )
                        else:
                            action = "DENIED"
                            device_command = "DENY"
                            reason = f"Đã vượt quá {settings.EXIT_REOPEN_MAX} lần mở lại cổng; vui lòng liên hệ bảo vệ"
                            log_gate_event(
                                db,
                                GateEventType.DENIED,
                                source="DEVICE",
                                gate="OUT",
                                card_uid=card_uid,
                                session_id=last_session.id,
                                detail=reason,
                            )
                            events.append(("GATE_DENIED", {"card_uid": card_uid, "gate": "OUT", "reason": reason}))

                # 4. ISSUE_CANDIDATE (chế độ cấp thẻ đang bật)
                if not handled and issue_mode:
                    if not card:
                        card, newly_registered = await ensure_registered_card(
                            db,
                            card_uid,
                            source="DEVICE",
                            detail="Tự đăng ký khi quẹt tại trạm Check-in",
                        )
                        action = "ISSUE_CANDIDATE"
                        card_status = card.status
                        device_command = "SCAN_OK"
                        handled = True
                    elif card.status == "ACTIVE":
                        action = "ISSUE_CANDIDATE"
                        card_status = card.status
                        device_command = "SCAN_OK"
                        handled = True

                # 5. DENIED (các trường hợp còn lại)
                if not handled:
                    action = "DENIED"
                    card_status = card.status if card else "UNKNOWN"
                    device_command = "DENY"
                    reason = (
                        "Thẻ chưa đăng ký"
                        if not card
                        else "Thẻ chưa được cấp quyền vào hoặc không có lượt hoạt động"
                    )
                    log_gate_event(
                        db, GateEventType.DENIED, source="DEVICE", gate="IN",
                        card_uid=card_uid, detail=reason,
                    )
                    events.append(("GATE_DENIED", {"card_uid": card_uid, "gate": "IN", "reason": reason}))

        rfid_scanned_payload = {
            "card_uid": card_uid,
            "card_status": card_status,
            "newly_registered": newly_registered,
            "action": action,
        }
        events.append(("RFID_SCANNED", rfid_scanned_payload))

    await dispatch(events)

    if open_barrier_gate:
        mqtt_service.publish_barrier_command(gate=open_barrier_gate, action="OPEN", duration_seconds=5)
    else:
        mqtt_service.publish_gateway_down(device_command)

    return {
        "card_uid": card_uid,
        "action": action,
        "card_status": card_status,
        "newly_registered": newly_registered,
        "device_command": device_command,
    }


async def confirm_payment(session_id: int, guard_note: str | None = None, actor_id: int | None = None):
    """Xác nhận thu tiền và kết thúc phiên luôn trong cùng transaction (N1 / mục 0.1 & 0.3a)."""
    events = []
    async with state_transaction() as db:
        parking = await db.get(ParkingSession, session_id)
        if not parking:
            raise HTTPException(404, "Không tìm thấy lượt gửi xe")
        if parking.status in {SessionStatus.PAID, SessionStatus.EXITED}:
            return {
                "success": True,
                "duplicate": True,
                "session_id": parking.id,
                "total_fee": parking.total_fee,
                "status": parking.status.value,
                "card_released": False,
                "command_sent": False,
            }
        if (
            parking.status != SessionStatus.PAYMENT_PENDING
            or not parking.exit_requested_at
            or parking.total_fee <= 0
        ):
            raise HTTPException(409, "Chưa có yêu cầu ra và phí hợp lệ để xác nhận")

        now = utc_now()
        parking.status = SessionStatus.EXITED
        parking.payment_status = PaymentStatus.PAID
        parking.paid_at = now
        parking.time_out = now
        parking.guard_confirmed = True
        parking.guard_note = guard_note
        parking.confirmed_by = actor_id

        card_released = False
        card = await db.scalar(select(RfidCard).where(RfidCard.card_uid == parking.card_uid))
        if card and card.status != "BLOCKED":
            card.status = "ACTIVE"
            card_released = True

        if parking.slot_id is not None:
            slot = await db.get(Slot, parking.slot_id)
            if slot:
                await sync_slot(db, slot, events)

        log_gate_event(
            db,
            GateEventType.PAYMENT_CONFIRMED,
            actor_id=actor_id,
            gate="OUT",
            card_uid=parking.card_uid,
            session_id=parking.id,
            detail=f"Thu {parking.total_fee} VND" + (f" — {guard_note}" if guard_note else ""),
        )
        log_gate_event(
            db,
            GateEventType.VEHICLE_EXITED,
            actor_id=actor_id,
            source="WEB",
            gate="OUT",
            card_uid=parking.card_uid,
            session_id=parking.id,
        )

        result = {
            "success": True,
            "duplicate": False,
            "session_id": parking.id,
            "total_fee": parking.total_fee,
            "status": SessionStatus.EXITED.value,
            "card_released": card_released,
        }
        events.append(("PAYMENT_CONFIRMED", result.copy()))
        events.append(("VEHICLE_EXITED", {"session_id": parking.id, "slot_id": parking.slot_id}))

    await dispatch(events)
    result["command_sent"] = mqtt_service.publish_barrier_command(
        gate="OUT", action="OPEN", duration_seconds=5
    )
    return result


async def confirm_exit(session_id: int, actor_id: int | None = None, source: str = "WEB"):
    """Giữ lại cho tương thích để đóng các phiên PAID cũ (trước N1)."""
    events = []
    async with state_transaction() as db:
        parking = await db.get(ParkingSession, session_id)
        if not parking:
            raise HTTPException(404, "Không tìm thấy lượt gửi xe")
        if parking.status == SessionStatus.EXITED:
            return {"success": True, "duplicate": True, "session_id": parking.id}
        if parking.status != SessionStatus.PAID:
            raise HTTPException(409, "Chỉ xác nhận xe ra sau khi đã thanh toán")
        parking.status = SessionStatus.EXITED
        parking.time_out = utc_now()
        card = await db.scalar(select(RfidCard).where(RfidCard.card_uid == parking.card_uid))
        if card and card.status != "BLOCKED":
            card.status = "ACTIVE"
        if parking.slot_id is not None:
            slot = await db.get(Slot, parking.slot_id)
            if slot:
                await sync_slot(db, slot, events)
        result = {"success": True, "duplicate": False, "session_id": parking.id}
        events.append(("VEHICLE_EXITED", result))
        log_gate_event(
            db,
            GateEventType.VEHICLE_EXITED,
            actor_id=actor_id,
            source=source,
            gate="OUT",
            card_uid=parking.card_uid,
            session_id=parking.id,
        )
    await dispatch(events)
    return result


async def override_barrier(gate: str, action: str, duration_seconds: int, reason: str, actor_id=None):
    """Mở/đóng barrier thủ công khi sự cố. Luôn ghi nhật ký kèm lý do và người thao tác."""
    async with state_transaction() as db:
        log_gate_event(
            db,
            GateEventType.BARRIER_OVERRIDE,
            actor_id=actor_id,
            gate=gate,
            detail=f"{action}: {reason}",
        )
    sent = mqtt_service.publish_barrier_command(gate, action, duration_seconds)
    data = {"gate": gate, "action": action, "reason": reason, "actor_id": actor_id, "command_sent": sent}
    await dispatch([("BARRIER_OVERRIDE", data)])
    return {"success": True, **data}
