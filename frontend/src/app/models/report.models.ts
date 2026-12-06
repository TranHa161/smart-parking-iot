
import {
  SessionStatus,
  PaymentStatus
} from './parking.models';

import { GateDirection } from './gate.models';

// ==========================
// SUMMARY
// ==========================

export interface ReportSummary {
  total_revenue: number;
  today_revenue: number;

  paid_sessions_count: number;
  total_sessions_count: number;
  active_parking_count: number;

  total_slots: number;
  available_slots: number;
  occupied_slots: number;
  reserved_slots: number;

  total_bookings: number;
  checked_in_bookings: number;
  expired_bookings: number;

  no_show_rate: number;
  avg_parking_minutes: number;
  hourly_rate: number;
}

// ==========================
// REVENUE
// ==========================

export type RevenueGroup =
  'day' | 'week' | 'month';

export interface RevenuePoint {
  period: string;
  label: string;
  revenue: number;
  sessions: number;
}

// ==========================
// TRAFFIC
// ==========================

export interface TrafficPoint {
  hour: number;
  label: string;
  entries: number;
}

// ==========================
// SESSION REPORT
// ==========================

export interface ReportSession {
  id: number;
  card_uid: string;

  booking_id: number | null;
  slot_id: number | null;
  slot_code: string;

  phone_number: string | null;
  license_plate: string | null;

  status: SessionStatus;

  time_in: string | null;
  exit_requested_at: string | null;
  paid_at: string | null;
  time_out: string | null;

  total_fee: number;
  payment_status: PaymentStatus;

  guard_confirmed: boolean;
  guard_note: string | null;

  issued_by: number | null;
  issued_by_name: string | null;

  confirmed_by: number | null;
  confirmed_by_name: string | null;
}

// ==========================
// GATE EVENTS
// ==========================

export interface GateEvent {
  id: number;
  created_at: string;

  actor_id?: number | null;
  actor_name?: string | null;

  source: string;
  event_type: string;

  gate?: GateDirection | null;
  card_uid?: string | null;
  session_id?: number | null;

  detail?: string | null;
}
