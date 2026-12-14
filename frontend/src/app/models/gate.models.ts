
import {
  SessionStatus,
  PaymentStatus
} from './parking.models';

// Hướng di chuyển
export type GateDirection = 'IN' | 'OUT';

// Hành động của barrier
export type BarrierAction = 'OPEN' | 'CLOSE';

// Trạng thái kết nối thiết bị IoT
export interface GatewayStatus {
  mqtt_connected: boolean;
  gateway_online: boolean;
  gateway_last_seen: string | null;
  mqtt_gateway_online?: boolean;
  usb_gateway_online?: boolean;
}

// Thẻ RFID
export interface RfidCard {
  id: number;
  card_uid: string;
  status: RfidCardStatus;
  is_temporary: boolean;
}

// Đăng ký thẻ RFID
export interface CardCreateRequest {
  card_uid: string;
}

// Cấp thẻ cho khách vãng lai
export interface WalkInCreateRequest {
  card_uid: string;
  slot_id?: number | null;
}

// Sự kiện quẹt thẻ
export interface GateRfidRequest {
  gate: GateDirection;
  card_uid: string;
}

// Điều khiển barrier
export interface BarrierControlRequest {
  gate?: GateDirection;
  action?: BarrierAction;
  duration_seconds?: number;
  reason: string;
}

// Xác nhận thanh toán
export interface PaymentConfirmRequest {
  session_id: number;
  guard_note?: string | null;
}

// Xác nhận xe ra khỏi bãi
export interface ExitConfirmRequest {
  session_id: number;
}

// Phiên gửi xe
export interface ParkingSession {
  id: number;
  card_uid: string;

  booking_id?: number | null;
  slot_id?: number | null;

  status: SessionStatus;

  authorized_until?: string | null;
  time_in?: string | null;
  exit_requested_at?: string | null;
  paid_at?: string | null;
  time_out?: string | null;

  total_fee: number;
  payment_status: PaymentStatus;
  guard_confirmed: boolean;

  issued_by?: number | null;
  confirmed_by?: number | null;
}

export type RfidCardStatus =
  | 'ACTIVE'
  | 'ASSIGNED'
  | 'IN_USE'
  | 'BLOCKED';


export interface CardCreateResponse {
  card_uid: string;
  status: RfidCardStatus;
}

export interface WalkInResponse {
  success: boolean;
  session_id: number;
  slot_id: number;
  card_uid: string;
  authorized_until: string;
}

export interface GateRfidResponse {
  success: boolean;
  session_id: number;
  status: SessionStatus;

  duplicate?: boolean;
  gate?: GateDirection;
  card_uid?: string;
  time_in?: string;
  exit_requested_at?: string;
  total_fee?: number;
  command_sent?: boolean;
}

export interface PaymentConfirmResponse {
  success: boolean;
  duplicate: boolean;
  session_id: number;
  total_fee: number;
  status?: SessionStatus;
  card_released?: boolean;
  command_sent: boolean;
}

export interface ExitConfirmResponse {
  success: boolean;
  duplicate: boolean;
  session_id: number;
}

export interface BarrierControlResponse {
  success: boolean;
  gate: GateDirection;
  action: BarrierAction;
  reason: string;
  actor_id: number | null;
  command_sent: boolean;
}

// Bản tin MQTT/USB giữa máy chủ và mạch
export interface MqttMessage {
  id: number;
  time: string;
  direction: 'UP' | 'DOWN';
  source: 'MQTT' | 'USB';
  topic: string;
  payload: string;
}
