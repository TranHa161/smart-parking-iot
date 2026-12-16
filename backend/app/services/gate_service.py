import math
from datetime import timedelta
from fastapi import HTTPException
from sqlalchemy import func, select

from app.api.websocket import IssueTarget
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
from app.services.booking_service import claim_available_slot, get_assignable_card, pending_booking_slot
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


async def _active_session(db, uid):
    return await db.scalar(select(ParkingSession).where(
        ParkingSession.card_uid == uid, ParkingSession.time_out.is_(None)
    ))


async def _enter(db, card, parking, events, now, actor_id, source):
    if card.status != "ASSIGNED":
        raise HTTPException(409, "Thẻ không ở trạng thái được cấp")
    slot = await db.get(Slot, parking.slot_id)
    if not slot or slot.physical_occupied:
        raise HTTPException(409, "Slot được cấp đang có xe, bảo vệ cần kiểm tra")
    parking.status = SessionStatus.PARKING
    parking.time_in = now
    parking.authorized_until = None
    card.status = "IN_USE"
    if parking.booking_id:
        booking = await db.get(Booking, parking.booking_id)
        booking.status = BookingStatus.CHECKED_IN
    log_gate_event(db, GateEventType.ENTRY, actor_id=actor_id, source=source, gate="IN",
                   card_uid=card.card_uid, session_id=parking.id)
    result = {
        "success": True, "duplicate": False, "gate": "IN",
        "card_uid": card.card_uid, "session_id": parking.id,
        "slot_id": slot.id, "status": parking.status.value, "time_in": format_utc_iso(now),
    }
    events.append(("GATE_EVENT", result))
    return result


async def _record_exit(db, parking, events, now, actor_id, source):
    parking.time_out = now
    card = await db.scalar(select(RfidCard).where(RfidCard.card_uid == parking.card_uid))
    released = bool(card and card.status != "BLOCKED")
    if released:
        card.status = "ACTIVE"
    if parking.slot_id is not None:
        slot = await db.get(Slot, parking.slot_id)
        if slot:
            await sync_slot(db, slot, events)
    log_gate_event(db, GateEventType.VEHICLE_EXITED, actor_id=actor_id, source=source,
                   gate="OUT", card_uid=parking.card_uid, session_id=parking.id)
    events.append(("VEHICLE_EXITED", {
        "success": True, "duplicate": False, "session_id": parking.id, "slot_id": parking.slot_id,
    }))
    return released


def _exit_result(parking):
    return {
        "success": True, "gate": "OUT", "session_id": parking.id,
        "card_uid": parking.card_uid, "slot_id": parking.slot_id,
        "status": parking.status.value, "total_fee": parking.total_fee,
        "time_in": format_utc_iso(parking.time_in),
        "exit_requested_at": format_utc_iso(parking.exit_requested_at),
        "time_out": format_utc_iso(parking.time_out),
    }


async def _exit(db, parking, events, now, actor_id, source):
    """Quẹt ra chỉ báo phí. Cổng mở và xe được ghi nhận ra khi bảo vệ xác nhận thu tiền."""
    # Quẹt lại khi chưa trả giữ nguyên số tiền đã báo.
    if parking.status == SessionStatus.PARKING:
        hours = max(1, math.ceil((now - parking.time_in).total_seconds() / 3600))
        parking.total_fee = hours * settings.HOURLY_RATE
        parking.exit_requested_at = now
        parking.status = SessionStatus.PAYMENT_PENDING
        log_gate_event(db, GateEventType.EXIT_REQUESTED, actor_id=actor_id, source=source,
                       gate="OUT", card_uid=parking.card_uid, session_id=parking.id,
                       detail=f"Phí {parking.total_fee} VND")
    result = _exit_result(parking)
    events.append(("PAYMENT_REQUIRED", result))
    return result


def _fee_command(parking) -> str:
    """Lệnh cho LCD hiện số tiền phải trả khi xe ra."""
    return f"FEE:{parking.total_fee}"


async def process_rfid_swipe(gate: str, card_uid: str, actor_id=None, source="DEVICE"):
    """Explicit directions from staff/simulator require a previously issued card."""
    if gate not in {"IN", "OUT"}:
        raise HTTPException(422, "Cổng phải là IN hoặc OUT")
    card_uid = card_uid.strip().upper()
    events = []
    error = None
    fee_cmd = None
    async with state_transaction() as db:
        now = utc_now()
        await expire_holds(db, events, now=now)
        card = await db.scalar(select(RfidCard).where(RfidCard.card_uid == card_uid))
        parking = await _active_session(db, card_uid)
        try:
            if not card or card.status == "BLOCKED":
                raise HTTPException(403, "Thẻ chưa đăng ký hoặc bị khóa")
            if not parking and gate == "OUT":
                last = await _last_session(db, card_uid)
                if not last or last.status != SessionStatus.PAYMENT_PENDING:
                    raise HTTPException(409, "Thẻ không có lượt hoạt động")
                result = {**_exit_result(last), "duplicate": True}
            elif not parking:
                raise HTTPException(409, "Thẻ chưa được cấp quyền vào hoặc không có lượt hoạt động")
            elif gate == "IN" and parking.status == SessionStatus.AUTHORIZED:
                result = await _enter(db, card, parking, events, now, actor_id, source)
            elif gate == "IN" or parking.status == SessionStatus.PAID:
                result = {"success": True, "duplicate": True, "session_id": parking.id,
                          "status": parking.status.value}
            elif parking.status in {SessionStatus.PARKING, SessionStatus.PAYMENT_PENDING}:
                result = await _exit(db, parking, events, now, actor_id, source)
                fee_cmd = _fee_command(parking)
            else:
                raise HTTPException(409, "Xe chưa quẹt thẻ vào")
        except HTTPException as exc:
            error = exc
            log_gate_event(db, GateEventType.DENIED, actor_id=actor_id, source=source,
                           gate=gate, card_uid=card_uid, detail=str(exc.detail))
    if not error:
        if fee_cmd:
            # Xe ra: chỉ hiện phí, cổng mở khi bảo vệ xác nhận thu tiền.
            result["command_sent"] = mqtt_service.publish_gateway_down(fee_cmd)
        else:
            result["command_sent"] = not result.get("duplicate") and mqtt_service.publish_barrier_command(
                gate=gate, action="OPEN", duration_seconds=5
            )
    await dispatch(events)
    if error:
        raise error
    return result


async def _last_session(db, card_uid):
    return await db.scalar(select(ParkingSession).where(
        ParkingSession.card_uid == card_uid
    ).order_by(ParkingSession.id.desc()).limit(1))


async def _issue_at_reader(db, card_uid, target, events):
    """Validate the selected QR/slot before registering the card or creating a session."""
    if target.conflict:
        raise HTTPException(409, "Nhiều trạm đang chọn QR hoặc vị trí khác nhau")
    booking = None
    if target.qr_token:
        booking, slot = await pending_booking_slot(db, target.qr_token)
    else:
        slot = await claim_available_slot(db, target.slot_id)
    card, created = await ensure_registered_card(
        db, card_uid, actor_id=target.actor_id, detail="Tự đăng ký tại trạm Check-in"
    )
    card.status = "ASSIGNED"
    parking = ParkingSession(
        card_uid=card_uid, slot_id=slot.id, issued_by=target.actor_id,
        booking_id=booking.id if booking else None,
    )
    db.add(parking)
    await sync_slot(db, slot, events)
    log_gate_event(
        db, GateEventType.CARD_ISSUED if booking else GateEventType.WALK_IN_ISSUED,
        actor_id=target.actor_id, source="DEVICE", card_uid=card_uid, session_id=parking.id,
        detail=f"QR #{booking.id} -> {slot.code}" if booking else f"Khách vãng lai -> {slot.code}",
    )
    if booking:
        events.append(("BOOKING_VERIFIED", {
            "success": True, "booking_id": booking.id, "slot_id": slot.id,
            "session_id": parking.id, "message": "Đã xác thực QR và ghi nhận xe vào.",
        }))
    return card, parking, created


async def _recent_paid_exit(db, card_uid, now):
    last = await _last_session(db, card_uid)
    if (last and last.status == SessionStatus.EXITED and last.payment_status == PaymentStatus.PAID
            and last.paid_at and now - last.paid_at <= timedelta(minutes=settings.EXIT_REOPEN_WINDOW_MINUTES)):
        return last
    return None


async def handle_gateway_rfid_swipe(
    raw_uid: str, *, issue_mode: bool = False, target: IssueTarget | None = None, now=None,
) -> dict:
    """One reader, one committed transition and one barrier response per accepted scan."""
    card_uid = raw_uid.strip().upper()
    if not card_uid:
        raise ValueError("Empty RFID UID")

    events = []
    action = "GATE_FLOW"
    gate = "IN"
    reason = None
    registered = issued = False
    fee_cmd = None
    target = target or IssueTarget()

    async with state_transaction() as db:
        now = now or utc_now()
        await expire_holds(db, events, now=now)
        card = await db.scalar(select(RfidCard).where(RfidCard.card_uid == card_uid))
        parking = await _active_session(db, card_uid)
        try:
            if card and card.status == "BLOCKED":
                raise HTTPException(403, "Thẻ đã bị khóa")

            if not parking:
                if card and card.status != "ACTIVE":
                    raise HTTPException(409, "Thẻ không sẵn sàng")
                if issue_mode:
                    card, parking, registered = await _issue_at_reader(db, card_uid, target, events)
                    issued = True
                elif card:
                    parking = await _recent_paid_exit(db, card_uid, now)
            if not parking or not card:
                raise HTTPException(409, "Thẻ chưa được cấp quyền vào hoặc trạm Check-in chưa kết nối")

            if parking.status == SessionStatus.AUTHORIZED:
                await _enter(db, card, parking, events, now, target.actor_id if issued else None, "DEVICE")
            elif parking.status in {SessionStatus.PARKING, SessionStatus.PAYMENT_PENDING}:
                gate = "OUT"
                await _exit(db, parking, events, now, None, "DEVICE")
                fee_cmd = _fee_command(parking)
            elif parking.status in {SessionStatus.PAID, SessionStatus.EXITED}:
                gate = "OUT"
                count = await db.scalar(select(func.count()).select_from(GateEvent).where(
                    GateEvent.event_type == GateEventType.EXIT_REOPEN.value,
                    GateEvent.session_id == parking.id,
                ))
                if count >= settings.EXIT_REOPEN_MAX:
                    raise HTTPException(409, "Đã hết số lần mở lại cổng, vui lòng liên hệ bảo vệ")
                action = "EXIT_REOPEN"
                log_gate_event(db, GateEventType.EXIT_REOPEN, source="DEVICE", gate=gate,
                               card_uid=card_uid, session_id=parking.id,
                               detail=f"Mở lại cổng lần {count + 1}/{settings.EXIT_REOPEN_MAX}")
            else:
                raise HTTPException(409, "Trạng thái phiên không hợp lệ")
        except HTTPException as exc:
            reason = str(exc.detail)
            action = "BLOCKED" if card and card.status == "BLOCKED" else "DENIED"
            log_gate_event(db, GateEventType.DENIED, source="DEVICE", gate=gate,
                           card_uid=card_uid, session_id=parking.id if parking else None, detail=reason)
            events.append(("GATE_DENIED", {"card_uid": card_uid, "gate": gate, "reason": reason}))

        scan = {
            "card_uid": card_uid, "card_status": card.status if card else "UNKNOWN",
            "newly_registered": registered, "action": action, "gate": gate,
            "session_id": parking.id if parking else None,
            "slot_id": parking.slot_id if parking else None,
            "issued": issued, "reason": reason,
            "total_fee": parking.total_fee if fee_cmd else None,
        }

    # Send before slot updates / websocket I/O so a slow browser cannot delay the servo.
    if reason:
        command = "DENY"
        sent = mqtt_service.publish_gateway_down(command)
    elif fee_cmd:
        # Xe ra: LCD hiện số tiền, cổng đóng đến khi bảo vệ xác nhận thu tiền.
        command = fee_cmd
        sent = mqtt_service.publish_gateway_down(command)
    else:
        command = "OPEN_GATE"
        sent = mqtt_service.publish_barrier_command(gate=gate, action="OPEN", duration_seconds=5)
    scan["command_sent"] = sent
    events.append(("RFID_SCANNED", scan))
    await dispatch(events)
    return {**scan, "device_command": command}


async def confirm_payment(session_id: int, guard_note: str | None = None, actor_id: int | None = None):
    """Thu tiền đúng phiên. Chỉ phiên cũ chưa ghi nhận OUT mới cần mở cổng."""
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
        needs_exit = parking.time_out is None
        parking.guard_confirmed = True
        parking.guard_note = guard_note
        parking.confirmed_by = actor_id

        log_gate_event(
            db,
            GateEventType.PAYMENT_CONFIRMED,
            actor_id=actor_id,
            gate="OUT",
            card_uid=parking.card_uid,
            session_id=parking.id,
            detail=f"Thu {parking.total_fee} VND" + (f" — {guard_note}" if guard_note else ""),
        )
        card_released = False
        if needs_exit:
            card_released = await _record_exit(db, parking, events, now, actor_id, "WEB")

        result = {
            "success": True,
            "duplicate": False,
            "session_id": parking.id,
            "total_fee": parking.total_fee,
            "status": SessionStatus.EXITED.value,
            "card_released": card_released,
        }
        events.append(("PAYMENT_CONFIRMED", result.copy()))

    result["command_sent"] = needs_exit and mqtt_service.publish_barrier_command(
        gate="OUT", action="OPEN", duration_seconds=5
    )
    await dispatch(events)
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
        await _record_exit(db, parking, events, utc_now(), actor_id, source)
        result = {"success": True, "duplicate": False, "session_id": parking.id}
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
