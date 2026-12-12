from fastapi import APIRouter

from app.core.config import settings
from app.schemas.schemas import PublicConfigResponse

router = APIRouter(prefix="/config", tags=["Config - Cấu hình công khai"])


@router.get("", response_model=PublicConfigResponse)
async def get_public_config():
    """Cấu hình nghiệp vụ công khai (bảng giá, thời gian giữ chỗ, số slot) không cần đăng nhập (N10)."""
    return PublicConfigResponse(
        hourly_rate=settings.HOURLY_RATE,
        booking_expiration_minutes=settings.BOOKING_EXPIRATION_MINUTES,
        entry_authorization_minutes=settings.ENTRY_AUTHORIZATION_MINUTES,
        slot_count=settings.SLOT_COUNT,
        exit_reopen_window_minutes=settings.EXIT_REOPEN_WINDOW_MINUTES,
    )
