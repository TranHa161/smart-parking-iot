from datetime import date, datetime, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import Integer, case, cast, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.config import settings
from app.core.database import get_db
from app.core.security import require_admin
from app.core.time import format_utc_iso, utc_now
from app.models.models import (
    Booking,
    BookingStatus,
    GateEvent,
    ParkingSession,
    PaymentStatus,
    SessionStatus,
    Slot,
    SlotStatus,
    User,
)
from app.schemas.schemas import GateEventResponse

router = APIRouter(prefix="/reports", tags=["Reports - Báo cáo & Thống kê (Admin)"])


def _to_local(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    return dt + timedelta(hours=settings.REPORT_TZ_OFFSET_HOURS)


def _local_day_bounds_utc(target_day: date) -> tuple[datetime, datetime]:
    offset = timedelta(hours=settings.REPORT_TZ_OFFSET_HOURS)
    start_local = datetime(target_day.year, target_day.month, target_day.day)
    end_local = start_local + timedelta(days=1)
    return start_local - offset, end_local - offset


async def _get_dialect_name(db: AsyncSession) -> str:
    conn = await db.connection()
    return conn.dialect.name


@router.get("/summary")
async def get_report_summary(
    from_date: Optional[date] = Query(default=None, alias="from"),
    to_date: Optional[date] = Query(default=None, alias="to"),
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """[Admin] Tổng hợp KPI bằng truy vấn SQL; áp bộ lọc ngày cho mọi chỉ số (N6 / B5)."""
    dialect = await _get_dialect_name(db)

    # 1. Trạng thái slot hiện tại (GROUP BY status)
    slot_rows = (
        await db.execute(select(Slot.status, func.count(Slot.id)).group_by(Slot.status))
    ).all()
    slot_counts = {status: int(cnt) for status, cnt in slot_rows}
    available_slots = slot_counts.get(SlotStatus.AVAILABLE, 0)
    occupied_slots = slot_counts.get(SlotStatus.OCCUPIED, 0)
    reserved_slots = slot_counts.get(SlotStatus.RESERVED, 0)
    total_slots = available_slots + occupied_slots + reserved_slots

    # 2. Mốc thời gian lọc theo giờ Việt Nam (UTC+7)
    start_utc = _local_day_bounds_utc(from_date)[0] if from_date else None
    end_utc = _local_day_bounds_utc(to_date)[1] if to_date else None

    paid_ts = func.coalesce(ParkingSession.paid_at, ParkingSession.time_out, ParkingSession.time_in)
    paid_filters = [ParkingSession.payment_status == PaymentStatus.PAID]
    if start_utc is not None:
        paid_filters.append(paid_ts >= start_utc)
    if end_utc is not None:
        paid_filters.append(paid_ts < end_utc)

    rev_row = (
        await db.execute(
            select(
                func.coalesce(func.sum(ParkingSession.total_fee), 0),
                func.count(ParkingSession.id),
            ).where(*paid_filters)
        )
    ).one()
    total_revenue = int(rev_row[0] or 0)
    paid_sessions_count = int(rev_row[1] or 0)

    # 3. Doanh thu hôm nay (giờ VN)
    today_local = _to_local(utc_now()).date()
    today_start_utc, today_end_utc = _local_day_bounds_utc(today_local)
    today_ts = func.coalesce(ParkingSession.paid_at, ParkingSession.time_out)
    today_revenue = int(
        (
            await db.scalar(
                select(func.coalesce(func.sum(ParkingSession.total_fee), 0)).where(
                    ParkingSession.payment_status == PaymentStatus.PAID,
                    today_ts.is_not(None),
                    today_ts >= today_start_utc,
                    today_ts < today_end_utc,
                )
            )
        )
        or 0
    )

    # 4. Tổng số phiên gửi xe (áp bộ lọc ngày nếu có)
    session_ts = func.coalesce(
        ParkingSession.time_in,
        ParkingSession.authorized_until,
        ParkingSession.time_out,
    )
    session_filters = []
    if start_utc is not None:
        session_filters.append(session_ts >= start_utc)
    if end_utc is not None:
        session_filters.append(session_ts < end_utc)
    total_sessions_stmt = select(func.count(ParkingSession.id))
    if session_filters:
        total_sessions_stmt = total_sessions_stmt.where(*session_filters)
    total_sessions_count = int((await db.scalar(total_sessions_stmt)) or 0)

    # 5. Số xe đang đỗ hiện tại
    active_parking_count = int(
        (
            await db.scalar(
                select(func.count(ParkingSession.id)).where(
                    ParkingSession.time_out.is_(None),
                    ParkingSession.status.in_([SessionStatus.PARKING, SessionStatus.PAYMENT_PENDING]),
                )
            )
        )
        or 0
    )

    # 6. Thời gian đỗ trung bình (áp bộ lọc ngày theo time_in)
    end_ref = func.coalesce(ParkingSession.exit_requested_at, ParkingSession.time_out)
    dur_filters = [
        ParkingSession.time_in.is_not(None),
        end_ref.is_not(None),
        end_ref >= ParkingSession.time_in,
    ]
    if start_utc is not None:
        dur_filters.append(ParkingSession.time_in >= start_utc)
    if end_utc is not None:
        dur_filters.append(ParkingSession.time_in < end_utc)

    if dialect == "postgresql":
        dur_minutes_expr = func.extract("epoch", end_ref - ParkingSession.time_in) / 60.0
    else:
        dur_minutes_expr = (func.julianday(end_ref) - func.julianday(ParkingSession.time_in)) * 1440.0

    avg_raw = await db.scalar(select(func.avg(dur_minutes_expr)).where(*dur_filters))
    avg_parking_minutes = round(float(avg_raw), 1) if avg_raw is not None else 0.0

    # 7. Thống kê đặt chỗ & tỷ lệ no-show (EXPIRED + bị hủy do quá hạn quẹt thẻ vào cổng)
    booking_filters = []
    if start_utc is not None:
        booking_filters.append(Booking.created_at >= start_utc)
    if end_utc is not None:
        booking_filters.append(Booking.created_at < end_utc)

    booking_stmt = select(
        func.count(Booking.id),
        func.coalesce(func.sum(case((Booking.status == BookingStatus.EXPIRED, 1), else_=0)), 0),
        func.coalesce(func.sum(case((Booking.status == BookingStatus.CHECKED_IN, 1), else_=0)), 0),
    )
    if booking_filters:
        booking_stmt = booking_stmt.where(*booking_filters)
    b_row = (await db.execute(booking_stmt)).one()
    total_bookings = int(b_row[0] or 0)
    expired_bookings = int(b_row[1] or 0)
    checked_in_bookings = int(b_row[2] or 0)

    # Các lượt đặt bị hủy do quá hạn quẹt thẻ vào (có phiên CANCELLED với time_in IS NULL)
    entry_expired_stmt = (
        select(func.count(Booking.id))
        .join(ParkingSession, ParkingSession.booking_id == Booking.id)
        .where(
            Booking.status == BookingStatus.CANCELLED,
            ParkingSession.status == SessionStatus.CANCELLED,
            ParkingSession.time_in.is_(None),
            *booking_filters,
        )
    )
    entry_expired_bookings = int((await db.scalar(entry_expired_stmt)) or 0)
    no_show_count = expired_bookings + entry_expired_bookings
    no_show_rate = round((no_show_count / total_bookings) * 100.0, 1) if total_bookings else 0.0

    return {
        "total_revenue": total_revenue,
        "today_revenue": today_revenue,
        "paid_sessions_count": paid_sessions_count,
        "total_sessions_count": total_sessions_count,
        "active_parking_count": active_parking_count,
        "total_slots": total_slots,
        "available_slots": available_slots,
        "occupied_slots": occupied_slots,
        "reserved_slots": reserved_slots,
        "total_bookings": total_bookings,
        "checked_in_bookings": checked_in_bookings,
        "expired_bookings": expired_bookings,
        "entry_expired_bookings": entry_expired_bookings,
        "no_show_rate": no_show_rate,
        "avg_parking_minutes": avg_parking_minutes,
        "hourly_rate": settings.HOURLY_RATE,
    }


@router.get("/revenue")
async def get_revenue_series(
    days: int = Query(default=7, ge=1, le=90),
    group: Literal["day", "week", "month"] = Query(default="day"),
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """[Admin] Chuỗi doanh thu theo ngày/tuần/tháng bằng SQL GROUP BY (múi giờ Việt Nam UTC+7)."""
    dialect = await _get_dialect_name(db)
    offset = int(settings.REPORT_TZ_OFFSET_HOURS)
    today_local = _to_local(utc_now()).date()
    start_day = today_local - timedelta(days=days - 1)
    start_utc, _ = _local_day_bounds_utc(start_day)

    paid_ts = func.coalesce(ParkingSession.paid_at, ParkingSession.time_out, ParkingSession.time_in)
    if dialect == "postgresql":
        local_day_expr = func.to_char(paid_ts + text(f"INTERVAL '{offset} hours'"), "YYYY-MM-DD")
    else:
        local_day_expr = func.strftime("%Y-%m-%d", func.datetime(paid_ts, f"{offset:+d} hours"))

    rows = (
        await db.execute(
            select(
                local_day_expr.label("local_day"),
                func.coalesce(func.sum(ParkingSession.total_fee), 0),
                func.count(ParkingSession.id),
            )
            .where(
                ParkingSession.payment_status == PaymentStatus.PAID,
                paid_ts.is_not(None),
                paid_ts >= start_utc,
            )
            .group_by(local_day_expr)
            .order_by(local_day_expr)
        )
    ).all()

    if group == "day":
        buckets: dict[str, dict] = {}
        for i in range(days):
            d = start_day + timedelta(days=i)
            key = d.isoformat()
            buckets[key] = {
                "period": key,
                "label": d.strftime("%d/%m"),
                "revenue": 0,
                "sessions": 0,
            }
        for day_str, rev, cnt in rows:
            if day_str in buckets:
                buckets[day_str]["revenue"] = int(rev or 0)
                buckets[day_str]["sessions"] = int(cnt or 0)
        return list(buckets.values())

    grouped: dict[str, dict] = {}
    for day_str, rev, cnt in rows:
        if not day_str:
            continue
        d = date.fromisoformat(day_str)
        if group == "week":
            iso_year, iso_week, _ = d.isocalendar()
            key = f"{iso_year}-W{iso_week:02d}"
            label = f"Tuần {iso_week}/{iso_year}"
        else:
            key = d.strftime("%Y-%m")
            label = d.strftime("%m/%Y")
        if key not in grouped:
            grouped[key] = {"period": key, "label": label, "revenue": 0, "sessions": 0}
        grouped[key]["revenue"] += int(rev or 0)
        grouped[key]["sessions"] += int(cnt or 0)
    return [grouped[k] for k in sorted(grouped.keys())]


@router.get("/traffic")
async def get_hourly_traffic(
    days: int = Query(default=7, ge=1, le=90),
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """[Admin] Phân bố lượt xe vào theo 24 khung giờ bằng SQL GROUP BY (giờ VN)."""
    dialect = await _get_dialect_name(db)
    offset = int(settings.REPORT_TZ_OFFSET_HOURS)
    today_local = _to_local(utc_now()).date()
    start_day = today_local - timedelta(days=days - 1)
    start_utc, _ = _local_day_bounds_utc(start_day)

    if dialect == "postgresql":
        hour_expr = cast(
            func.extract("hour", ParkingSession.time_in + text(f"INTERVAL '{offset} hours'")),
            Integer,
        )
    else:
        hour_expr = cast(
            func.strftime("%H", func.datetime(ParkingSession.time_in, f"{offset:+d} hours")),
            Integer,
        )

    rows = (
        await db.execute(
            select(hour_expr.label("h"), func.count(ParkingSession.id))
            .where(ParkingSession.time_in.is_not(None), ParkingSession.time_in >= start_utc)
            .group_by(hour_expr)
        )
    ).all()

    hours = {h: {"hour": h, "label": f"{h:02d}:00", "entries": 0} for h in range(24)}
    for h_val, cnt in rows:
        if h_val is not None and 0 <= int(h_val) < 24:
            hours[int(h_val)]["entries"] = int(cnt or 0)
    return list(hours.values())


@router.get("/sessions")
async def get_report_sessions(
    limit: int = Query(default=50, ge=1, le=200),
    status: Optional[SessionStatus] = Query(default=None),
    card_uid: Optional[str] = Query(default=None),
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """[Admin] Lịch sử các phiên gửi xe (SQL JOIN, không tải cả bảng vào RAM, thời gian có 'Z')."""
    Issuer = aliased(User)
    Confirmer = aliased(User)

    query = (
        select(ParkingSession, Slot.code, Booking.phone_number, Booking.license_plate, Issuer.name, Confirmer.name)
        .outerjoin(Slot, ParkingSession.slot_id == Slot.id)
        .outerjoin(Booking, ParkingSession.booking_id == Booking.id)
        .outerjoin(Issuer, ParkingSession.issued_by == Issuer.id)
        .outerjoin(Confirmer, ParkingSession.confirmed_by == Confirmer.id)
        .order_by(ParkingSession.id.desc())
        .limit(limit)
    )
    if status is not None:
        query = query.where(ParkingSession.status == status)
    if card_uid:
        query = query.where(ParkingSession.card_uid == card_uid.strip().upper())

    rows = (await db.execute(query)).all()
    return [
        {
            "id": s.id,
            "card_uid": s.card_uid,
            "booking_id": s.booking_id,
            "slot_id": s.slot_id,
            "slot_code": slot_code or (f"Slot {s.slot_id}" if s.slot_id else "-"),
            "phone_number": phone_number,
            "license_plate": license_plate,
            "status": s.status.value if hasattr(s.status, "value") else str(s.status),
            "time_in": format_utc_iso(s.time_in),
            "exit_requested_at": format_utc_iso(s.exit_requested_at),
            "paid_at": format_utc_iso(s.paid_at),
            "time_out": format_utc_iso(s.time_out),
            "total_fee": int(s.total_fee or 0),
            "payment_status": (
                s.payment_status.value
                if hasattr(s.payment_status, "value")
                else str(s.payment_status)
            ),
            "guard_confirmed": s.guard_confirmed,
            "guard_note": s.guard_note,
            "issued_by": s.issued_by,
            "issued_by_name": issued_by_name,
            "confirmed_by": s.confirmed_by,
            "confirmed_by_name": confirmed_by_name,
        }
        for s, slot_code, phone_number, license_plate, issued_by_name, confirmed_by_name in rows
    ]


@router.get("/gate-events", response_model=list[GateEventResponse])
async def get_gate_events(
    limit: int = Query(default=50, ge=1, le=200),
    event_type: Optional[str] = Query(default=None),
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """[Admin] Nhật ký thao tác cổng (SQL OUTER JOIN, thời gian có 'Z')."""
    query = (
        select(GateEvent, User.name)
        .outerjoin(User, GateEvent.actor_id == User.id)
        .order_by(GateEvent.id.desc())
        .limit(limit)
    )
    if event_type:
        query = query.where(GateEvent.event_type == event_type)
    rows = (await db.execute(query)).all()
    return [
        GateEventResponse(
            id=ev.id,
            created_at=ev.created_at,
            actor_id=ev.actor_id,
            actor_name=actor_name if ev.actor_id else "Thiết bị / Tự động",
            source=ev.source,
            event_type=ev.event_type,
            gate=ev.gate,
            card_uid=ev.card_uid,
            session_id=ev.session_id,
            detail=ev.detail,
        )
        for ev, actor_name in rows
    ]
