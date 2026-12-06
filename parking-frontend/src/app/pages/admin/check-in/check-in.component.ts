
import {
  Component,
  OnInit,
  DestroyRef,
  inject,
  signal,
  computed
} from '@angular/core';

import { FormsModule } from '@angular/forms';

import {
  finalize,
  forkJoin,
  catchError,
  of,
  Subject,
  auditTime,
  filter,
  timeout
} from 'rxjs';

import {
  takeUntilDestroyed
} from '@angular/core/rxjs-interop';

import { AuthService } from '../../../services/auth.service';
import { BookingService } from '../../../services/booking.service';
import { GateService } from '../../../services/gate.service';
import { SlotService } from '../../../services/slot.service';
import { WebsocketService } from '../../../services/websocket.service';

import {
  ParkingSlot,
  SessionStatus
} from '../../../models/parking.models';

import {
  GatewayStatus,
  RfidCard,
  ParkingSession
} from '../../../models/gate.models';


@Component({
  selector: 'app-admin-check-in',
  standalone: true,
  imports: [FormsModule],
  
  template: `
    <div class="checkin-page">

      <header class="page-header">
        <h1>Check-in – Trạm bảo vệ</h1>

        <div class="guard-info">
          Nhân viên: {{ staffName }}
        </div>

        <button
          class="lookup-button refresh-button"
          [disabled]="loading() || saving()"
          (click)="loadData()"
        >
          <i class="pi pi-refresh"></i>
          Làm mới
        </button>
      </header>


      <div class="realtime-information">

        <div class="realtime-status">

          <span
            class="realtime-dot"
            [class.online]="
              websocketService.status() === 'CONNECTED'
            "
            [class.offline]="
              websocketService.status() === 'DISCONNECTED' ||
              websocketService.status() === 'UNAUTHORIZED'
            "
          ></span>

          <strong>{{ realtimeLabel }}</strong>

        </div>

        @if (lastUpdated()) {

          <span>
            Đồng bộ HTTP:
            {{ formatDate(lastUpdated()) }}
          </span>

        }

        @if (lastRealtimeUpdate()) {

          <span>
            Sự kiện gần nhất:
            {{ formatDate(lastRealtimeUpdate()) }}
          </span>

        }

      </div>

      @if (websocketService.status() !== 'CONNECTED') {

        <div class="realtime-warning">

          <i class="pi pi-info-circle"></i>

          Realtime chưa kết nối.
          Dữ liệu có thể chưa được cập nhật.
          Hãy nhấn Làm mới trước khi cấp thẻ.

        </div>

}


      <!-- Trạng thái IoT -->
      <div class="gateway-grid">

        <section class="panel">
          <h2>MQTT Broker</h2>

          <p class="connection-status"
            [class.online]="gateway()?.mqtt_connected"
          >
            {{
              !gateway()
                ? 'Chưa xác định'
                : gateway()?.mqtt_connected
                  ? 'Đã kết nối'
                  : 'Mất kết nối'
            }}
          </p>
        </section>

        <section class="panel">
          <h2>ESP32 Gateway</h2>

          <p class="connection-status"
            [class.online]="gateway()?.gateway_online"
          >
            {{
              !gateway()
                ? 'Chưa xác định'
                : gateway()?.gateway_online
                  ? 'Online'
                  : 'Offline'
            }}
          </p>
        </section>

      </div>

      @if (loading()) {
        <p>Đang tải dữ liệu...</p>
      }

      
      @if (loadError()) {

        <div class="realtime-error">

          <strong>Đồng bộ dữ liệu chưa hoàn tất</strong>

          <p>{{ loadError() }}</p>

          <span>
            Một số dữ liệu có thể là kết quả
            từ lần đồng bộ trước.
          </span>

        </div>

      }

      @if (!cardsReady() && !loading()) {

        <div class="realtime-warning">

          Chưa xác nhận được danh sách RFID.
          Hãy làm mới dữ liệu trước khi cấp thẻ.

        </div>

      }

      @if (!slotsReady() && !loading()) {

        <div class="realtime-warning">

          Chưa xác nhận được danh sách slot.
          Tạm thời không thể cấp thẻ vãng lai.

        </div>

      }


      @if (message()) {
        <p
          class="message feedback-message"
          [class.error]="isError()"
          role="status"
        >
          {{ message() }}
        </p>
      }

      <div class="checkin-layout">

        <!-- Khách đặt chỗ trước -->
        <section class="panel scanner-panel">

          <h2>Khách hàng đã đặt chỗ</h2>

          <div class="camera-placeholder">
            <i class="pi pi-qrcode"></i>
            <span>Nhập QR Token hoặc dùng máy quét</span>
          </div>

          <div class="manual-section">

            <label for="qr-token">
              QR Token
            </label>

            <input
              id="qr-token"
              class="control-input"
              type="text"
              [(ngModel)]="qrToken"
              [disabled]="saving()"
              placeholder="Nhập nội dung mã QR..."
              autocomplete="off"
            />

          </div>

          <div class="manual-section">

            <label for="booking-card">
              Thẻ RFID
            </label>

            <select
              id="booking-card"
              class="control-input"
              [(ngModel)]="selectedBookingCard"
              [disabled]="saving()"
            >
              <option value="">Chọn thẻ RFID</option>

              @for (card of availableCards(); track card.id) {
                <option [value]="card.card_uid">
                  {{ card.card_uid }}
                </option>
              }

            </select>

          </div>

          <div class="booking-actions">
            
            <button
              class="confirm-button"
              [disabled]="
                !canIssueCard() ||
                !qrToken.trim() ||
                !selectedBookingCard
              "
              (click)="verifyBooking()"
            >
              <i
                class="pi"
                [class.pi-spin]="saving()"
                [class.pi-spinner]="saving()"
                [class.pi-check]="!saving()"
              ></i>

              {{
                saving()
                  ? 'Đang xử lý...'
                  : 'Xác thực QR & cấp thẻ'
              }}
            </button>


          </div>

          <p class="helper-text">
            Sau khi cấp thẻ, khách cần quẹt RFID
            tại cổng IN để vào bãi.
          </p>

        </section>

        <!-- Khách vãng lai -->
        <section class="panel booking-panel">

          <h2>Khách vãng lai</h2>

          <div class="camera-placeholder">
            <i class="pi pi-car"></i>
            <span>Khách không đặt chỗ trước</span>
          </div>

          <div class="manual-section">

            <label for="walkin-slot">
              Vị trí đỗ xe
            </label>

            <select
              id="walkin-slot"
              class="control-input"
              [(ngModel)]="selectedSlotId"
              [disabled]="saving()"
            >
              <option [ngValue]="null">
                Tự động chọn slot
              </option>

              @for (slot of availableSlots(); track slot.id) {
                <option [ngValue]="slot.id">
                  {{ slot.code }}
                </option>
              }

            </select>

          </div>

          <div class="manual-section">

            <label for="walkin-card">
              Thẻ RFID
            </label>

            <select
              id="walkin-card"
              class="control-input"
              [(ngModel)]="selectedWalkInCard"
              [disabled]="saving()"
            >
              <option value="">Chọn thẻ RFID</option>

              @for (card of availableCards(); track card.id) {
                <option [value]="card.card_uid">
                  {{ card.card_uid }}
                </option>
              }

            </select>

          </div>

          <div class="booking-actions">
            
            <button
              class="confirm-button"
              [disabled]="
                !canCreateWalkIn() ||
                !selectedWalkInCard
              "
              (click)="createWalkIn()"
            >
              <i class="pi pi-credit-card"></i>

              {{
                saving()
                  ? 'Đang xử lý...'
                  : 'Cấp thẻ vãng lai'
              }}
            </button>

          </div>

          <p class="helper-text">
            Backend sẽ kiểm tra và giữ slot
            trước khi khách quẹt thẻ IN.
          </p>

        </section>

      </div>

      <!-- Đăng ký thẻ -->
      <section class="panel history-section">

        <h2>Đăng ký thẻ RFID mới</h2>

        <div class="manual-input">

          <input
            type="text"
            [(ngModel)]="newCardUid"
            [disabled]="saving()"
            maxlength="50"
            placeholder="Nhập UID của thẻ RFID..."
          />

          <button
            class="lookup-button"
            [disabled]="
              saving() ||
              loading() ||
              !newCardUid.trim()
            "
            (click)="registerCard()"
          >
            Đăng ký thẻ
          </button>

        </div>

        <p class="helper-text">
          Số thẻ sẵn sàng: {{ availableCards().length }}
          / {{ cards().length }}
        </p>

      </section>

      <!-- Phiên gửi xe thực tế -->
      <section class="history-section">

        <h2>Phiên gửi xe gần đây</h2>

        <div class="table-wrapper">

          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>RFID</th>
                <th>Đặt chỗ</th>
                <th>Slot</th>
                <th>Trạng thái</th>
                <th>Thời gian vào</th>
              </tr>
            </thead>

            <tbody>

              @for (session of sessions(); track session.id) {

                <tr>
                  <td>#{{ session.id }}</td>

                  <td>{{ session.card_uid }}</td>

                  <td>
                    {{
                      session.booking_id
                        ? '#' + session.booking_id
                        : 'Vãng lai'
                    }}
                  </td>

                  <td>
                    {{ getSlotCode(session.slot_id) }}
                  </td>

                  <td>
                    <span
                      class="session-status"
                      [attr.data-status]="session.status"
                    >
                      {{ getStatusLabel(session.status) }}
                    </span>
                  </td>

                  <td>
                    {{ formatDate(session.time_in) }}
                  </td>
                </tr>

              } @empty {

                <tr>
                  <td colspan="6" class="empty-message">
                    Chưa có dữ liệu phiên gửi xe.
                  </td>
                </tr>

              }

            </tbody>
          </table>

        </div>

      </section>

    </div>
  `,
  styles: [`
    :host {
      display: block;
      min-height: 100vh;
    }

    .checkin-page {
      padding: 28px 24px 40px;
      color: #263445;
    }

    .page-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      margin-bottom: 22px;
    }

    h1 {
      margin: 0;
      font-size: 23px;
      font-weight: 700;
    }

    h2 {
      margin: 0;
      font-size: 14px;
      font-weight: 700;
    }

    .guard-info {
      color: #7b8490;
      font-size: 12px;
    }

    .checkin-layout {
      display: grid;
      grid-template-columns: minmax(260px, .85fr) minmax(380px, 1.4fr);
      gap: 18px;
      align-items: stretch;
    }

    .panel {
      background: #fff;
      border: 1px solid #e0e3e7;
      border-radius: 9px;
      padding: 18px;
    }

    .scanner-panel {
      display: flex;
      flex-direction: column;
    }

    .camera-placeholder {
      min-height: 225px;
      margin-top: 16px;
      border: 2px dashed #b9c1ca;
      border-radius: 8px;
      background: #f3f5f7;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      color: #7b8490;
      font-size: 13px;
    }

    .camera-placeholder i {
      font-size: 38px;
      color: #8b98a5;
    }

    .manual-section {
      margin-top: 17px;
    }

    .manual-section label {
      display: block;
      margin-bottom: 9px;
      font-size: 12px;
      color: #7b8490;
    }

    .manual-input {
      display: flex;
      gap: 8px;
    }

    .manual-input input {
      flex: 1;
      min-width: 0;
      height: 44px;
      padding: 0 12px;
      border: 1px solid #cbd1d8;
      border-radius: 7px;
      outline: none;
    }

    .manual-input input:focus {
      border-color: #647b91;
    }

    button {
      font: inherit;
      cursor: pointer;
    }

    .lookup-button {
      padding: 0 17px;
      border: none;
      border-radius: 7px;
      background: #354555;
      color: white;
      font-size: 12px;
      font-weight: 600;
    }

    .message {
      margin: 10px 0 0;
      color: #24734f;
      font-size: 12px;
    }

    .message.error {
      color: #b42318;
    }

    .booking-panel {
      display: flex;
      flex-direction: column;
    }

    .booking-heading {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
    }

    .status {
      padding: 7px 11px;
      border-radius: 20px;
      font-size: 11px;
      white-space: nowrap;
    }

    .status.valid {
      color: #24734f;
      background: #e4f5eb;
    }

    .status.waiting {
      color: #707984;
      background: #eef0f2;
    }

    .booking-details {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 22px 14px;
      margin-top: 23px;
    }

    .detail-item {
      display: flex;
      flex-direction: column;
      gap: 6px;
      min-width: 0;
    }

    .detail-item label {
      color: #84909b;
      font-size: 11px;
    }

    .detail-item strong {
      color: #344150;
      font-size: 12px;
      font-weight: 600;
      overflow-wrap: anywhere;
    }

    .no-booking {
      flex: 1;
      min-height: 190px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      color: #9aa2aa;
      font-size: 12px;
    }

    .no-booking i {
      font-size: 26px;
    }

    .booking-actions {
      display: flex;
      gap: 10px;
      margin-top: auto;
      padding-top: 24px;
    }

    .confirm-button,
    .reject-button {
      min-height: 44px;
      border-radius: 7px;
      font-size: 12px;
      font-weight: 600;
    }

    .confirm-button {
      flex: 1;
      border: none;
      background: #28734f;
      color: white;
    }

    .confirm-button i {
      margin-right: 6px;
    }

    .reject-button {
      min-width: 105px;
      border: 1px solid #b65b5b;
      background: white;
      color: #a54848;
    }

    button:disabled {
      opacity: .45;
      cursor: not-allowed;
    }

    .history-section {
      margin-top: 25px;
    }

    .history-section h2 {
      margin-bottom: 17px;
    }

    .table-wrapper {
      width: 100%;
      overflow-x: auto;
    }

    table {
      width: 100%;
      min-width: 650px;
      border-collapse: collapse;
      font-size: 12px;
      background: white;
    }

    th {
      padding: 13px 10px;
      border-bottom: 1px solid #dce1e5;
      text-align: left;
      color: #596572;
      font-weight: 600;
      white-space: nowrap;
    }

    td {
      padding: 14px 10px;
      border-bottom: 1px solid #edf0f2;
      white-space: nowrap;
    }

    .result {
      font-size: 11px;
    }

    .result.success {
      color: #28734f;
    }

    .result.failed {
      color: #b34b4b;
    }

    .empty-message {
      padding: 25px;
      text-align: center;
      color: #89929b;
    }

    @media (max-width: 900px) {
      .checkin-layout {
        grid-template-columns: 1fr;
      }

      .booking-details {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }

    @media (max-width: 600px) {
      .checkin-page {
        padding: 20px 14px;
      }

      .page-header {
        align-items: flex-start;
        flex-direction: column;
      }

      h1 {
        font-size: 20px;
      }

      .booking-details {
        grid-template-columns: 1fr 1fr;
      }

      .booking-actions {
        flex-direction: column;
      }

      .reject-button {
        min-height: 42px;
      }
    }

    .gateway-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 18px;
      margin-bottom: 20px;
    }

    .connection-status {
      color: #64748b;
      font-size: 13px;
      font-weight: 600;
    }

    .connection-status.online {
      color: #15803d;
    }

    .control-input {
      width: 100%;
      box-sizing: border-box;
      min-height: 44px;
      padding: 10px 12px;
      border: 1px solid #cbd1d8;
      border-radius: 7px;
      background: white;
      color: #344150;
      font: inherit;
    }

    .control-input:focus {
      outline: none;
      border-color: #647b91;
    }

    .refresh-button {
      min-height: 36px;
    }

    .helper-text {
      font-size: 12px;
      color: #64748b;
      line-height: 1.6;
      margin-top: 14px;
    }

    .feedback-message {
      padding: 14px;
      margin-bottom: 18px;
      border-radius: 8px;
      background: #e4f5eb;
    }

    .feedback-message.error {
      background: #fef2f2;
    }

    .history-section .manual-input {
      margin-top: 16px;
    }

    .session-status {
      display: inline-block;
      padding: 6px 10px;
      border-radius: 20px;
      font-size: 11px;
      background: #f1f5f9;
      color: #475569;
    }

    .session-status[data-status="AUTHORIZED"],
    .session-status[data-status="PAYMENT_PENDING"] {
      background: #fef3c7;
      color: #92400e;
    }

    .session-status[data-status="PARKING"] {
      background: #dbeafe;
      color: #1d4ed8;
    }

    .session-status[data-status="PAID"],
    .session-status[data-status="EXITED"] {
      background: #dcfce7;
      color: #15803d;
    }

    .session-status[data-status="CANCELLED"] {
      background: #fee2e2;
      color: #b91c1c;
    }

    @media (max-width: 600px) {
      .gateway-grid {
        grid-template-columns: 1fr;
      }
    }

    .realtime-information {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px 20px;
      padding: 12px 15px;
      margin-bottom: 18px;
      border: 1px solid #e2e8f0;
      border-radius: 7px;
      background: #f8fafc;
      color: #64748b;
      font-size: 12px;
    }

    .realtime-status {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .realtime-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
      background: #94a3b8;
    }

    .realtime-dot.online {
      background: #25945c;
    }

    .realtime-dot.offline {
      background: #dc2626;
    }

    .realtime-warning {
      padding: 12px;
      margin-bottom: 18px;
      border: 1px solid #fde68a;
      border-radius: 7px;
      background: #fffbeb;
      color: #92400e;
      font-size: 12px;
      line-height: 1.6;
    }

    .realtime-error {
      padding: 14px;
      margin-bottom: 18px;
      border: 1px solid #fecaca;
      border-radius: 7px;
      background: #fef2f2;
      color: #b91c1c;
      font-size: 12px;
      line-height: 1.6;
      white-space: pre-line;
    }

    .realtime-error p {
      margin: 8px 0;
    }

    .realtime-error strong {
      display: block;
      margin-bottom: 6px;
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

  readonly cards = signal<RfidCard[]>([]);

  readonly slots = signal<ParkingSlot[]>([]);

  readonly sessions = signal<ParkingSession[]>([]);

  readonly gateway =
    signal<GatewayStatus | null>(null);

  readonly loading = signal(false);

  readonly saving = signal(false);

  readonly cardsReady = signal(false);

  readonly slotsReady = signal(false);

  readonly message = signal('');

  readonly loadError = signal('');

  readonly isError = signal(false);

  readonly lastUpdated =
    signal<string | null>(null);

  readonly lastRealtimeUpdate =
    signal<string | null>(null);

  // ==========================
  // FORM DATA
  // ==========================

  qrToken = '';

  selectedBookingCard = '';

  selectedWalkInCard = '';

  selectedSlotId: number | null = null;

  newCardUid = '';

  staffName = '';

  // ==========================
  // COMPUTED STATE
  // ==========================

  readonly availableCards = computed(() =>
    this.cards().filter(
      card => card.status === 'ACTIVE'
    )
  );

  readonly availableSlots = computed(() =>
    this.slots().filter(
      slot => slot.status === 'AVAILABLE'
    )
  );

  readonly canIssueCard = computed(() =>

    !this.loading() &&
    !this.saving() &&
    this.cardsReady()

  );

  readonly canCreateWalkIn = computed(() =>

    this.canIssueCard() &&
    this.slotsReady() &&
    this.availableSlots().length > 0

  );

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  constructor(
    private auth: AuthService,
    private bookingService: BookingService,
    private gateService: GateService,
    private slotService: SlotService,
    public websocketService: WebsocketService
  ) {}

  // ==========================
  // INITIALIZATION
  // ==========================

  ngOnInit(): void {

    this.staffName =
      this.auth.getCurrentUser()?.name
      || 'Nhân viên';

    this.setupRefreshPipeline();

    this.setupRealtimeListeners();

    this.loadData();

  }

  // ==========================
  // REALTIME STATUS
  // ==========================

  get realtimeLabel(): string {

    switch (this.websocketService.status()) {

      case 'CONNECTED':
        return 'Realtime đang hoạt động';

      case 'CONNECTING':
        return 'Đang kết nối Realtime';

      case 'RECONNECTING':
        return 'Đang kết nối lại';

      case 'UNAUTHORIZED':
        return 'Phiên kết nối không hợp lệ';

      default:
        return 'Realtime mất kết nối';

    }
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

    if (this.loading() || this.saving()) {

      this.refreshPending = true;

      return;

    }

    this.refreshSubject.next();

  }

  private flushPendingRefresh(): void {

    if (
      this.refreshPending &&
      !this.loading() &&
      !this.saving() &&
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

      'RFID_SCANNED',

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

        this.lastRealtimeUpdate.set(
          new Date().toISOString()
        );

        this.requestRefresh();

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

  // ==========================
  // LOAD DATA
  // ==========================

  loadData(): void {

    if (this.destroyRef.destroyed) return;

    if (this.loading() || this.saving()) {

      this.refreshPending = true;

      return;

    }

    this.refreshPending = false;

    this.loading.set(true);

    this.loadError.set('');

    // Giữ dữ liệu cũ trong lúc đồng bộ.
    // Không cho cấp thẻ dựa trên dữ liệu lỗi.

    this.cardsReady.set(false);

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

      cards: this.gateService
        .getCards()
        .pipe(

          timeout(15000),

          catchError(err => {

            this.appendLoadError(
              this.getErrorMessage(
                err,
                'Không tải được danh sách RFID.'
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
                'Không tải được danh sách slot.'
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

        // Cập nhật RFID

        if (result.cards !== null) {

          this.cards.set(result.cards);

          this.cardsReady.set(true);

        }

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

        if (!this.loadError()) {

          this.lastUpdated.set(
            new Date().toISOString()
          );

        }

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

    const availableCards = this.availableCards();

    const availableSlots = this.availableSlots();

    if (
      this.cardsReady() &&
      this.selectedBookingCard &&
      !availableCards.some(
        card =>
          card.card_uid === this.selectedBookingCard
      )
    ) {

      this.selectedBookingCard = '';

    }

    if (
      this.cardsReady() &&
      this.selectedWalkInCard &&
      !availableCards.some(
        card =>
          card.card_uid === this.selectedWalkInCard
      )
    ) {

      this.selectedWalkInCard = '';

    }

    if (
      this.slotsReady() &&
      this.selectedSlotId !== null &&
      !availableSlots.some(
        slot => slot.id === this.selectedSlotId
      )
    ) {

      this.selectedSlotId = null;

      this.showMessage(
        'Slot đã chọn không còn khả dụng. ' +
        'Vui lòng kiểm tra lại vị trí đỗ xe.',
        true
      );

    }

  }

  // ==========================
  // VERIFY BOOKING
  // ==========================

  verifyBooking(): void {

    if (!this.canIssueCard()) return;

    // QR Token phân biệt chữ hoa và chữ thường

    const token = this.qrToken.trim();

    const cardUid = this.selectedBookingCard;

    if (!token || !cardUid) {

      this.showMessage(
        'Vui lòng nhập QR và chọn thẻ RFID.',
        true
      );

      return;

    }

    const cardAvailable =
      this.availableCards().some(
        card => card.card_uid === cardUid
      );

    if (!cardAvailable) {

      this.showMessage(
        'Thẻ RFID không còn khả dụng.',
        true
      );

      this.selectedBookingCard = '';

      this.loadData();

      return;

    }

    this.saving.set(true);

    this.message.set('');

    this.bookingService.verifyBooking({

      qr_code_token: token,

      rfid_card_uid: cardUid

    })
    .pipe(

      takeUntilDestroyed(this.destroyRef),

      finalize(() => {

        this.finishSaving();

      })

    )
    .subscribe({

      next: response => {

        this.showMessage(

          response.message +
          ' Phiên gửi xe #' +
          response.session_id

        );

        this.qrToken = '';

        this.selectedBookingCard = '';

      },

      error: err => {

        this.showMessage(

          this.getErrorMessage(
            err,
            'Không thể xác thực QR.'
          ) +
          ' Hãy kiểm tra trạng thái trước khi thử lại.',

          true

        );

      }

    });

  }

  // ==========================
  // CREATE WALK-IN
  // ==========================

  createWalkIn(): void {

    if (!this.canCreateWalkIn()) return;

    const cardUid = this.selectedWalkInCard;

    const slotId = this.selectedSlotId;

    if (!cardUid) {

      this.showMessage(
        'Vui lòng chọn thẻ RFID.',
        true
      );

      return;

    }

    const cardAvailable =
      this.availableCards().some(
        card => card.card_uid === cardUid
      );

    if (!cardAvailable) {

      this.showMessage(
        'Thẻ RFID không còn khả dụng.',
        true
      );

      this.selectedWalkInCard = '';

      this.loadData();

      return;

    }

    if (
      slotId !== null &&
      !this.availableSlots().some(
        slot => slot.id === slotId
      )
    ) {

      this.showMessage(
        'Slot đã chọn không còn trống.',
        true
      );

      this.selectedSlotId = null;

      this.loadData();

      return;

    }

    this.saving.set(true);

    this.message.set('');

    this.gateService.createWalkIn({

      card_uid: cardUid,

      slot_id: slotId

    })
    .pipe(

      takeUntilDestroyed(this.destroyRef),

      finalize(() => {

        this.finishSaving();

      })

    )
    .subscribe({

      next: response => {

        const slotCode = this.getSlotCode(
          response.slot_id
        );

        this.showMessage(

          'Đã cấp thẻ ' +
          response.card_uid +

          ' cho ' +
          slotCode +

          '. Phiên #' +
          response.session_id +

          '. Khách cần quẹt RFID tại cổng IN.'

        );

        this.selectedWalkInCard = '';

        this.selectedSlotId = null;

      },

      error: err => {

        this.showMessage(

          this.getErrorMessage(
            err,
            'Không thể cấp thẻ vãng lai.'
          ) +
          ' Hãy kiểm tra trạng thái trước khi thử lại.',

          true

        );

      }

    });

  }

  // ==========================
  // REGISTER RFID
  // ==========================

  registerCard(): void {

    if (this.saving() || this.loading()) return;

    const uid = this.newCardUid
      .trim()
      .toUpperCase();

    if (!uid || uid.length > 50) {

      this.showMessage(
        'UID thẻ không hợp lệ.',
        true
      );

      return;

    }

    this.saving.set(true);

    this.message.set('');

    this.gateService.createCard({

      card_uid: uid

    })
    .pipe(

      takeUntilDestroyed(this.destroyRef),

      finalize(() => {

        this.finishSaving();

      })

    )
    .subscribe({

      next: response => {

        this.showMessage(

          'Đã đăng ký thẻ ' +
          response.card_uid

        );

        this.newCardUid = '';

      },

      error: err => {

        this.showMessage(

          this.getErrorMessage(
            err,
            'Không thể đăng ký thẻ.'
          ) +
          ' Hãy kiểm tra danh sách thẻ trước khi thử lại.',

          true

        );

      }

    });

  }

  // ==========================
  // FINISH SAVING
  // ==========================

  private finishSaving(): void {

    this.saving.set(false);

    if (this.destroyRef.destroyed) return;

    // Không sử dụng dữ liệu RFID/slot cũ
    // sau khi vừa thực hiện thao tác nghiệp vụ.

    this.cardsReady.set(false);

    this.slotsReady.set(false);

    this.refreshPending = false;

    this.loadData();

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

    )?.code || 'Slot #' + slotId;

  }

  getStatusLabel(
    status: SessionStatus
  ): string {

    const labels: Record<SessionStatus, string> = {

      AUTHORIZED: 'Chờ xe vào',

      PARKING: 'Đang gửi xe',

      PAYMENT_PENDING: 'Chờ thanh toán',

      PAID: 'Đã thanh toán',

      EXITED: 'Đã ra bãi',

      CANCELLED: 'Đã hủy'

    };

    return labels[status] || status;

  }

  formatDate(
    value?: string | null
  ): string {

    if (!value) return '—';

    const normalized =
      /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)
        ? value
        : value + 'Z';

    const date = new Date(normalized);

    if (Number.isNaN(date.getTime())) {

      return '—';

    }

    return date.toLocaleString('vi-VN', {

      timeZone: 'Asia/Ho_Chi_Minh'

    });

  }

  // ==========================
  // MESSAGE HELPERS
  // ==========================

  private showMessage(
    message: string,
    error = false
  ): void {

    this.message.set(message);

    this.isError.set(error);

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
    err: any,
    fallback: string
  ): string {

    if (err?.status === 0) {

      return 'Không thể kết nối Backend.';

    }

    if (err?.status === 401) {

      return 'Phiên đăng nhập không hợp lệ.';

    }

    if (err?.status === 403) {

      return 'Không có quyền thực hiện thao tác.';

    }

    if (err?.name === 'TimeoutError') {

      return 'Backend phản hồi quá thời gian chờ.';

    }

    const detail = err?.error?.detail;

    if (typeof detail === 'string') {

      return detail;

    }

    if (Array.isArray(detail)) {

      return detail.map(

        item => item.msg || 'Dữ liệu không hợp lệ'

      ).join('; ');

    }

    return fallback;

  }

}


