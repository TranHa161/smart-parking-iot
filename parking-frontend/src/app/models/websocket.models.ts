
import {
  SlotStatus,
  SessionStatus
} from './parking.models';

import {
  GateDirection,
  BarrierAction
} from './gate.models';

// ==========================
// CONNECTION
// ==========================

export type WebSocketChannel =
  | 'public'
  | 'staff';

export type WebSocketStatus =
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'UNAUTHORIZED';

// ==========================
// EVENT TYPES
// ==========================

export type WebSocketEventType =
  | 'SLOT_UPDATED'
  | 'BOOKING_EXPIRED'
  | 'BOOKING_CANCELLED'
  | 'BOOKING_VERIFIED'
  | 'ENTRY_EXPIRED'
  | 'VEHICLE_EXITED'
  | 'GATE_EVENT'
  | 'RFID_SCANNED'
  | 'GATEWAY_STATUS'
  | 'GATE_DENIED'
  | 'PAYMENT_REQUIRED'
  | 'PAYMENT_CONFIRMED'
  | 'BARRIER_OVERRIDE';

// ==========================
// EVENT DATA
// ==========================

export interface SlotUpdatedData {
  id: number;
  code: string;
  status: SlotStatus;
  distance_cm: number;
}

export interface BookingEventData {
  booking_id: number;
  slot_id: number;
}

export interface BookingVerifiedData
  extends BookingEventData {

  success: boolean;
  session_id: number;
  message: string;
}

export interface EntryExpiredData {
  session_id: number;
  slot_id: number;
}

export interface GatewayStatusData {
  online: boolean;
  last_seen: string;
}

export interface RfidScannedData {
  card_uid: string;
}

export interface GateDeniedData {
  card_uid: string;
  gate: GateDirection;
  reason: string;
}

export interface GateEventData {
  success: boolean;
  session_id: number;
  status: SessionStatus;
  gate?: GateDirection;
  card_uid?: string;
  time_in?: string;
  duplicate?: boolean;
}

export interface PaymentRequiredData {
  success: boolean;
  session_id: number;
  card_uid: string;
  status: SessionStatus;
  total_fee: number;
  time_in: string;
  exit_requested_at: string;
}

export interface PaymentConfirmedData {
  success: boolean;
  duplicate: boolean;
  session_id: number;
  total_fee: number;
  status: SessionStatus;
}

export interface VehicleExitedData {
  success: boolean;
  duplicate: boolean;
  session_id: number;
}

export interface BarrierOverrideData {
  gate: GateDirection;
  action: BarrierAction;
  reason: string;
  actor_id: number | null;
  command_sent: boolean;
}

// ==========================
// EVENT DATA MAPPING
// ==========================

export interface WebSocketEventMap {
  SLOT_UPDATED: SlotUpdatedData;

  BOOKING_EXPIRED: BookingEventData;

  BOOKING_CANCELLED: BookingEventData;

  BOOKING_VERIFIED: BookingVerifiedData;

  ENTRY_EXPIRED: EntryExpiredData;

  VEHICLE_EXITED: VehicleExitedData;

  GATE_EVENT: GateEventData;

  RFID_SCANNED: RfidScannedData;

  GATEWAY_STATUS: GatewayStatusData;

  GATE_DENIED: GateDeniedData;

  PAYMENT_REQUIRED: PaymentRequiredData;

  PAYMENT_CONFIRMED: PaymentConfirmedData;

  BARRIER_OVERRIDE: BarrierOverrideData;
}

// ==========================
// GENERIC MESSAGE
// ==========================

export interface WebSocketMessage {
  event: string;
  data: unknown;
}
