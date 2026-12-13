
import {
  Component,
  OnInit,
  DestroyRef,
  inject,
  signal,
  computed
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { ConfirmationService } from 'primeng/api';

import {
  finalize,
  Subject,
  auditTime,
  filter,
  timeout,
  interval
} from 'rxjs';

import {
  takeUntilDestroyed,
  toObservable
} from '@angular/core/rxjs-interop';

import { GateService } from '../../../services/gate.service';
import { AuthService } from '../../../services/auth.service';
import { WebsocketService } from '../../../services/websocket.service';

import { ParkingSession } from '../../../models/gate.models';

import { RevenueReportComponent } from './revenue-report/revenue-report';
import {
  formatVnDate,
  toVnDateKey
} from '../../../shared/date.util';

type PaymentTab =
  'pending' |
  'history' |
  'revenue';

@Component({
  selector: 'app-admin-payments',
  standalone: true,
  imports: [
    FormsModule,
    ConfirmDialogModule,
    RevenueReportComponent
  ],
  providers: [ConfirmationService],

  template: `
    <div class="payments-page">

      <h1>
        {{ isAdmin ? 'Thanh toán & Doanh thu' : 'Quản lý thanh toán' }}
      </h1>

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

        <p class="warning">

          Realtime chưa kết nối.
          Hãy kiểm tra và làm mới dữ liệu
          trước khi thu tiền.

        </p>

      }

      @if (!paymentsReady() && !loading() && !busy()) {

        <p class="warning">

          Dữ liệu thanh toán chưa được đồng bộ.
          Thao tác thanh toán đang tạm thời bị khóa.

        </p>

      }

      @if (uncertainSessionIds().length > 0) {

        <p class="warning">

          Có {{ uncertainSessionIds().length }}
          phiên cần đối soát kết quả thanh toán.
          Không thu tiền trùng.

        </p>

      }


      <!-- THỐNG KÊ -->
      <div class="summary-grid">

        <div class="summary-card">
          <span>Chờ thanh toán</span>
          <strong>{{ pendingCount() }}</strong>
        </div>

        <div class="summary-card">
          <span>Tổng tiền cần thu</span>
          <strong>{{ formatCurrency(pendingAmount()) }}</strong>
        </div>

        @if (isAdmin) {
          <div class="summary-card">
            <span>Đã thu trong danh sách</span>
            <strong>{{ formatCurrency(collectedAmount()) }}</strong>
          </div>
        }

      </div>

      <p class="helper-text">
        Thống kê dựa trên tối đa 200 phiên gần nhất.
      </p>

      <!-- TABS -->
      <div class="tabs">

        <button
          type="button"
          [class.active]="activeTab() === 'pending'"
          (click)="changeTab('pending')"
        >
          Chờ thanh toán ({{ pendingCount() }})
        </button>

        <button
          type="button"
          [class.active]="activeTab() === 'history'"
          (click)="changeTab('history')"
        >
          Lịch sử thanh toán
        </button>

        @if (isAdmin) {

          <button
            type="button"
            [class.active]="activeTab() === 'revenue'"
            (click)="changeTab('revenue')"
          >
            Báo cáo doanh thu
          </button>

        }

      </div>

      @if (activeTab() === 'revenue' && isAdmin) {

        <app-revenue-report></app-revenue-report>

      } @else {

      <!-- TOOLBAR -->
      <div class="toolbar">

        <input
          class="search-input"
          type="text"
          placeholder="Tìm mã phiên, RFID..."
          [(ngModel)]="searchText"
        />

        <button
          type="button"
          class="date-button"
          (click)="showDateFilter = !showDateFilter"
        >
          <i class="pi pi-calendar"></i>
          {{ dateFilterLabel }}
        </button>

        <button
          type="button"
          class="date-button"
          [disabled]="loading() || busy()"
          (click)="loadPayments()"
        >
          <i class="pi pi-refresh"></i>
          Làm mới
        </button>

        @if (showDateFilter) {

          <div class="date-popover">

            <label>
              Từ ngày
              <input type="date" [(ngModel)]="fromDate" />
            </label>

            <label>
              Đến ngày
              <input type="date" [(ngModel)]="toDate" />
            </label>

            <button type="button" (click)="clearDates()">
              Xóa bộ lọc
            </button>

          </div>

        }

      </div>

      @if (fromDate && toDate && fromDate > toDate) {
        <p class="message error">
          Khoảng thời gian không hợp lệ.
        </p>
      }

      @if (loading()) {
        <p>Đang tải dữ liệu thanh toán...</p>
      }

      @if (loadError()) {

        <div class="message error">

          <strong>Đồng bộ thanh toán thất bại</strong>

          <p>{{ loadError() }}</p>

          <span>

            Dữ liệu đang hiển thị có thể thuộc
            lần đồng bộ trước.

            Vui lòng làm mới trước khi tiếp tục.

          </span>

        </div>

      }

      @if (message()) {
        <p class="message" [class.error]="isError()" role="status">
          {{ message() }}
        </p>
      }

      <!-- DANH SÁCH -->
      <div class="table-wrapper">

        <table>

          <thead>
            <tr>
              <th>Mã phiên</th>
              <th>RFID</th>
              <th>Slot</th>
              <th>Số tiền</th>
              <th>Thời gian</th>
              <th>Trạng thái</th>
              <th>Thao tác</th>
            </tr>
          </thead>

          <tbody>

            @for (session of filteredPayments; track session.id) {

              <tr>

                <td>#{{ session.id }}</td>

                <td>{{ session.card_uid }}</td>

                <td>{{ session.slot_id ?? '—' }}</td>

                <td>
                  <strong>
                    {{ formatCurrency(session.total_fee) }}
                  </strong>
                </td>

                <td>
                  {{
                    formatDate(
                      activeTab() === 'pending'
                        ? session.exit_requested_at
                        : session.paid_at
                    )
                  }}
                </td>

                <td>

                  <span
                    class="status"
                    [class.success]="session.payment_status === 'PAID'"
                    [class.pending]="session.payment_status === 'UNPAID'"
                  >
                    {{
                      session.payment_status === 'PAID'
                        ? 'Đã thanh toán'
                        : 'Chờ thanh toán'
                    }}
                  </span>

                </td>

                <td>

                  @if (
                    session.status === 'PAYMENT_PENDING' &&
                    session.payment_status === 'UNPAID'
                  ) {

                    @if (isUncertain(session.id)) {

                      <div class="payment-actions">

                        <span class="status pending">
                          Cần đối soát
                        </span>

                        <button
                          type="button"
                          class="reconcile-button"
                          [disabled]="!canOperate()"
                          (click)="resolveUncertainPayment(session)"
                        >
                          Đã đối soát
                        </button>

                      </div>

                    } @else {

                      <button
                        type="button"
                        class="action-button"
                        [disabled]="!canOperate()"
                        (click)="openPaymentForm(session)"
                      >
                        Xác nhận thanh toán
                      </button>

                    }

                  } @else {

                    <span>—</span>

                  }

                </td>

              </tr>

            } @empty {

              <tr>
                <td colspan="7" class="empty-message">
                  {{
                    loading()
                      ? 'Đang tải...'
                      : loadError()
                        ? 'Không tải được dữ liệu.'
                        : 'Không tìm thấy giao dịch.'
                  }}
                </td>
              </tr>

            }

          </tbody>

        </table>

      </div>

      <div class="table-footer">
        {{ filteredPayments.length }} giao dịch
      </div>

    }

      <!-- MODAL THANH TOÁN -->
      @if (selectedSession(); as session) {

        <div class="modal-overlay">

          <div
            class="payment-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Xác nhận thanh toán"
          >

            <h2>Xác nhận thanh toán</h2>

            @if (formMessage()) {

              <p class="warning">
                {{ formMessage() }}
              </p>

            }

            @if (!paymentsReady() || loading()) {

              <p class="warning">

                Đang xác minh trạng thái thanh toán
                với Backend.

                Vui lòng chờ đồng bộ hoàn tất.

              </p>

            }

            @if (loadError()) {

              <p class="message error">

                Không thể xác minh dữ liệu thanh toán.
                Hãy đóng cửa sổ và làm mới danh sách.

              </p>

            }

            <div class="payment-detail">

              <span>Mã phiên</span>
              <strong>#{{ session.id }}</strong>

              <span>Thẻ RFID</span>
              <strong>{{ session.card_uid }}</strong>

              <span>Phương thức</span>
              <strong>Tiền mặt</strong>

            </div>

            <div class="payment-total">

              <span>Số tiền phải thu</span>

              <strong>
                {{ formatCurrency(session.total_fee) }}
              </strong>

            </div>

            <label class="form-field">

              Ghi chú

              <textarea
                [(ngModel)]="guardNote"
                maxlength="255"
                rows="3"
                [disabled]="busy()"
              ></textarea>

            </label>

            <label class="confirm-checkbox">

              <input
                type="checkbox"
                [(ngModel)]="cashReceived"
                [disabled]="busy()"
              />

              Tôi xác nhận đã nhận đủ tiền.

            </label>

            <p class="helper-text">
              @if (session.time_out) {
                Xe đã quẹt ra. Xác nhận thu tiền chỉ cập nhật thanh toán, cổng sẽ không mở lại.
              } @else {
                Phiên cũ chưa có giờ ra. Xác nhận thu tiền sẽ gửi lệnh mở cổng ra và thu hồi thẻ.
              }
            </p>

            <div class="modal-actions">

              <button
                type="button"
                class="cancel-button"
                [disabled]="!canOperate()"
                (click)="closePaymentForm()"
              >
                Hủy
              </button>

              <button
                type="button"
                class="action-button"
                [disabled]="
                  !canOperate() ||
                  !cashReceived ||
                  isUncertain(session.id)
                "
                (click)="confirmPayment()"
              >

                {{
                  busy()
                    ? 'Đang xử lý...'
                    : 'Xác nhận đã thu tiền'
                }}

              </button>

            </div>

          </div>

        </div>

      }

      <p-confirmdialog />

    </div>
  `,

  styles: [`
    :host {
      display: block;
      min-height: 100vh;
    }

    .payments-page {
      position: relative;
      padding: 28px 24px 40px;
      color: #263445;
    }

    h1 {
      margin: 0 0 20px;
      font-size: 23px;
      font-weight: 700;
    }

    h2 {
      margin: 22px 0 15px;
      font-size: 14px;
      font-weight: 700;
    }

    .tabs {
      display: flex;
      gap: 22px;
      border-bottom: 1px solid #dce1e5;
      margin-bottom: 18px;
    }

    .tabs button {
      position: relative;
      padding: 0 0 12px;
      border: none;
      background: transparent;
      color: #89929b;
      font-size: 12px;
      cursor: pointer;
    }

    .tabs button.active {
      color: #354555;
      font-weight: 700;
    }

    .tabs button.active::after {
      position: absolute;
      right: 0;
      bottom: -1px;
      left: 0;
      height: 2px;
      background: #354555;
      content: '';
    }

    .toolbar {
      position: relative;
      display: flex;
      gap: 10px;
      margin-bottom: 20px;
    }

    .search-input {
      flex: 1;
      min-width: 120px;
      height: 43px;
      padding: 0 12px;
      border: 1px solid #d8dde2;
      border-radius: 6px;
      outline: none;
      font-size: 12px;
    }

    .search-input:focus {
      border-color: #647b91;
    }

    .date-button {
      height: 43px;
      padding: 0 15px;
      border: none;
      border-radius: 6px;
      background: #354555;
      color: #fff;
      font-size: 12px;
      white-space: nowrap;
      cursor: pointer;
    }

    .date-button i {
      margin-right: 6px;
    }

    .date-popover {
      position: absolute;
      z-index: 20;
      top: 50px;
      right: 0;
      display: grid;
      gap: 12px;
      width: 230px;
      padding: 15px;
      border: 1px solid #e0e3e7;
      border-radius: 8px;
      background: white;
      box-shadow: 0 8px 25px rgba(0, 0, 0, .12);
    }

    .date-popover label {
      display: grid;
      gap: 6px;
      color: #596572;
      font-size: 12px;
    }

    .date-popover input {
      width: 100%;
      height: 36px;
      padding: 5px;
      border: 1px solid #d8dde2;
      border-radius: 5px;
    }

    .date-popover button {
      padding: 8px;
      border: 1px solid #d8dde2;
      border-radius: 5px;
      background: white;
      color: #354555;
      font-size: 12px;
      cursor: pointer;
    }

    .table-wrapper {
      width: 100%;
      overflow-x: auto;
    }

    table {
      width: 100%;
      min-width: 650px;
      border-collapse: collapse;
      background: white;
      font-size: 12px;
    }

    th {
      padding: 14px 10px;
      border-bottom: 1px solid #dce1e5;
      text-align: left;
      color: #344150;
      font-weight: 600;
      white-space: nowrap;
    }

    td {
      padding: 14px 10px;
      border-bottom: 1px solid #e9ecef;
      color: #424b55;
      white-space: nowrap;
    }

    .status {
      font-size: 12px;
    }

    .status.success {
      color: #28734f;
    }

    .status.failed {
      color: #b34b4b;
    }

    .empty-message {
      padding: 30px;
      text-align: center;
      color: #89929b;
    }

    .table-footer {
      margin-top: 15px;
      color: #89929b;
      font-size: 12px;
    }

    .revenue-content {
      padding-top: 2px;
    }

    .summary-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 15px;
    }

    .summary-card {
      display: flex;
      flex-direction: column;
      gap: 15px;
      padding: 20px;
      border: 1px solid #e5e9ed;
      border-radius: 8px;
      background: white;
    }

    .summary-card span {
      color: #89929b;
      font-size: 12px;
    }

    .summary-card strong {
      color: #263445;
      font-size: 23px;
    }

    @media (max-width: 760px) {
      .payments-page {
        padding: 20px 14px;
      }

      .toolbar {
        flex-direction: column;
      }

      .date-button {
        width: 100%;
      }

      .date-popover {
        top: 100%;
        left: 0;
        right: auto;
      }

      .summary-grid {
        grid-template-columns: 1fr;
      }
    }

    .summary-grid {
      margin-bottom: 16px;
    }

    .tabs {
      margin-top: 24px;
    }

    .helper-text {
      color: #64748b;
      font-size: 12px;
    }

    .status.pending {
      color: #b45309;
    }

    .action-button {
      padding: 10px 14px;
      border: none;
      border-radius: 6px;
      background: #354555;
      color: white;
      font-size: 12px;
      cursor: pointer;
    }

    button:disabled {
      opacity: .45;
      cursor: not-allowed;
    }

    .message {
      padding: 12px;
      border-radius: 6px;
      background: #dcfce7;
      color: #15803d;
      font-size: 13px;
    }

    .message.error {
      background: #fee2e2;
      color: #b91c1c;
    }

    .modal-overlay {
      position: fixed;
      inset: 0;
      z-index: 1000;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: rgba(15, 23, 42, .45);
    }

    .payment-modal {
      width: 100%;
      max-width: 440px;
      max-height: 90vh;
      overflow-y: auto;
      padding: 24px;
      border-radius: 12px;
      background: white;
    }

    .payment-modal h2 {
      margin: 0 0 24px;
      font-size: 20px;
    }

    .payment-detail {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
      font-size: 13px;
    }

    .payment-detail span {
      color: #64748b;
    }

    .payment-detail strong {
      text-align: right;
    }

    .payment-total {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 12px;
      margin: 20px 0;
      padding: 20px;
      border-radius: 8px;
      background: #f1f5f9;
    }

    .payment-total span {
      font-size: 13px;
      color: #64748b;
    }

    .payment-total strong {
      font-size: 32px;
      color: #15803d;
    }

    .form-field {
      display: grid;
      gap: 8px;
      font-size: 13px;
    }

    .form-field textarea {
      width: 100%;
      box-sizing: border-box;
      padding: 10px;
      border: 1px solid #d8dde2;
      border-radius: 6px;
      resize: vertical;
      font-family: inherit;
    }

    .confirm-checkbox {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 16px;
      font-size: 13px;
    }

    .modal-actions {
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      margin-top: 24px;
    }

    .cancel-button {
      padding: 10px 16px;
      border: 1px solid #d8dde2;
      border-radius: 6px;
      background: white;
      color: #354555;
      cursor: pointer;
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

    .warning {
      padding: 12px;
      margin: 12px 0;
      border: 1px solid #fde68a;
      border-radius: 6px;
      background: #fffbeb;
      color: #92400e;
      font-size: 12px;
      line-height: 1.6;
    }

    .message.error p {
      margin: 8px 0;
    }

    .message.error span {
      font-size: 12px;
      line-height: 1.6;
    }

    .payment-actions {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 8px;
    }

    .reconcile-button {
      padding: 8px 12px;
      border: 1px solid #d97706;
      border-radius: 6px;
      background: #fffbeb;
      color: #92400e;
      font-size: 12px;
      cursor: pointer;
    }

    @media (max-width: 600px) {

      .realtime-information {
        flex-direction: column;
        align-items: flex-start;
        gap: 8px;
      }

    }

  `]
})


export class PaymentsComponent implements OnInit {

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  private readonly destroyRef = inject(DestroyRef);

  private readonly gateService = inject(GateService);

  private readonly authService = inject(AuthService);

  readonly websocketService = inject(WebsocketService);

  private readonly confirmationService = inject(ConfirmationService);

  private readonly connectionStatus$ =
    toObservable(this.websocketService.status);

  // ==========================
  // REFRESH MANAGEMENT
  // ==========================

  private readonly refreshSubject = new Subject<void>();

  private refreshPending = false;

  // ==========================
  // STATE
  // ==========================

  readonly sessions = signal<ParkingSession[]>([]);

  readonly loading = signal(false);

  readonly busy = signal(false);

  readonly paymentsReady = signal(false);

  readonly message = signal('');

  readonly loadError = signal('');

  readonly isError = signal(false);

  readonly formMessage = signal('');

  readonly lastUpdated =
    signal<string | null>(null);

  readonly lastRealtimeUpdate =
    signal<string | null>(null);

  readonly activeTab = signal<PaymentTab>('pending');

  readonly selectedSession =
    signal<ParkingSession | null>(null);

  // Các phiên cần xác minh thủ công
  // sau khi kết quả thanh toán không rõ ràng.

  readonly uncertainSessionIds =
    signal<number[]>([]);

  // ==========================
  // FILTERS
  // ==========================

  searchText = '';

  fromDate = '';

  toDate = '';

  showDateFilter = false;

  // ==========================
  // PAYMENT FORM
  // ==========================

  guardNote = '';

  cashReceived = false;

  // ==========================
  // COMPUTED DATA
  // ==========================

  readonly pendingPayments = computed(() =>

    this.sessions().filter(

      session =>
        session.status === 'PAYMENT_PENDING' &&
        session.payment_status === 'UNPAID'

    )

  );

  readonly paymentHistory = computed(() =>

    this.sessions().filter(

      session => session.payment_status === 'PAID'

    )

  );

  readonly pendingCount = computed(() =>

    this.pendingPayments().length

  );

  readonly pendingAmount = computed(() =>

    this.pendingPayments().reduce(

      (total, session) =>
        total + session.total_fee,

      0

    )

  );

  readonly collectedAmount = computed(() =>

    this.paymentHistory().reduce(

      (total, session) =>
        total + session.total_fee,

      0

    )

  );

  readonly canOperate = computed(() =>

    this.paymentsReady() &&
    !this.loading() &&
    !this.busy() &&
    !this.loadError()

  );

  // ==========================
  // INITIALIZATION
  // ==========================

  ngOnInit(): void {

    this.setupRefreshPipeline();

    this.setupRealtimeListeners();

    this.setupFallbackRefresh();

    this.loadPayments();

  }

  get isAdmin(): boolean {

    return this.authService
      .getCurrentUser()?.role === 'admin';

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

        this.loadPayments();

      });

  }

  private requestRefresh(): void {

    if (this.destroyRef.destroyed) return;

    this.paymentsReady.set(false);

    if (this.loading() || this.busy()) {

      this.refreshPending = true;

      return;

    }

    this.refreshSubject.next();

  }

  private flushPendingRefresh(): void {

    if (

      this.refreshPending &&

      !this.loading() &&

      !this.busy() &&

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

      'PAYMENT_REQUIRED',

      'PAYMENT_CONFIRMED',

      'VEHICLE_EXITED',

      'GATE_EVENT',

      'BOOKING_VERIFIED',

      'ENTRY_EXPIRED'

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

    this.connectionStatus$
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(status => {

        if (status === 'CONNECTED') {

          this.requestRefresh();

        } else {

          this.paymentsReady.set(false);

        }

      });

  }

  // ==========================
  // FALLBACK REFRESH
  // ==========================

  private setupFallbackRefresh(): void {

    interval(30000)
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        if (

          this.websocketService.status() !== 'CONNECTED' &&

          this.websocketService.status() !== 'UNAUTHORIZED' &&

          !this.loading() &&

          !this.busy()

        ) {

          this.requestRefresh();

        }

      });

  }

  // ==========================
  // LOAD DATA
  // ==========================

  loadPayments(): void {

    if (this.destroyRef.destroyed) return;

    if (this.loading() || this.busy()) {

      this.refreshPending = true;

      return;

    }

    this.refreshPending = false;

    this.loading.set(true);

    this.paymentsReady.set(false);

    this.loadError.set('');

    this.gateService.getSessions(200)
      .pipe(

        timeout(15000),

        takeUntilDestroyed(this.destroyRef),

        finalize(() => {

          this.loading.set(false);

          this.flushPendingRefresh();

        })

      )
      .subscribe({

        next: data => {

          this.sessions.set(data);

          this.reconcileUncertainSessions(data);

          this.syncSelectedSession();

          this.lastUpdated.set(

            new Date().toISOString()

          );

          this.paymentsReady.set(

            !this.refreshPending

          );

        },

        error: err => {

          // Không xóa dữ liệu cũ.

          this.paymentsReady.set(false);

          this.loadError.set(

            this.getErrorMessage(

              err,

              'Không tải được dữ liệu thanh toán.'

            )

          );

        }

      });

  }

  // ==========================
  // SESSION VALIDATION
  // ==========================

  private findCurrentSession(
    sessionId: number
  ): ParkingSession | undefined {

    return this.sessions().find(

      session => session.id === sessionId

    );

  }

  private isPayable(
    session: ParkingSession
  ): boolean {

    return (

      session.status === 'PAYMENT_PENDING' &&

      session.payment_status === 'UNPAID' &&

      Number.isFinite(session.total_fee) &&

      session.total_fee >= 0

    );

  }

  isUncertain(sessionId: number): boolean {

    return this.uncertainSessionIds()
      .includes(sessionId);

  }

  private markUncertain(sessionId: number): void {

    this.uncertainSessionIds.update(ids =>

      ids.includes(sessionId)

        ? ids

        : [...ids, sessionId]

    );

  }

  private reconcileUncertainSessions(
    sessions: ParkingSession[]
  ): void {

    this.uncertainSessionIds.update(ids =>

      ids.filter(id => {

        const session = sessions.find(

          item => item.id === id

        );

        // Nếu Backend đã ghi nhận PAID
        // thì không cần giữ khóa xác minh.

        return session?.payment_status !== 'PAID';

      })

    );

  }

  // ==========================
  // SYNC PAYMENT MODAL
  // ==========================

  private syncSelectedSession(): void {

    const selected = this.selectedSession();

    if (!selected || this.busy()) return;

    const current =
      this.findCurrentSession(selected.id);

    if (!current) {

      this.resetPaymentForm();

      this.showMessage(

        'Phiên không còn trong danh sách hiện tại. ' +

        'Cần kiểm tra lại trước khi thu tiền.',

        true

      );

      return;

    }

    if (current.payment_status === 'PAID') {

      this.resetPaymentForm();

      this.showMessage(

        'Phiên #' + current.id +

        ' đã được Backend ghi nhận thanh toán. ' +

        'Không thu tiền lần nữa.'

      );

      return;

    }

    if (!this.isPayable(current)) {

      this.resetPaymentForm();

      this.showMessage(

        'Trạng thái phiên đã thay đổi. ' +

        'Không thể tiếp tục thanh toán.',

        true

      );

      return;

    }

    const paymentChanged =

      selected.total_fee !== current.total_fee ||

      selected.card_uid !== current.card_uid;

    this.selectedSession.set(current);

    if (paymentChanged) {

      this.cashReceived = false;

      this.formMessage.set(

        'Thông tin thanh toán đã thay đổi. ' +

        'Vui lòng kiểm tra lại số tiền và thẻ RFID.'

      );

    }

  }

  // ==========================
  // FILTERS
  // ==========================

  changeTab(tab: PaymentTab): void {

    if (this.busy()) return;

    if (tab === 'revenue' && !this.isAdmin) {

      return;

    }

    this.activeTab.set(tab);

    this.searchText = '';

    this.clearDates();

    this.message.set('');

    this.closePaymentForm();

    if (tab !== 'revenue') {

      this.loadPayments();

    }

  }

  get filteredPayments(): ParkingSession[] {

    const keyword =
      this.searchText.trim().toLowerCase();

    const source =

      this.activeTab() === 'pending'

        ? this.pendingPayments()

        : this.paymentHistory();

    if (

      this.fromDate &&

      this.toDate &&

      this.fromDate > this.toDate

    ) {

      return [];

    }

    return source.filter(session => {

      const matchesKeyword =

        !keyword ||

        session.card_uid
          .toLowerCase()
          .includes(keyword) ||

        String(session.id)
          .includes(keyword);

      const dateValue =

        this.activeTab() === 'pending'

          ? session.exit_requested_at

          : session.paid_at;

      return (

        matchesKeyword &&

        this.matchesDateFilter(dateValue)

      );

    });

  }

  private matchesDateFilter(
    value?: string | null
  ): boolean {

    if (!this.fromDate && !this.toDate) {

      return true;

    }

    const localDate = toVnDateKey(value);

    if (!localDate) return false;

    return (

      (!this.fromDate || localDate >= this.fromDate) &&

      (!this.toDate || localDate <= this.toDate)

    );

  }

  get dateFilterLabel(): string {

    if (this.fromDate && this.toDate) {

      return this.fromDate + ' – ' + this.toDate;

    }

    if (this.fromDate) {

      return 'Từ ' + this.fromDate;

    }

    if (this.toDate) {

      return 'Đến ' + this.toDate;

    }

    return 'Từ ngày – Đến ngày';

  }

  clearDates(): void {

    this.fromDate = '';

    this.toDate = '';

    this.showDateFilter = false;

  }

  // ==========================
  // PAYMENT FORM
  // ==========================

  openPaymentForm(session: ParkingSession): void {

    if (!this.canOperate()) return;

    if (this.isUncertain(session.id)) {

      this.showMessage(

        'Phiên cần được đối soát thủ công. ' +

        'Không tiếp tục thu tiền khi chưa xác minh.',

        true

      );

      return;

    }

    const current =
      this.findCurrentSession(session.id);

    if (!current || !this.isPayable(current)) {

      this.showMessage(

        'Phiên không còn đủ điều kiện thanh toán.',

        true

      );

      this.requestRefresh();

      return;

    }

    this.selectedSession.set(current);

    this.guardNote = 'Thanh toán tiền mặt tại quầy';

    this.cashReceived = false;

    this.formMessage.set('');

    this.message.set('');

  }

  closePaymentForm(): void {

    if (this.busy()) return;

    this.resetPaymentForm();

  }

  private resetPaymentForm(): void {

    this.selectedSession.set(null);

    this.guardNote = '';

    this.cashReceived = false;

    this.formMessage.set('');

  }

  // ==========================
  // MANUAL RECONCILIATION
  // ==========================

  resolveUncertainPayment(
    session: ParkingSession
  ): void {

    if (

      !this.canOperate() ||

      !this.isUncertain(session.id)

    ) {

      return;

    }

    const current =
      this.findCurrentSession(session.id);

    if (!current || !this.isPayable(current)) {

      this.requestRefresh();

      return;

    }

    this.confirmationService.confirm({
      header: 'Xác nhận đã đối soát giao dịch',
      message:
        'Bạn đã đối soát với nhân viên liên quan, tiền mặt thực nhận và trạng thái Backend của phiên #' +
        current.id +
        ' chưa? Chỉ mở khóa khi đã xác định rõ kết quả giao dịch trước đó. Không thu tiền trùng.',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Đã đối soát, mở khóa',
      rejectLabel: 'Hủy',
      accept: () => {
        this.uncertainSessionIds.update(ids =>
          ids.filter(id => id !== current.id)
        );

        this.showMessage(
          'Đã bỏ khóa xác minh trên giao diện. Chưa thực hiện thanh toán.'
        );
      }
    });

  }

  // ==========================
  // CONFIRM PAYMENT
  // ==========================

  confirmPayment(): void {

    const selected = this.selectedSession();

    if (

      !selected ||

      !this.canOperate() ||

      !this.cashReceived ||

      this.isUncertain(selected.id)

    ) {

      return;

    }

    const current =
      this.findCurrentSession(selected.id);

    if (!current || !this.isPayable(current)) {

      this.resetPaymentForm();

      this.showMessage(

        'Phiên không còn đủ điều kiện thanh toán.',

        true

      );

      this.requestRefresh();

      return;

    }

    if (

      selected.total_fee !== current.total_fee ||

      selected.card_uid !== current.card_uid

    ) {

      this.syncSelectedSession();

      return;

    }

    if (this.guardNote.trim().length > 255) {

      this.formMessage.set(

        'Ghi chú không được vượt quá 255 ký tự.'

      );

      return;

    }

    this.busy.set(true);

    this.paymentsReady.set(false);

    this.message.set('');

    this.formMessage.set('');

    this.gateService.confirmPayment({

      session_id: current.id,

      guard_note:

        this.guardNote.trim() ||

        'Thanh toán tiền mặt tại quầy'

    })
    .pipe(

      takeUntilDestroyed(this.destroyRef),

      finalize(() => {

        this.finishOperation();

      })

    )
    .subscribe({

      next: response => {

        this.resetPaymentForm();

        if (response.duplicate === true) {

          this.showMessage(

            'Phiên đã được ghi nhận thanh toán trước đó. ' +

            'Không thu tiền lần nữa.'

          );

          return;

        }

        if (response.success !== true) {

          this.markUncertain(current.id);

          this.showMessage(

            'Chưa xác định được kết quả thanh toán. ' +

            'Cần đối soát trước khi tiếp tục.',

            true

          );

          return;

        }

        if (current.time_out) {
          this.showMessage(`Đã ghi nhận thu tiền cho phiên #${current.id}.`);
          return;
        }

        const cardReleasedText =
          response.card_released === false
            ? ''
            : ', thẻ đã được thu hồi về kho';

        if (response.command_sent === true) {

          this.showMessage(
            `Đã thu tiền và gửi lệnh mở cổng OUT${cardReleasedText}.`
          );

        } else {

          this.showMessage(
            `Đã thu tiền và kết thúc phiên${cardReleasedText}. ` +
            'Chưa xác nhận được lệnh mở barrier OUT — ' +
            'không thu tiền lần nữa; hãy kiểm tra hoặc mở cổng thủ công.',
            true
          );

        }

      },

      error: err => {
        const httpErr = err as { status?: number; name?: string };
        const status = httpErr?.status;
        const isUncertainFailure =
          status === 0 ||
          httpErr?.name === 'TimeoutError' ||
          (typeof status === 'number' && status >= 500) ||
          status === undefined;

        this.resetPaymentForm();

        if (isUncertainFailure) {
          this.markUncertain(current.id);
          this.showMessage(
            this.getErrorMessage(
              err,
              'Không xác định được kết quả thanh toán.'
            ) +
            ' Cần đối soát giao dịch. Không thu tiền lần nữa khi chưa xác minh.',
            true
          );
        } else {
          this.showMessage(
            this.getErrorMessage(
              err,
              'Không thể xác nhận thanh toán cho phiên này.'
            ),
            true
          );
        }

      }

    });

  }

  // ==========================
  // FINISH OPERATION
  // ==========================

  private finishOperation(): void {

    this.busy.set(false);

    if (this.destroyRef.destroyed) return;

    this.paymentsReady.set(false);

    this.refreshPending = false;

    this.loadPayments();

  }

  // ==========================
  // DISPLAY HELPERS
  // ==========================

  formatDate(value?: string | null): string {
    return formatVnDate(value, true);
  }

  formatCurrency(value: number): string {

    return new Intl.NumberFormat('vi-VN', {

      style: 'currency',

      currency: 'VND'

    }).format(value);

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

      return 'Không thể kết nối Backend.';

    }

    if (httpErr?.status === 401) {

      return 'Phiên đăng nhập không hợp lệ.';

    }

    if (httpErr?.status === 403) {

      return 'Bạn không có quyền thanh toán.';

    }

    if (httpErr?.name === 'TimeoutError') {

      return 'Backend phản hồi quá thời gian chờ.';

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
