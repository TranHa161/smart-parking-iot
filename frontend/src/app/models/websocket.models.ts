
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
  | 'SLOT_DISTANCE'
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
  hw_index?: number;
  code: string;
  status: SlotStatus;
  distance_cm: number;
  distance_measured?: boolean;
}

export interface SlotDistanceData {
  id: number;
  hw_index?: number;
  code: string;
  distance_cm: number;
  distance_measured: boolean;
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

export type RfidScanAction =
  | 'ISSUE_CANDIDATE'
  | 'EXIT_REOPEN'
  | 'GATE_FLOW'
  | 'BLOCKED'
  | 'DENIED';

export interface RfidScannedData {
  card_uid: string;
  card_status?: string;
  newly_registered?: boolean;
  action?: RfidScanAction;
  gate?: GateDirection;
  session_id?: number | null;
  slot_id?: number | null;
  issued?: boolean;
  command_sent?: boolean;
  reason?: string | null;
  total_fee?: number | null;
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
  slot_id?: number | null;
  time_out?: string | null;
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
  card_released?: boolean;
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

  SLOT_DISTANCE: SlotDistanceData;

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

export interface WebSocketIssueModeMessage {
  type: 'ISSUE_MODE';
  enabled: boolean;
  qr_token?: string;
  slot_id?: number | null;
}

export type WebSocketOutgoingMessage =
  | WebSocketIssueModeMessage;
