const VN_TIME_ZONE = 'Asia/Ho_Chi_Minh';

const ISO_WITH_TZ_REGEX = /(Z|[+-]\d{2}:?\d{2})$/i;

/**
 * Parse datetime string returned from Backend API.
 * Backend serializes UTC timestamps with trailing `Z` (ISO 8601 UTC),
 * and legacy endpoints may omit the timezone suffix (still UTC).
 */
export function parseApiDate(
  value: string | Date | null | undefined
): Date | null {
  if (!value) {
    return null;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  let normalized = trimmed;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(normalized)) {
    normalized = normalized.replace(' ', 'T');
    if (!ISO_WITH_TZ_REGEX.test(normalized)) {
      normalized += 'Z';
    }
  }

  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Format datetime into Vietnam timezone (UTC+7 / Asia/Ho_Chi_Minh).
 */
export function formatVnDate(
  value: string | Date | null | undefined,
  includeSeconds = false
): string {
  const date = parseApiDate(value);
  if (!date) {
    return '—';
  }

  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: VN_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(includeSeconds ? { second: '2-digit' } : {}),
    hour12: false
  }).format(date);
}

/** Chỉ giờ:phút theo giờ Việt Nam; chuỗi rỗng nếu không có giá trị. */
export function formatVnClock(value: string | Date | null | undefined): string {
  const date = parseApiDate(value);
  return date
    ? new Intl.DateTimeFormat('vi-VN', {
        timeZone: VN_TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: false
      }).format(date)
    : '';
}

/**
 * Format a Date or API timestamp as YYYY-MM-DD in Vietnam timezone (for date filters).
 */
export function toVnDateKey(
  value: string | Date | null | undefined
): string {
  const date = parseApiDate(value);
  if (!date) {
    return '';
  }

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: VN_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);

  const year = parts.find(p => p.type === 'year')?.value ?? '';
  const month = parts.find(p => p.type === 'month')?.value ?? '';
  const day = parts.find(p => p.type === 'day')?.value ?? '';

  return year && month && day ? `${year}-${month}-${day}` : '';
}
