import base64
import io
import secrets
from datetime import date, datetime, timedelta
from typing import Optional

import qrcode
from fastapi import HTTPException
from sqlalchemy import func, or_, select

from app.core.config import settings
from app.core.time import utc_now
from app.models.models import (
    Booking,
    BookingStatus,
    GateEventType,
    ParkingSession,
    RfidCard,
    Slot,
    SlotStatus,
    User,
)
from app.services import parking_state
from app.services.audit import log_gate_event
from app.services.parking_state import dispatch, expire_holds, state_transaction, sync_slot


def generate_qr_base64(data: str) -> str:
    buffered = io.BytesIO()
    qrcode.make(data).save(buffered, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buffered.getvalue()).decode("ascii")


def booking_response(booking, slot, session: ParkingSession | None = None):
    remaining = max(0, int((booking.expires_at - utc_now()).total_seconds()))
    pending = booking.status == BookingStatus.PENDING
    return {
        "id": booking.id,
        "phone_number": booking.phone_number,
        "slot_id": booking.slot_id,
        "slot_code": slot.code,
        "user_id": booking.user_id,
        "license_plate": booking.license_plate,
        "qr_code_token": booking.qr_code_token,
        # Ảnh QR chỉ cần khi vé còn chờ quét
        "qr_code_base64": generate_qr_base64(booking.qr_code_token) if pending else None,
        "status": booking.status,
        "session_status": session.status if session else None,
        "total_fee": session.total_fee if session else None,
        "time_in": session.time_in if session else None,
        "time_out": session.time_out if session else None,
        "created_at": booking.created_at,
        "expires_at": booking.expires_at,
        "remaining_seconds": remaining if pending else 0,
    }


async def claim_available_slot(db, slot_id=None):
    query = select(Slot).where(Slot.status == SlotStatus.AVAILABLE, Slot.physical_occupied.is_(False))
    if slot_id is not None:
        if not await db.get(Slot, slot_id):
            raise HTTPException(404, "Không tìm thấy slot")
        query = query.where(Slot.id == slot_id)
    slot = await db.scalar(query.order_by(Slot.hw_index.asc(), Slot.id.asc()).limit(1))
    if not slot:
        raise HTTPException(409, "Không còn slot trống phù hợp")
    # Không đổi slot.status trước sync_slot để sync_slot phát hiện chính xác status_changed=True
    return slot


async def get_assignable_card(db, uid):
    uid = uid.strip().upper()
    card = await db.scalar(select(RfidCard).where(RfidCard.card_uid == uid))
    if not card:
        raise HTTPException(404, "Thẻ chưa được đăng ký")
    if card.status != "ACTIVE":
        raise HTTPException(409, "Thẻ đã được cấp, đang sử dụng hoặc bị khóa")
    active = await db.scalar(
        select(ParkingSession.id)
        .where(ParkingSession.card_uid == uid, ParkingSession.time_out.is_(None))
        .limit(1)
    )
    if active:
        raise HTTPException(409, "Thẻ đã có lượt hoạt động")
    return card


async def _user_has_active_booking(db, user_id: int) -> bool:
    open_booking = await db.scalar(
        select(Booking.id)
        .where(
            Booking.user_id == user_id,
            Booking.status.in_([BookingStatus.PENDING, BookingStatus.VERIFIED]),
        )
        .limit(1)
    )
    if open_booking:
        return True
    parked = await db.scalar(
        select(ParkingSession.id)
        .join(Booking, ParkingSession.booking_id == Booking.id)
        .where(Booking.user_id == user_id, ParkingSession.time_out.is_(None))
        .limit(1)
    )
    return parked is not None


async def create_booking(
    phone_number: str,
    slot_id: int | None = None,
    user_id: int | None = None,
    license_plate: str | None = None,
):
    events = []
    async with state_transaction() as db:
        await expire_holds(db, events)
        if user_id is not None and await _user_has_active_booking(db, user_id):
            raise HTTPException(409, "Bạn đang có một lượt đặt chỗ hoặc lượt gửi xe chưa kết thúc")
        slot = await claim_available_slot(db, slot_id)
        booking = Booking(
            phone_number=phone_number,
            slot_id=slot.id,
            user_id=user_id,
            license_plate=license_plate or None,
            qr_code_token=secrets.token_urlsafe(32),
            status=BookingStatus.PENDING,
            expires_at=utc_now() + timedelta(minutes=settings.BOOKING_EXPIRATION_MINUTES),
        )
        db.add(booking)
        await sync_slot(db, slot, events)
        result = booking_response(booking, slot)
    await dispatch(events)
    return result


async def get_booking(booking_id: int, viewer_id: int | None = None, viewer_is_staff: bool = True):
    """Chỉ đọc thông tin vé (N3 / B6), không mở transaction ghi hay chạy expire_holds."""
    async with parking_state.AsyncSessionLocal() as db:
        booking = await db.get(Booking, booking_id)
        if not booking or (not viewer_is_staff and booking.user_id != viewer_id):
            raise HTTPException(404, "Không tìm thấy lượt đặt")
        slot = await db.get(Slot, booking.slot_id)
        session = await db.scalar(select(ParkingSession).where(ParkingSession.booking_id == booking.id))
        return booking_response(booking, slot, session)


async def list_user_bookings(user_id: int, limit: int = 20):
    """Chỉ đọc lịch sử đặt chỗ của khách (N3 / B6), không mở transaction ghi."""
    async with parking_state.AsyncSessionLocal() as db:
        rows = (
            await db.execute(
                select(Booking, Slot, ParkingSession)
                .join(Slot, Booking.slot_id == Slot.id)
                .outerjoin(ParkingSession, ParkingSession.booking_id == Booking.id)
                .where(Booking.user_id == user_id)
                .order_by(Booking.id.desc())
                .limit(limit)
            )
        ).all()
        return [booking_response(b, s, ps) for b, s, ps in rows]


def _local_day_bounds_utc(target_day: date) -> tuple[datetime, datetime]:
    offset = timedelta(hours=settings.REPORT_TZ_OFFSET_HOURS)
    start_local = datetime(target_day.year, target_day.month, target_day.day)
    end_local = start_local + timedelta(days=1)
    return start_local - offset, end_local - offset


async def list_admin_bookings(
    db,
    *,
    status: Optional[BookingStatus] = None,
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
    q: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
) -> dict:
    """[Admin] Liệt kê toàn bộ đặt chỗ có lọc & phân trang bằng SQL, không trả QR (B2 / U19)."""
    filters = []
    if status is not None:
        filters.append(Booking.status == status)
    if from_date is not None:
        start_utc, _ = _local_day_bounds_utc(from_date)
        filters.append(Booking.created_at >= start_utc)
    if to_date is not None:
        _, end_utc = _local_day_bounds_utc(to_date)
        filters.append(Booking.created_at < end_utc)
    if q and q.strip():
        term = q.strip()
        like_term = f"%{term}%"
        search_conds = [
            Booking.phone_number.ilike(like_term),
            Booking.license_plate.ilike(like_term),
        ]
        # Cho phép tìm theo mã booking (VD: "5", "#5", "BK5")
        digits = term.lstrip("#").upper()
        if digits.startswith("BK"):
            digits = digits[2:]
        if digits.isdigit():
            search_conds.append(Booking.id == int(digits))
        filters.append(or_(*search_conds))

    count_stmt = select(func.count(Booking.id))
    if filters:
        count_stmt = count_stmt.where(*filters)
    total = int((await db.scalar(count_stmt)) or 0)

    rows_stmt = (
        select(Booking, Slot, User, ParkingSession)
        .join(Slot, Booking.slot_id == Slot.id)
        .outerjoin(User, Booking.user_id == User.id)
        .outerjoin(ParkingSession, ParkingSession.booking_id == Booking.id)
        .order_by(Booking.id.desc())
        .limit(limit)
        .offset(offset)
    )
    if filters:
        rows_stmt = rows_stmt.where(*filters)

    rows = (await db.execute(rows_stmt)).all()
    items = [
        {
            "id": b.id,
            "user_id": b.user_id,
            "user_name": u.name if u else None,
            "phone_number": b.phone_number,
            "license_plate": b.license_plate,
            "slot_id": b.slot_id,
            "slot_code": s.code,
            "status": b.status,
            "session_status": ps.status if ps else None,
            "created_at": b.created_at,
            "expires_at": b.expires_at,
            "time_in": ps.time_in if ps else None,
            "time_out": ps.time_out if ps else None,
            "total_fee": ps.total_fee if ps else None,
        }
        for b, s, u, ps in rows
    ]
    return {"total": total, "items": items}


async def cancel_booking(booking_id: int, user_id: int, is_staff: bool = False):
    events = []
    async with state_transaction() as db:
        await expire_holds(db, events)
        booking = await db.get(Booking, booking_id)
        if not booking or (not is_staff and booking.user_id != user_id):
            raise HTTPException(404, "Không tìm thấy lượt đặt")
        if booking.status != BookingStatus.PENDING:
            raise HTTPException(409, "Chỉ hủy được lượt đặt đang chờ quét QR")
        booking.status = BookingStatus.CANCELLED
        slot = await db.get(Slot, booking.slot_id)
        await sync_slot(db, slot, events)
        log_gate_event(
            db,
            GateEventType.BOOKING_CANCELLED,
            actor_id=user_id,
            detail=f"Hủy lượt đặt #{booking.id} ({slot.code})",
        )
        events.append(("BOOKING_CANCELLED", {"booking_id": booking.id, "slot_id": booking.slot_id}))
        result = booking_response(booking, slot)
    await dispatch(events)
    return result


async def pending_booking_slot(db, qr_code_token: str):
    booking = await db.scalar(select(Booking).where(Booking.qr_code_token == qr_code_token))
    if not booking:
        raise HTTPException(404, "Mã QR không hợp lệ")
    if booking.status == BookingStatus.EXPIRED:
        raise HTTPException(410, "Mã QR đã hết hạn")
    if booking.status != BookingStatus.PENDING:
        raise HTTPException(409, "QR đã được sử dụng hoặc lượt đặt đã hủy")
    slot = await db.get(Slot, booking.slot_id)
    if not slot or slot.physical_occupied:
        raise HTTPException(409, "Slot đang có xe, bảo vệ cần kiểm tra")
    return booking, slot


async def check_booking_qr(db, qr_code_token: str) -> dict:
    """Chỉ đọc: báo cho bảo vệ biết QR còn dùng được không trước khi quẹt thẻ."""
    booking, slot = await pending_booking_slot(db, qr_code_token.strip())
    if booking.expires_at <= utc_now():
        raise HTTPException(410, "Mã QR đã hết hạn")
    return {"booking_id": booking.id, "slot_id": slot.id, "slot_code": slot.code,
            "expires_at": booking.expires_at}


async def verify_booking_and_assign_rfid(qr_code_token: str, rfid_card_uid: str, actor_id: int | None = None):
    events = []
    error = None
    result = None
    async with state_transaction() as db:
        await expire_holds(db, events)
        try:
            booking, slot = await pending_booking_slot(db, qr_code_token)
        except HTTPException as exc:
            error = exc
        else:
            card = await get_assignable_card(db, rfid_card_uid)
            booking.status = BookingStatus.VERIFIED
            card.status = "ASSIGNED"
            parking = ParkingSession(
                card_uid=card.card_uid,
                booking_id=booking.id,
                slot_id=booking.slot_id,
                issued_by=actor_id,
                authorized_until=utc_now() + timedelta(minutes=settings.ENTRY_AUTHORIZATION_MINUTES),
            )
            db.add(parking)
            await db.flush()
            log_gate_event(
                db,
                GateEventType.CARD_ISSUED,
                actor_id=actor_id,
                card_uid=card.card_uid,
                session_id=parking.id,
                detail=f"QR lượt đặt #{booking.id} -> {slot.code}",
            )
            result = {
                "success": True,
                "booking_id": booking.id,
                "slot_id": booking.slot_id,
                "session_id": parking.id,
                "message": "Đã cấp thẻ. Hãy quẹt RFID tại cổng vào.",
            }
            events.append(("BOOKING_VERIFIED", result))
    # Rejected expired QR still commits expiration and releases the slot.
    await dispatch(events)
    if error:
        raise error
    return result
