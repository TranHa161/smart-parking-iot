from datetime import datetime, timezone


def utc_now() -> datetime:
    """UTC stored without tzinfo to match the existing database DateTime columns."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def format_utc_iso(dt: datetime | None) -> str | None:
    """Serialize any UTC datetime (naive or aware) as ISO 8601 with trailing 'Z'."""
    if dt is None:
        return None
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt.isoformat() + "Z"
