from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.core.security import require_admin, require_staff
from app.models.models import Booking, BookingStatus, Slot, SlotStatus, User
from app.schemas.schemas import SlotCreate, SlotResponse
from app.services.parking_state import dispatch, state_transaction, sync_slot

router = APIRouter(prefix="/slots", tags=["Slots - Vị trí đỗ xe"])


@router.get("", response_model=list[SlotResponse])
async def get_all_slots(db: AsyncSession = Depends(get_db)):
    """Chỉ đọc danh sách slot, không mở transaction ghi hay khóa parking_control (N3)."""
    slots = (await db.scalars(select(Slot).order_by(Slot.hw_index.asc(), Slot.id.asc()))).all()
    holds = dict((await db.execute(
        select(Booking.slot_id, Booking.expires_at).where(Booking.status == BookingStatus.PENDING)
    )).all())
    for slot in slots:
        slot.reserved_until = holds.get(slot.id)
    return slots


@router.post("", response_model=SlotResponse)
async def create_slot(slot_in: SlotCreate, _admin: User = Depends(require_admin)):
    if slot_in.hw_index < 1 or slot_in.hw_index > settings.SLOT_COUNT:
        raise HTTPException(
            422,
            f"hw_index phải nằm trong khoảng 1..{settings.SLOT_COUNT}",
        )
    try:
        async with state_transaction() as db:
            dup_hw = await db.scalar(select(Slot.id).where(Slot.hw_index == slot_in.hw_index))
            if dup_hw is not None:
                raise HTTPException(409, f"hw_index {slot_in.hw_index} đã được sử dụng")
            slot = Slot(
                code=slot_in.code,
                hw_index=slot_in.hw_index,
                sensor_id=slot_in.sensor_id,
            )
            db.add(slot)
            await db.flush()
    except IntegrityError:
        raise HTTPException(409, "Mã slot hoặc hw_index đã tồn tại")
    return slot


@router.put("/{slot_id}/override")
async def override_slot_status(
    slot_id: int,
    new_status: SlotStatus,
    _actor: User = Depends(require_staff),
):
    events = []
    async with state_transaction() as db:
        slot = await db.get(Slot, slot_id)
        if not slot:
            raise HTTPException(404, "Không tìm thấy slot")
        slot.physical_occupied = new_status == SlotStatus.OCCUPIED
        await sync_slot(db, slot, events)
        if slot.status != new_status:
            raise HTTPException(409, "Trạng thái không phù hợp với quyền giữ chỗ/lượt đỗ; không thể ghi đè")
    await dispatch(events)
    return {"id": slot.id, "status": slot.status.value}
