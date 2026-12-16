
import {
  Component,
  OnInit,
  DestroyRef,
  inject,
  signal,
  computed,
  HostListener
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { QrScannerComponent } from './qr-scanner.component';

import {
  finalize,
  forkJoin,
  catchError,
  of,
  Subject,
  auditTime,
  filter,
  interval,
  timeout
} from 'rxjs';

import {
  takeUntilDestroyed
} from '@angular/core/rxjs-interop';

import { SlotMapComponent } from './slot-map.component';
import { BookingService } from '../../../services/booking.service';
import { GateService } from '../../../services/gate.service';
import { SlotService } from '../../../services/slot.service';
import { WebsocketService } from '../../../services/websocket.service';

import {
  ParkingSlot,
  QrCheckResponse,
  SessionStatus
} from '../../../models/parking.models';

import {
  GatewayStatus,
  GateDirection,
  ParkingSession
} from '../../../models/gate.models';

import {
  PaymentConfirmedData,
  PaymentRequiredData,
  RfidScannedData
} from '../../../models/websocket.models';
import { formatVnClock, formatVnDate, parseApiDate } from '../../../shared/date.util';

// Xe đã quẹt ra, đang chờ bảo vệ thu tiền để mở cổng
interface ExitDue {
  id: number;
  card_uid: string;
  slot_id?: number | null;
  total_fee: number;
  time_in?: string | null;
  exit_requested_at?: string | null;
}

interface RfidActivityLog {
  time: string;
  cardUid: string;
  action: string;
  text: string;
}

@Component({
  selector: 'app-admin-check-in',
  standalone: true,
  imports: [FormsModule, RouterLink, QrScannerComponent, SlotMapComponent],

  template: `
    <div class="checkin-page">

      <header class="page-header">
        <h1>Check-in</h1>

        <span class="health" [attr.data-level]="health().level">
          <span class="dot"></span>{{ health().label }}
        </span>

        <div class="header-actions">
          <button
            type="button"
            class="btn icon-btn"
            title="Làm mới"
            aria-label="Làm mới"
            [disabled]="loading()"
            (click)="loadData()"
          >
            <i class="pi pi-refresh" [class.pi-spin]="loading()"></i>
          </button>
          <button type="button" class="btn btn-danger" (click)="openOverride(overrideDialog)">
            <i class="pi pi-unlock"></i> Mở cổng khẩn cấp
          </button>
        </div>
      </header>

      @if (health().hint) {
        <div class="notice" [attr.data-level]="health().level" role="status">
          <span>{{ health().hint }}</span>
          @if (websocketService.status() === 'DISCONNECTED') {
            <button type="button" class="btn" (click)="websocketService.reconnect()">Kết nối lại</button>
          }
        </div>
      }

      @if (loadError()) {
        <div class="notice" data-level="error" role="alert">
          <span>{{ loadError() }}</span>
          <button type="button" class="btn" [disabled]="loading()" (click)="loadData()">Tải lại</button>
        </div>
      }

      <!-- Kết quả quẹt thẻ -->
      <section
        class="hero"
        [attr.data-tone]="hero().tone"
        [attr.role]="hero().tone === 'error' ? 'alert' : 'status'"
      >
        <i class="pi" [class]="hero().icon" aria-hidden="true"></i>
        <div class="hero-body">
          <strong>{{ hero().title }}</strong>
          <p>{{ hero().text }}</p>
        </div>
        @if (message()) {
          <button type="button" class="btn icon-btn" aria-label="Đóng thông báo" (click)="clearMessage()">
            <i class="pi pi-times"></i>
          </button>
        }
      </section>

      <!-- Xe ra chờ thu tiền: cổng chỉ mở khi bảo vệ xác nhận -->
      @for (exit of pendingExits(); track exit.id) {
        <section class="exit-due" aria-live="polite" [attr.aria-label]="'Xe ra chờ thu tiền, thẻ ' + exit.card_uid">
          <div class="exit-info">
            <span class="exit-label">Xe ra · {{ getSlotCode(exit.slot_id) }} · Thẻ {{ exit.card_uid }}</span>
            <strong class="exit-fee">{{ formatCurrency(exit.total_fee) }}</strong>
            <span>Vào {{ formatDate(exit.time_in) }} · Gửi {{ formatDuration(exit.time_in, exit.exit_requested_at) }}</span>
            @if (exitError()?.id === exit.id) {
              <p class="exit-error" role="alert">{{ exitError()!.text }}</p>
            }
          </div>
          <button
            type="button"
            class="btn btn-pay"
            [disabled]="confirmingId() !== null"
            (click)="confirmExitPayment(exit)"
          >
            <i class="pi pi-lock-open" aria-hidden="true"></i>
            {{ confirmingId() === exit.id ? 'Đang mở cổng...' : 'Đã thu · Mở cổng' }}
            @if (pendingExits().length === 1 && confirmingId() === null) {
              <kbd>Enter</kbd>
            }
          </button>
        </section>
      }

      <!-- Chọn trước khi quẹt thẻ -->
      <div class="options">

        <app-slot-map
          [slots]="slots()"
          [sessions]="sessions()"
          [locked]="!!qrToken.trim()"
          [(selectedId)]="selectedSlotId"
        />

        <section class="panel scan-panel">
          <h2>Khách đã đặt chỗ</h2>

          @if (qrToken.trim()) {
            <div class="qr-ready">
              <i class="pi" [class]="qrBooking() ? 'pi-check-circle' : 'pi-qrcode'" aria-hidden="true"></i>
              <div role="status">
                @if (qrBooking(); as booking) {
                  <strong>Hợp lệ · Ô {{ booking.slot_code }}</strong>
                  <span>Giữ đến {{ formatClock(booking.expires_at) }}. Mời quẹt thẻ.</span>
                } @else {
                  <strong>Đã nhận mã QR</strong>
                  <span>{{ qrChecking() ? 'Đang kiểm tra...' : 'Chưa kiểm tra được, quẹt thẻ để xác nhận.' }}</span>
                }
              </div>
              <button
                type="button"
                class="btn qr-clear"
                aria-label="Bỏ mã QR đã quét"
                (click)="qrToken = ''"
              >
                Bỏ
              </button>
            </div>
          } @else {
            @if (qrError()) {
              <p class="qr-error" role="alert"><i class="pi pi-times-circle" aria-hidden="true"></i> {{ qrError() }}</p>
            }
            <app-qr-scanner (scanned)="onQrScanned($event)" />
          }
        </section>

      </div>

      <!-- Lượt gần đây -->
      <section class="panel">
        <h2>
          Lượt gần đây
          <a routerLink="/admin/parking-sessions">Xem tất cả</a>
        </h2>

        <div class="table-wrapper">
          <table class="stack-table">
            <thead>
              <tr>
                <th>Vị trí</th>
                <th>Khách</th>
                <th>Trạng thái</th>
                <th>Vào</th>
                <th>Ra</th>
                <th>Thẻ</th>
              </tr>
            </thead>
            <tbody>
              @for (session of recentSessions(); track session.id) {
                <tr>
                  <td data-label="Vị trí"><strong>{{ getSlotCode(session.slot_id) }}</strong></td>
                  <td data-label="Khách">{{ session.booking_id ? 'Đặt trước' : 'Vãng lai' }}</td>
                  <td data-label="Trạng thái">
                    <span class="badge" [attr.data-status]="session.status">
                      {{ session.time_out && session.status === 'PAYMENT_PENDING'
                        ? 'Đã ra · Chờ thu phí' : getStatusLabel(session.status) }}
                    </span>
                  </td>
                  <td data-label="Vào">{{ formatDate(session.time_in) }}</td>
                  <td data-label="Ra">{{ session.time_in && session.time_out ? formatDate(session.time_out) : '—' }}</td>
                  <td data-label="Thẻ" class="muted">{{ session.card_uid }}</td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="6" class="empty">{{ loading() ? 'Đang tải...' : 'Chưa có lượt gửi xe' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>

        @if (recentRfidLogs().length) {
          <details class="log">
            <summary>Các lần quẹt vừa rồi ({{ recentRfidLogs().length }})</summary>
            <ul>
              @for (log of recentRfidLogs(); track log) {
                <li><span class="muted">{{ formatDate(log.time) }}</span> {{ log.cardUid }} · {{ log.text }}</li>
              }
            </ul>
          </details>
        }
      </section>

      <!-- Mở cổng khẩn cấp -->
      <dialog
        #overrideDialog
        class="override"
        aria-labelledby="override-title"
        (cancel)="overriding() && $event.preventDefault()"
      >
        <h2 id="override-title">Mở cổng khẩn cấp</h2>

        <div class="row" role="group" aria-label="Chọn cổng">
          @for (gate of gates; track gate.value) {
            <button
              type="button"
              class="btn choice"
              [class.selected]="overrideGate === gate.value"
              [attr.aria-pressed]="overrideGate === gate.value"
              [disabled]="overriding()"
              (click)="overrideGate = gate.value"
            >
              {{ gate.label }}
            </button>
          }
        </div>

        <label for="override-reason">Lý do</label>
        <div class="row reasons">
          @for (reason of overrideReasons; track reason) {
            <button type="button" class="btn" [disabled]="overriding()" (click)="overrideReason = reason">
              {{ reason }}
            </button>
          }
        </div>
        <input
          id="override-reason"
          type="text"
          class="control"
          maxlength="255"
          placeholder="Chọn ở trên hoặc nhập lý do"
          autocomplete="off"
          [(ngModel)]="overrideReason"
          [disabled]="overriding()"
        />

        @if (overrideError()) {
          <p class="error-text" role="alert">{{ overrideError() }}</p>
        }

        <div class="row dialog-actions">
          <button type="button" class="btn" [disabled]="overriding()" (click)="overrideDialog.close()">Hủy</button>
          <button
            type="button"
            class="btn btn-danger"
            [disabled]="overriding() || overrideReason.trim().length < 3"
            (click)="overrideBarrier(overrideDialog)"
          >
            {{ overriding() ? 'Đang gửi lệnh...' : overrideGate === 'IN' ? 'Mở cổng vào' : 'Mở cổng ra' }}
          </button>
        </div>
      </dialog>

    </div>
  `,
  styles: [`
    .checkin-page { max-width: 1100px; margin: 0 auto; display: grid; gap: 16px; }
    .checkin-page > * { min-width: 0; }
    h1 { margin: 0; font-size: 24px; }
    h2 {
      display: flex; justify-content: space-between; align-items: baseline; gap: 12px;
      margin: 0 0 14px; font-size: 16px;
    }
    h2 a { font-size: 14px; font-weight: 500; }
    .muted { color: var(--muted); }

    .page-header, .header-actions, .row, .notice, .hero, .health {
      display: flex; align-items: center; gap: 12px;
    }
    .page-header, .row { flex-wrap: wrap; }
    .header-actions { margin-left: auto; }

    .health { gap: 8px; color: var(--muted); }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: #94a3b8; }
    .health[data-level="ok"] .dot { background: #16a34a; }
    .health[data-level="error"] .dot { background: #dc2626; }

    .btn {
      min-height: 44px; padding: 0 16px;
      display: inline-flex; align-items: center; justify-content: center; gap: 8px;
      border: 1px solid #cbd5e1; background: #fff; color: var(--ink);
      border-radius: 12px; font-weight: 600; white-space: nowrap; cursor: pointer;
    }
    .btn:hover:not(:disabled) { border-color: #64748b; text-decoration: none; }
    .btn:focus-visible, .control:focus-visible, summary:focus-visible {
      outline: 2px solid var(--brand); outline-offset: 2px;
    }
    .btn:disabled { opacity: .5; cursor: not-allowed; }
    .icon-btn { width: 44px; padding: 0; }
    .btn-primary { background: var(--brand); border-color: var(--brand); color: #fff; }
    .btn-danger { border-color: #fca5a5; color: var(--danger); }
    .dialog-actions .btn-danger { background: var(--danger); color: #fff; }

    .notice {
      justify-content: space-between; padding: 12px 16px; border-radius: 12px;
      background: #fef2f2; color: var(--danger); white-space: pre-line;
    }

    .hero {
      min-height: 150px; gap: 20px; padding: 24px 28px;
      border-radius: 18px; background: var(--brand-soft); color: var(--brand-dark);
    }
    .hero > .pi { font-size: 44px; }
    .hero-body { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .hero strong { font-size: 30px; line-height: 1.2; }
    .hero p { margin: 6px 0 0; font-size: 16px; }
    .hero[data-tone="ok"] { background: #15803d; color: #fff; }
    .hero[data-tone="error"] { background: #b91c1c; color: #fff; }
    .hero[data-tone="off"] { background: #e2e8f0; color: #475569; }

    .exit-due {
      display: flex; flex-wrap: wrap; align-items: center; gap: 20px; padding: 20px 24px;
      border: 2px solid #f59e0b; border-radius: 18px; background: #fffbeb; color: #78350f;
    }
    .exit-info { flex: 1; min-width: 220px; display: grid; gap: 4px; overflow-wrap: anywhere; }
    .exit-label { font-weight: 600; }
    .exit-fee { font-size: 34px; line-height: 1.15; color: #92400e; }
    .exit-error { margin: 4px 0 0; color: var(--danger); font-weight: 600; }
    .btn-pay {
      min-height: 56px; padding: 0 24px; font-size: 17px;
      background: #15803d; border-color: #15803d; color: #fff;
    }
    .btn-pay:hover:not(:disabled) { background: #166534; border-color: #166534; }
    .btn-pay kbd {
      padding: 2px 6px; border: 1px solid rgba(255, 255, 255, .6); border-radius: 6px;
      font: 600 12px/1.2 inherit; opacity: .9;
    }

    .options { display: grid; grid-template-columns: minmax(0, 2fr) minmax(260px, 1fr); gap: 16px; align-items: start; }
    .panel { padding: 18px 20px; background: #fff; border: 1px solid var(--line); border-radius: 14px; }
    .control {
      width: 100%; min-height: 44px; padding: 0 12px;
      border: 1px solid #cbd5e1; border-radius: 10px; background: #fff; color: var(--ink);
    }
    .row .control { flex: 1; width: auto; min-width: 180px; }
    .qr-ready {
      display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 14px;
      border-radius: 12px; background: var(--status-available-bg); color: #166534;
    }
    .qr-ready > .pi { font-size: 30px; }
    .qr-ready div { flex: 1; min-width: 130px; }
    .qr-ready strong { display: block; font-size: 18px; }
    .qr-error {
      margin: 0 0 12px; padding: 12px 14px; border-radius: 12px;
      background: var(--status-occupied-bg); color: #991b1b; font-weight: 600;
    }

    summary { cursor: pointer; font-weight: 600; }
    .log { margin-top: 14px; }
    .log ul { margin: 10px 0 0; padding: 0; list-style: none; line-height: 1.9; }

    .table-wrapper { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 12px 10px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap; }
    th { color: var(--muted); font-weight: 600; }
    .empty { padding: 24px; text-align: center; color: var(--muted); }

    .badge {
      padding: 5px 10px; border-radius: 20px; font-size: 13px;
      background: var(--status-neutral-bg); color: var(--status-neutral);
    }
    .badge[data-status="AUTHORIZED"], .badge[data-status="PAYMENT_PENDING"] {
      background: var(--status-reserved-bg); color: #92400e;
    }
    .badge[data-status="PARKING"] { background: var(--status-info-bg); color: var(--status-info); }
    .badge[data-status="PAID"], .badge[data-status="EXITED"] {
      background: var(--status-available-bg); color: #166534;
    }

    .override { width: min(480px, calc(100vw - 32px)); padding: 24px; border: 0; border-radius: 18px; color: var(--ink); }
    .override::backdrop { background: rgba(15, 23, 42, .5); }
    .override label { display: block; margin: 18px 0 8px; font-weight: 600; }
    .choice { flex: 1; }
    .choice.selected { border-color: var(--brand); background: var(--brand-soft); color: var(--brand-dark); }
    .reasons { gap: 8px; margin-bottom: 10px; }
    .dialog-actions { justify-content: flex-end; margin-top: 20px; }
    .error-text { color: var(--danger); }

    @media (max-width: 900px) {
      .options { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 760px) {
      .header-actions { width: 100%; margin-left: 0; }
      .header-actions .icon-btn { flex-shrink: 0; }
      .header-actions { gap: 8px; }
      .header-actions .btn-danger { flex: 1; min-width: 0; padding-inline: 4px; }
      /* Điện thoại: quét QR nằm ngay đầu trang */
      .options { display: contents; }
      .page-header, .notice, .exit-due { order: -2; }
      .exit-due { gap: 14px; padding: 16px; }
      .exit-fee { font-size: 28px; }
      .btn-pay { width: 100%; }
      .scan-panel { order: -1; }
      .scan-panel h2 { display: none; }
      .hero { min-height: 0; gap: 14px; padding: 16px; }
      .hero:has(.btn) { flex-wrap: wrap; }
      .hero > .pi { font-size: 30px; }
      .hero strong { font-size: 21px; }
      .hero p { margin-top: 2px; font-size: 14px; }
    }
  `]
})

export class CheckInComponent implements OnInit {

  // ==========================
  // LIFECYCLE
  // ==========================

  private readonly destroyRef = inject(DestroyRef);

  private readonly refreshSubject = new Subject<void>();

  private refreshPending = false;

  // ==========================
  // STATE
  // ==========================

  readonly slots = signal<ParkingSlot[]>([]);

  readonly sessions = signal<ParkingSession[]>([]);

  readonly gateway =
    signal<GatewayStatus | null>(null);

  readonly loading = signal(false);

  readonly slotsReady = signal(false);

  readonly message = signal('');

  readonly loadError = signal('');

  readonly isError = signal(false);

  readonly messageTitle = signal('');

  // Lượt xe ra nhận qua WebSocket, trước khi danh sách phiên kịp tải lại
  private readonly liveExits = signal<ExitDue[]>([]);

  // Lượt đã thu tiền (tại trang này hoặc trang khác), ẩn ngay không chờ tải lại
  private readonly settledExits = signal<ReadonlySet<number>>(new Set());

  readonly confirmingId = signal<number | null>(null);

  readonly exitError = signal<{ id: number; text: string } | null>(null);

  private messageTimer?: ReturnType<typeof setTimeout>;

  readonly recentRfidLogs = signal<RfidActivityLog[]>([]);

  readonly overriding = signal(false);

  readonly overrideError = signal('');

  // ==========================
  // FORM DATA
  // ==========================

  private readonly qrValue = signal('');
  readonly qrBooking = signal<QrCheckResponse | null>(null);
  readonly qrChecking = signal(false);
  readonly qrError = signal('');
  get qrToken(): string { return this.qrValue(); }
  set qrToken(value: string) {
    this.qrValue.set(value);
    this.qrBooking.set(null);
    this.qrChecking.set(false);
    this.qrError.set('');
    this.sendIssueMode(true);
  }

  private slotValue: number | null = null;
  get selectedSlotId(): number | null { return this.slotValue; }
  set selectedSlotId(value: number | null) {
    this.slotValue = value;
    this.sendIssueMode(true);
  }

  overrideGate: GateDirection = 'IN';

  overrideReason = '';

  readonly gates: { value: GateDirection; label: string }[] = [
    { value: 'IN', label: 'Cổng vào' },
    { value: 'OUT', label: 'Cổng ra' }
  ];

  readonly overrideReasons = ['Xe ưu tiên', 'Đầu đọc thẻ hỏng', 'Hỗ trợ khách'];

  // ==========================
  // COMPUTED STATE
  // ==========================

  readonly availableSlots = computed(() =>
    this.slots().filter(
      slot => slot.status === 'AVAILABLE'
    )
  );

  // Lượt có hoạt động mới nhất lên đầu; thẻ đã cấp mà chưa quẹt vào luôn đứng trước
  readonly recentSessions = computed(() => {
    const key = (s: ParkingSession) =>
      s.time_out || s.time_in || (s.status === 'AUTHORIZED' ? '9' : '');
    return [...this.sessions()]
      .sort((a, b) => key(b).localeCompare(key(a)) || b.id - a.id)
      .slice(0, 5);
  });

  // Xe đã quẹt ra và đang chờ thu tiền, xe đến trước đứng trước
  readonly pendingExits = computed((): ExitDue[] => {
    const settled = this.settledExits();
    const due = new Map<number, ExitDue>();
    const closed = new Set<number>();
    for (const s of this.sessions()) {
      if (s.status === 'PAYMENT_PENDING' && !s.time_out) {
        due.set(s.id, s);
      } else if (s.status !== 'PARKING' && s.status !== 'PAYMENT_PENDING') {
        closed.add(s.id);
      }
    }
    for (const exit of this.liveExits()) {
      if (!due.has(exit.id) && !closed.has(exit.id)) due.set(exit.id, exit);
    }
    return [...due.values()]
      .filter(exit => !settled.has(exit.id))
      .sort((a, b) => (a.exit_requested_at ?? '').localeCompare(b.exit_requested_at ?? '') || a.id - b.id);
  });

  // Gộp WebSocket, MQTT và ESP32 thành một trạng thái
  readonly health = computed((): { level: 'ok' | 'wait' | 'error'; label: string; hint: string } => {
    const ws = this.websocketService.status();
    if (ws === 'UNAUTHORIZED') {
      return { level: 'error', label: 'Hết phiên', hint: 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.' };
    }
    if (ws === 'DISCONNECTED') {
      return { level: 'error', label: 'Mất kết nối', hint: 'Mất kết nối máy chủ, thẻ mới sẽ bị từ chối.' };
    }
    if (ws !== 'CONNECTED') return { level: 'wait', label: 'Đang kết nối...', hint: '' };

    const gateway = this.gateway();
    if (!gateway) {
      return { level: 'wait', label: this.loading() ? 'Đang kiểm tra...' : 'Chưa rõ trạng thái thiết bị', hint: '' };
    }
    if (!gateway.gateway_online) {
      return {
        level: 'error',
        label: 'Thiết bị mất kết nối',
        hint: gateway.mqtt_connected
          ? 'ESP32 đang offline. Kiểm tra nguồn và Wi-Fi của mạch.'
          : 'Máy chủ mất kết nối MQTT nên không nhận được thẻ.'
      };
    }
    return { level: 'ok', label: 'Sẵn sàng', hint: '' };
  });

  readonly hero = computed(() => {
    if (this.message()) {
      return {
        tone: this.isError() ? 'error' : 'ok',
        icon: this.isError() ? 'pi-times-circle' : 'pi-check-circle',
        title: this.messageTitle(),
        text: this.message()
      };
    }
    if (this.health().level === 'error') {
      return { tone: 'off', icon: 'pi-ban', title: 'Tạm ngưng nhận thẻ', text: 'Chờ kết nối lại.' };
    }
    if (this.websocketService.status() !== 'CONNECTED') {
      return { tone: 'off', icon: 'pi-hourglass', title: 'Đang kết nối', text: 'Chờ một chút trước khi quẹt thẻ.' };
    }
    const full = this.slotsReady() && this.availableSlots().length === 0;
    return {
      tone: 'idle',
      icon: 'pi-id-card',
      title: 'Mời quẹt thẻ',
      text: this.qrValue().trim()
        ? this.qrBooking() ? `Khách đặt chỗ vào ô ${this.qrBooking()!.slot_code}` : 'Khách đã đặt chỗ'
        : full
          ? 'Đã hết chỗ cho khách vãng lai. Khách đặt trước và xe ra vẫn quẹt bình thường.'
          : 'Quẹt lần đầu để vào, quẹt lại để ra.'
    };
  });

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  constructor(
    private gateService: GateService,
    private slotService: SlotService,
    private bookingService: BookingService,
    public websocketService: WebsocketService
  ) {}

  // ==========================
  // INITIALIZATION
  // ==========================

  ngOnInit(): void {

    this.setupRefreshPipeline();

    this.setupRealtimeListeners();

    this.setupFallbackRefresh();

    this.sendIssueMode(true);

    this.destroyRef.onDestroy(() => {
      this.sendIssueMode(false);
      clearTimeout(this.messageTimer);
    });

    this.keepScreenOn();

    this.loadData();

  }

  // Giữ màn hình sáng để điện thoại sẵn sàng quét khách tiếp theo
  private keepScreenOn(): void {
    let lock: WakeLockSentinel | undefined;
    const request = async () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (this.destroyRef.destroyed) void next.release();
        else lock = next;
      } catch {
        // Máy đang tiết kiệm pin: màn hình tắt như bình thường
      }
    };
    // Trình duyệt tự nhả khóa khi chuyển ứng dụng, nên xin lại lúc quay về
    document.addEventListener('visibilitychange', request);
    this.destroyRef.onDestroy(() => {
      document.removeEventListener('visibilitychange', request);
      void lock?.release();
    });
    void request();
  }

  private sendIssueMode(enabled: boolean): void {
    const qr = enabled ? this.qrToken.trim() : '';
    this.websocketService.send({
      type: 'ISSUE_MODE',
      enabled,
      qr_token: qr,
      slot_id: enabled && !qr ? this.selectedSlotId : null
    });
  }

  onQrScanned(token: string): void {
    this.clearMessage();
    this.qrToken = token;
    this.qrChecking.set(true);
    this.bookingService.checkQr(token)
      .pipe(timeout(10000), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: booking => {
          if (this.qrToken !== token) return;
          this.qrChecking.set(false);
          this.qrBooking.set(booking);
        },
        error: err => {
          if (this.qrToken !== token) return;
          this.qrChecking.set(false);
          // Lỗi mạng thì giữ mã, máy chủ vẫn kiểm tra lại khi quẹt thẻ
          if ([404, 409, 410].includes(err?.status)) {
            this.rejectQr(this.getErrorMessage(err, 'Mã QR không dùng được.'));
          }
        }
      });
  }

  private rejectQr(reason: string): void {
    this.qrToken = '';
    this.qrError.set(reason);
  }

  // ==========================
  // REFRESH PIPELINE
  // ==========================

  private setupRefreshPipeline(): void {

    this.refreshSubject
      .pipe(

        auditTime(1500),

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        this.loadData();

      });

  }

  private requestRefresh(): void {

    if (this.destroyRef.destroyed) return;

    if (this.loading()) {

      this.refreshPending = true;

      return;

    }

    this.refreshSubject.next();

  }

  private flushPendingRefresh(): void {

    if (
      this.refreshPending &&
      !this.loading() &&
      !this.destroyRef.destroyed
    ) {

      this.refreshPending = false;

      this.requestRefresh();

    }

  }

  // ==========================
  // WEBSOCKET LISTENERS
  // ==========================

  private setupRealtimeListeners(): void {

    const refreshEvents = new Set<string>([

      'SLOT_UPDATED',

      'GATEWAY_STATUS',

      'BOOKING_VERIFIED',

      'BOOKING_EXPIRED',

      'BOOKING_CANCELLED',

      'ENTRY_EXPIRED',

      'GATE_EVENT',

      'GATE_DENIED',

      'PAYMENT_REQUIRED',

      'PAYMENT_CONFIRMED',

      'VEHICLE_EXITED',

      'BARRIER_OVERRIDE'

    ]);

    this.websocketService.messages$
      .pipe(

        filter(message =>
          refreshEvents.has(message.event)
        ),

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        this.requestRefresh();

      });

    this.websocketService.messages$
      .pipe(
        filter(message => message.event === 'PAYMENT_REQUIRED'),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(message => {
        const data = message.data as PaymentRequiredData;
        if (data.status !== 'PAYMENT_PENDING' || data.time_out) return;
        const exit: ExitDue = {
          id: data.session_id,
          card_uid: data.card_uid,
          slot_id: data.slot_id,
          total_fee: data.total_fee,
          time_in: data.time_in,
          exit_requested_at: data.exit_requested_at
        };
        this.liveExits.update(list => [...list.filter(e => e.id !== exit.id), exit]);
      });

    this.websocketService.messages$
      .pipe(
        filter(message => message.event === 'PAYMENT_CONFIRMED'),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(message => {
        this.settleExit((message.data as PaymentConfirmedData).session_id);
      });

    this.websocketService.on('RFID_SCANNED')
      .pipe(
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(event => {
        this.handleRfidScanned(event);
      });

    // Vé hết hạn hoặc bị hủy trong lúc đang chờ quẹt thẻ
    this.websocketService.messages$
      .pipe(
        filter(message => message.event === 'BOOKING_EXPIRED' || message.event === 'BOOKING_CANCELLED'),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(message => {
        const booking = this.qrBooking();
        if (booking && (message.data as { booking_id: number }).booking_id === booking.booking_id) {
          this.rejectQr(message.event === 'BOOKING_EXPIRED' ? 'Mã QR đã hết hạn' : 'Lượt đặt đã bị hủy');
        }
      });

    // Bật lại ISSUE_MODE mỗi khi WS mở kết nối (lần đầu & reconnect)
    this.websocketService.connected$
      .pipe(
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {
        this.sendIssueMode(true);
      });

    // Đồng bộ lại sau khi mất kết nối
    this.websocketService.reconnected$
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        this.requestRefresh();

      });

  }

  private setupFallbackRefresh(): void {
    interval(30000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        const wsStatus = this.websocketService.status();
        if (
          wsStatus !== 'CONNECTED' &&
          wsStatus !== 'UNAUTHORIZED' &&
          !this.loading()
        ) {
          this.requestRefresh();
        }
      });
  }

  private appendRfidLog(
    cardUid: string,
    action: string,
    text: string
  ): void {
    const entry: RfidActivityLog = {
      time: new Date().toISOString(),
      cardUid,
      action,
      text
    };
    this.recentRfidLogs.update(logs => [entry, ...logs].slice(0, 8));
  }

  private handleRfidScanned(event: RfidScannedData): void {
    const cardUid = (event.card_uid ?? '').trim().toUpperCase();
    if (!cardUid) {
      return;
    }

    const action = event.action ?? 'ISSUE_CANDIDATE';
    if (action === 'BLOCKED' || action === 'DENIED') {
      const reason = event.reason || (action === 'BLOCKED' ? 'Thẻ đã bị khóa' : 'Thẻ bị từ chối');
      this.appendRfidLog(cardUid, action, reason);
      this.showMessage(`${reason} · Thẻ ${cardUid}`, true, 'Từ chối thẻ');
      return;
    }

    if (action === 'ISSUE_CANDIDATE') {
      this.appendRfidLog(cardUid, action, 'Chỉ nhận UID, chưa ghi nhận xe vào');
      this.showMessage('Máy chủ chưa hỗ trợ quẹt thẻ trực tiếp. Hãy cập nhật máy chủ.', true);
      this.requestRefresh();
      return;
    }

    if (event.issued) {
      this.slotValue = null;
      this.qrToken = '';
    }

    const reopened = action === 'EXIT_REOPEN';
    const direction = reopened ? 'Mở lại cổng ra' : event.gate === 'OUT' ? 'Xe ra' : 'Xe vào';
    const title = `${direction} · ${this.getSlotCode(event.slot_id)}`;
    const sent = event.command_sent === true;

    // Quẹt ra chỉ báo phí lên màn hình cổng, cổng mở khi bảo vệ bấm "Đã thu"
    if (event.gate === 'OUT' && !reopened) {
      const fee = event.total_fee != null ? this.formatCurrency(event.total_fee) : 'phí gửi xe';
      this.appendRfidLog(cardUid, 'OUT', `${title} · Chờ thu ${fee}`);
      this.showMessage(
        sent
          ? `Thu ${fee} rồi bấm "Đã thu · Mở cổng" · Thẻ ${cardUid}`
          : `Màn hình cổng chưa hiện được số tiền, hãy báo khách ${fee} · Thẻ ${cardUid}`,
        !sent,
        title
      );
      this.requestRefresh();
      return;
    }

    const command = sent
      ? 'Đã gửi lệnh mở cổng'
      : 'Chưa gửi được lệnh mở cổng, hãy kiểm tra barrier trước khi quẹt tiếp';

    this.appendRfidLog(cardUid, event.gate ?? action, `${title} · ${command}`);
    this.showMessage(`${command} · Thẻ ${cardUid}`, !sent, title);
    this.requestRefresh();
  }

  // ==========================
  // LOAD DATA
  // ==========================

  loadData(): void {

    if (this.destroyRef.destroyed) return;

    if (this.loading()) {

      this.refreshPending = true;

      return;

    }

    this.refreshPending = false;

    this.loading.set(true);

    this.loadError.set('');

    // Giữ dữ liệu cũ trong lúc đồng bộ.
    this.slotsReady.set(false);

    forkJoin({

      gateway: this.gateService
        .getGatewayStatus()
        .pipe(

          timeout(15000),

          catchError(err => {

            this.appendLoadError(
              this.getErrorMessage(
                err,
                'Không tải được trạng thái Gateway.'
              )
            );

            return of(null);

          })

        ),

      slots: this.slotService
        .getSlots()
        .pipe(

          timeout(15000),

          catchError(err => {

            this.appendLoadError(
              this.getErrorMessage(
                err,
                'Không tải được danh sách chỗ.'
              )
            );

            return of(null);

          })

        ),

      sessions: this.gateService
        .getSessions(20)
        .pipe(

          timeout(15000),

          catchError(err => {

            this.appendLoadError(
              this.getErrorMessage(
                err,
                'Không tải được phiên gửi xe.'
              )
            );

            return of(null);

          })

        )

    })
    .pipe(

      takeUntilDestroyed(this.destroyRef),

      finalize(() => {

        this.loading.set(false);

        this.flushPendingRefresh();

      })

    )
    .subscribe({

      next: result => {

        // Gateway lỗi thì hiển thị chưa xác định

        this.gateway.set(result.gateway);

        // Cập nhật slot

        if (result.slots !== null) {

          this.slots.set(result.slots);

          this.slotsReady.set(true);

        }

        // Cập nhật phiên gửi xe

        if (result.sessions !== null) {

          this.sessions.set(result.sessions);

        }

        this.validateSelections();

      },

      error: err => {

        this.appendLoadError(
          this.getErrorMessage(
            err,
            'Không thể đồng bộ dữ liệu.'
          )
        );

      }

    });

  }

  // ==========================
  // VALIDATE SELECTED DATA
  // ==========================

  private validateSelections(): void {

    const availableSlots = this.availableSlots();

    if (
      this.slotsReady() &&
      this.selectedSlotId !== null &&
      !availableSlots.some(
        slot => slot.id === this.selectedSlotId
      )
    ) {

      this.selectedSlotId = null;

      this.showMessage(
        'Chỗ đã chọn không còn khả dụng. ' +
        'Vui lòng kiểm tra lại vị trí đỗ xe.',
        true
      );

    }

  }

  // ==========================
  // THU TIỀN XE RA
  // ==========================

  confirmExitPayment(exit: ExitDue): void {

    if (this.confirmingId() !== null) return;

    this.confirmingId.set(exit.id);
    this.exitError.set(null);

    this.gateService
      .confirmPayment({ session_id: exit.id })
      .pipe(
        timeout(15000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.confirmingId.set(null))
      )
      .subscribe({
        next: response => {
          this.settleExit(exit.id);
          const title = `Đã thu ${this.formatCurrency(response.total_fee)} · ${this.getSlotCode(exit.slot_id)}`;
          if (response.command_sent) {
            this.showMessage(`Đã mở cổng ra · Thẻ ${exit.card_uid}`, false, title);
          } else {
            this.showMessage(
              response.duplicate
                ? 'Lượt này đã được thu trước đó. Nếu cổng chưa mở, dùng "Mở cổng khẩn cấp".'
                : 'Chưa gửi được lệnh mở cổng. Dùng "Mở cổng khẩn cấp" để cho xe qua.',
              true,
              title
            );
          }
          this.requestRefresh();
        },
        error: err => {
          this.exitError.set({
            id: exit.id,
            text: this.getErrorMessage(err, 'Chưa xác nhận được thu tiền. Hãy thử lại.')
          });
          this.requestRefresh();
        }
      });

  }

  // Enter = "Đã thu · Mở cổng" khi chỉ có một xe đang chờ, tránh mở nhầm xe
  @HostListener('document:keydown.enter', ['$event'])
  onEnterKey(event: Event): void {
    const target = event.target;
    if (target instanceof Element && target.closest('input, textarea, select, button, a, dialog')) return;
    const exits = this.pendingExits();
    if (exits.length !== 1 || this.confirmingId() !== null) return;
    event.preventDefault();
    this.confirmExitPayment(exits[0]);
  }

  private settleExit(sessionId: number): void {
    this.settledExits.update(ids => new Set(ids).add(sessionId));
    this.liveExits.update(list => list.filter(e => e.id !== sessionId));
    if (this.exitError()?.id === sessionId) this.exitError.set(null);
  }

  // ==========================
  // OVERRIDE BARRIER (FA3)
  // ==========================

  openOverride(dialog: HTMLDialogElement): void {
    this.overrideGate = 'IN';
    this.overrideReason = '';
    this.overrideError.set('');
    dialog.showModal();
  }

  overrideBarrier(dialog: HTMLDialogElement): void {

    const reason = this.overrideReason.trim();

    if (reason.length < 3 || this.overriding()) return;

    this.overriding.set(true);
    this.overrideError.set('');

    this.gateService
      .overrideBarrier({ gate: this.overrideGate, action: 'OPEN', reason })
      .pipe(
        timeout(15000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.overriding.set(false))
      )
      .subscribe({
        next: response => {
          if (response.command_sent) {
            dialog.close();
            this.showMessage(
              `Đã gửi lệnh. Lý do: ${reason}`,
              false,
              response.gate === 'IN' ? 'Mở cổng vào' : 'Mở cổng ra'
            );
          } else {
            this.overrideError.set('Chưa gửi được lệnh xuống thiết bị. Kiểm tra kết nối rồi thử lại.');
          }
          this.requestRefresh();
        },
        error: err => {
          this.overrideError.set(this.getErrorMessage(err, 'Không thể gửi lệnh mở cổng.'));
        }
      });

  }

  // ==========================
  // DISPLAY HELPERS
  // ==========================

  getSlotCode(
    slotId?: number | null
  ): string {

    if (slotId == null) return '—';

    return this.slots().find(

      slot => slot.id === slotId

    )?.code || 'Chỗ #' + slotId;

  }

  getStatusLabel(
    status: SessionStatus
  ): string {

    const labels: Record<SessionStatus, string> = {

      AUTHORIZED: 'Chờ xe vào',

      PARKING: 'Đang gửi xe',

      PAYMENT_PENDING: 'Chờ thu phí',

      PAID: 'Đã thanh toán',

      EXITED: 'Đã ra bãi',

      CANCELLED: 'Đã hủy'

    };

    return labels[status] || status;

  }

  readonly formatClock = formatVnClock;

  formatCurrency(value: number): string {
    return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(value);
  }

  formatDuration(from?: string | null, to?: string | null): string {
    const start = parseApiDate(from);
    const end = parseApiDate(to) ?? new Date();
    if (!start) return '—';
    const minutes = Math.max(0, Math.floor((end.getTime() - start.getTime()) / 60000));
    const hours = Math.floor(minutes / 60);
    return hours ? `${hours} giờ ${minutes % 60} phút` : `${minutes} phút`;
  }

  formatDate(
    value?: string | null
  ): string {
    return formatVnDate(value);
  }

  // ==========================
  // MESSAGE HELPERS
  // ==========================

  private showMessage(
    message: string,
    error = false,
    title = 'Cần kiểm tra'
  ): void {

    clearTimeout(this.messageTimer);
    this.message.set(message);
    this.messageTitle.set(title);
    this.isError.set(error);

    // Xong một khách thì tự về màn hình chờ; lỗi giữ lại để xử lý.
    // Xe ra chờ thu tiền vẫn nằm ở khung riêng bên dưới.
    if (!error) {
      this.messageTimer = setTimeout(() => this.clearMessage(), 10000);
    }

  }

  clearMessage(): void {
    clearTimeout(this.messageTimer);
    this.message.set('');
  }

  private appendLoadError(
    message: string
  ): void {

    this.loadError.update(current =>

      current

        ? current + '\n' + message

        : message

    );

  }

  // ==========================
  // ERROR HANDLING
  // ==========================

  private getErrorMessage(
    err: unknown,
    fallback: string
  ): string {
    const httpErr = err as {
      status?: number;
      name?: string;
      error?: { detail?: unknown };
    };

    if (httpErr?.status === 0) {

      return 'Không kết nối được máy chủ.';

    }

    if (httpErr?.status === 401) {

      return 'Phiên đăng nhập không hợp lệ.';

    }

    if (httpErr?.status === 403) {

      return 'Không có quyền thực hiện thao tác.';

    }

    if (httpErr?.name === 'TimeoutError') {

      return 'Máy chủ phản hồi quá lâu.';

    }

    const detail = httpErr?.error?.detail;

    if (typeof detail === 'string') {

      return detail;

    }

    if (Array.isArray(detail)) {

      return detail
        .map((item: { msg?: string }) => item.msg || 'Dữ liệu không hợp lệ')
        .join('; ');

    }

    return fallback;

  }

}
