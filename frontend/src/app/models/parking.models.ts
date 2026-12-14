
/* ==============================
   UI MODELS
   ============================== */

export interface ParkingLot {
  id: string;
  name: string;
  address: string;
  totalSlots: number;
  availableSlots: number;
  pricePerHour: number;
  description: string;
}

export interface Booking {
  code: string;
  lotId: string;
  lotName: string;
  address: string;
  slot: string;
  date: string;
  time: string;
  expiresAt: number;
  pricePerHour: number;
}

/* ==============================
   ENUM TYPES
   ============================== */

export type SlotStatus =
  | 'AVAILABLE'
  | 'RESERVED'
  | 'OCCUPIED';

export type BookingStatus =
  | 'PENDING'
  | 'VERIFIED'
  | 'CHECKED_IN'
  | 'EXPIRED'
  | 'CANCELLED';

export type SessionStatus =
  | 'AUTHORIZED'
  | 'PARKING'
  | 'PAYMENT_PENDING'
  | 'PAID'
  | 'EXITED'
  | 'CANCELLED';

export type PaymentStatus =
  | 'UNPAID'
  | 'PAID';

export type UserRole =
  | 'user'
  | 'guard'
  | 'admin';

/* ==============================
   SLOT API MODELS
   ============================== */

export interface ParkingSlot {
  id: number;
  hw_index?: number;
  code: string;
  status: SlotStatus;
  sensor_id?: string | null;
  distance_cm: number;
  distance_measured?: boolean;
  updated_at?: string | null;
  /** Giờ hết giữ chỗ của lượt đặt đang chờ khách tới */
  reserved_until?: string | null;
}

export interface SlotCreateRequest {
  code: string;
  hw_index: number;
  sensor_id?: string | null;
}

/* ==============================
   BOOKING API MODELS
   ============================== */

export interface BookingCreateRequest {
  phone_number?: string | null;
  slot_id?: number | null;
  license_plate?: string | null;
}

export interface BookingResponse {
  id: number;
  phone_number: string;
  slot_id: number;
  slot_code?: string | null;
  user_id?: number | null;
  license_plate?: string | null;

  qr_code_token?: string | null;
  qr_code_base64?: string | null;

  status: BookingStatus;
  session_status?: SessionStatus | null;

  total_fee?: number | null;

  time_in?: string | null;
  time_out?: string | null;

  created_at: string;
  expires_at: string;
  remaining_seconds: number;
}

export interface QrCheckResponse {
  booking_id: number;
  slot_id: number;
  slot_code: string;
  expires_at: string;
}

export interface BookingVerifyRequest {
  qr_code_token: string;
  rfid_card_uid: string;
}

export interface BookingVerifyResponse {
  success: boolean;
  booking_id: number;
  slot_id: number;
  session_id: number;
  message: string;
}

export interface AdminBookingItem {
  id: number;
  user_id?: number | null;
  user_name?: string | null;
  phone_number: string;
  slot_id: number;
  slot_code?: string | null;
  license_plate?: string | null;
  status: BookingStatus;
  session_status?: SessionStatus | null;
  total_fee?: number | null;
  created_at: string;
  expires_at: string;
}

export interface AdminBookingListResponse {
  total: number;
  items: AdminBookingItem[];
}

export interface AdminBookingQuery {
  status?: BookingStatus | '';
  from?: string;
  to?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface PublicConfig {
  hourly_rate: number;
  booking_expiration_minutes: number;
  entry_authorization_minutes: number;
  slot_count: number;
  exit_reopen_window_minutes: number;
}