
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
  code: string;
  status: SlotStatus;
  sensor_id?: string | null;
  distance_cm: number;
  updated_at?: string | null;
}

export interface SlotCreateRequest {
  code: string;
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