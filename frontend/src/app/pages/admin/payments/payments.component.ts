
import {
  Component,
  OnInit,
  DestroyRef,
  inject,
  signal,
  computed
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { ConfirmService } from '../../../shared/confirm.service';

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
import { SlotService } from '../../../services/slot.service';
import { WebsocketService } from '../../../services/websocket.service';

import { ParkingSession } from '../../../models/gate.models';

import {
  formatVnDate,
  toVnDateKey
} from '../../../shared/date.util';

type PaymentTab =
  'pending' |
  'history';

@Component({
  selector: 'app-admin-payments',
  standalone: true,
  imports: [
    FormsModule
  ],

  template: `
    <div class="payments-page">

      <div class="page-header">
        <h1>Thu phí</h1>
        <button type="button" class="cancel-button" [disabled]="loading() || busy()" (click)="loadPayments()">
          <i class="pi pi-refresh" [class.pi-spin]="loading()"></i> Làm mới
        </button>
      </div>

      

      @if (websocketService.status() !== 'CONNECTED' && websocketService.status() !== 'CONNECTING') {
        <p class="warning">Mất kết nối trực tiếp. Bấm Làm mới trước khi thu tiền.</p>
      }

      

      @if (uncertainSessionIds().length > 0) {

        <p class="warning">

          Có {{ uncertainSessionIds().length }} lượt chưa rõ đã thu tiền hay chưa. Đối soát trước, không thu trùng.

        </p>

      }

      <!-- THỐNG KÊ -->
      <div class="summary-grid">

        <div class="summary-card">
          <span>Lượt chờ thu</span>
          <strong>{{ pendingCount() }}</strong>
        </div>

        <div class="summary-card">
          <span>Số tiền cần thu</span>
          <strong>{{ formatCurrency(pendingAmount()) }}</strong>
        </div>

      </div>

      

      <!-- TABS -->
      <div class="tabs">

        <button
          type="button"
          [class.active]="activeTab() === 'pending'"
          (click)="changeTab('pending')"
        >
          Chờ thu ({{ pendingCount() }})
        </button>

        <button
          type="button"
          [class.active]="activeTab() === 'history'"
          (click)="changeTab('history')"
        >
          Đã thu
        </button>

      </div>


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

      

      @if (loadError()) {
        <p class="message error" role="alert">{{ loadError() }} Dữ liệu bên dưới có thể đã cũ.</p>
      }

      @if (message()) {
        <p class="message" [class.error]="isError()" role="status">
          {{ message() }}
        </p>
      }

      <!-- DANH SÁCH -->
      <div class="table-wrapper">

        <table class="stack-table">

          <thead>
            <tr>
              <th>Lượt / Thẻ</th>
              <th>Vị trí</th>
              <th>Số tiền</th>
              <th>{{ activeTab() === 'pending' ? 'Giờ ra' : 'Thu lúc' }}</th>
              <th>Thao tác</th>
            </tr>
          </thead>

          <tbody>

            @for (session of filteredPayments; track session.id) {

              <tr>

                <td data-label="Lượt / Thẻ"><strong>#{{ session.id }}</strong><small>{{ session.card_uid }}</small></td>

                <td data-label="Vị trí">{{ getSlotCode(session.slot_id) }}</td>

                <td data-label="Số tiền">
                  <strong>
                    {{ formatCurrency(session.total_fee) }}
                  </strong>
                </td>

                <td [attr.data-label]="activeTab() === 'pending' ? 'Giờ ra' : 'Thu lúc'">
                  {{
                    formatDate(
                      activeTab() === 'pending'
                        ? session.exit_requested_at
                        : session.paid_at
                    )
                  }}
                </td>

                <td data-label="Thao tác">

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
                      Thu phí
                      </button>

                    }

                  } @else {

                    <span class="status success">Đã thu</span>

                  }

                </td>

              </tr>

            } @empty {

              <tr>
                <td colspan="5" class="empty-message">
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

      <!-- MODAL THANH TOÁN -->
      @if (selectedSession(); as session) {

        <div class="modal-overlay">

          <div
            class="payment-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Thu phí"
          >

            <h2>Thu phí lượt #{{ session.id }}</h2>

            @if (formMessage()) {

              <p class="warning">
                {{ formMessage() }}
              </p>

            }

            @if (!paymentsReady() || loading()) {
              <p class="warning">Đang kiểm tra lại số tiền...</p>
            }

            @if (loadError()) {

              <p class="message error">

                Không kiểm tra được số tiền. Hãy đóng và bấm Làm mới.

              </p>

            }

            <div class="payment-detail">
              <span>Vị trí</span>
              <strong>{{ getSlotCode(session.slot_id) }}</strong>
              <span>Thẻ</span>
              <strong>{{ session.card_uid }}</strong>
            </div>

            <div class="payment-total">

              <span>Thu tiền mặt</span>

              <strong>
                {{ formatCurrency(session.total_fee) }}
              </strong>

            </div>

            <label class="form-field">
              Ghi chú (không bắt buộc)
              <input type="text" [(ngModel)]="guardNote" maxlength="255" autocomplete="off" [disabled]="busy()" />
            </label>

            

            @if (!session.time_out) {
              <p class="helper-text">Xe chưa ra. Thu tiền xong cổng ra sẽ mở và thẻ được thu hồi.</p>
            }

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
                  isUncertain(session.id)
                "
                (click)="confirmPayment()"
              >

                {{
                  busy() ? 'Đang xử lý...' : 'Đã thu ' + formatCurrency(session.total_fee)
                }}

              </button>

            </div>

          </div>

        </div>

      }

    </div>
  `,

  styles: [`
    :host {
      display: block;
      min-height: 100vh;
    }

    .payments-page {
      position: relative;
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
      color: #64748b;
      font-size: 14px;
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
      background: var(--brand);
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
      height: 44px;
      padding: 0 12px;
      border: 1px solid #d8dde2;
      border-radius: 6px;
      outline: none;
      font-size: 14px;
    }

    .search-input:focus {
      border-color: #647b91;
    }

    .date-button {
      height: 44px;
      padding: 0 15px;
      border: none;
      border-radius: 6px;
      background: var(--brand);
      color: #fff;
      font-size: 14px;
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
      font-size: 14px;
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
      font-size: 14px;
      cursor: pointer;
    }

    .table-wrapper {
      width: 100%;
      overflow-x: auto;
    }

    table {
      width: 100%;
      min-width: 560px;
      border-collapse: collapse;
      background: white;
      font-size: 14px;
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
      font-size: 14px;
    }

    .status.success {
      color: #28734f;
    }

    .empty-message {
      padding: 30px;
      text-align: center;
      color: #64748b;
    }

    .table-footer {
      margin-top: 15px;
      color: #64748b;
      font-size: 14px;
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
      color: #64748b;
      font-size: 14px;
    }

    .summary-card strong {
      color: #263445;
      font-size: 23px;
    }

    @media (max-width: 760px) {
      .search-input { flex: none; }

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
      font-size: 14px;
    }

    .status.pending {
      color: #b45309;
    }

    .action-button {
      padding: 10px 14px;
      border: none;
      border-radius: 6px;
      background: var(--brand);
      color: white;
      font-size: 14px;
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
      font-size: 14px;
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
      font-size: 14px;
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
      font-size: 14px;
      color: #64748b;
    }

    .payment-total strong {
      font-size: 32px;
      color: #15803d;
    }

    .form-field {
      display: grid;
      gap: 8px;
      font-size: 14px;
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

    .warning {
      padding: 12px;
      margin: 12px 0;
      border: 1px solid #fde68a;
      border-radius: 6px;
      background: #fffbeb;
      color: #92400e;
      font-size: 14px;
      line-height: 1.6;
    }

    .message.error p {
      margin: 8px 0;
    }

    .message.error span {
      font-size: 14px;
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
      font-size: 14px;
      cursor: pointer;
    }

    @media (max-width: 600px) {

    }

    .page-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 18px; }
    h1 { margin: 0; font-size: 24px; }
    .tabs button { padding: 12px 4px; font-size: 15px; }
    td small { display: block; margin-top: 3px; color: #64748b; }
    .form-field input { width: 100%; height: 44px; padding: 0 12px; border: 1px solid #d8dde2; border-radius: 10px; }
    .action-button, .cancel-button { min-height: 44px; padding: 0 18px; font-weight: 600; white-space: nowrap; }
    .date-button { border: 1px solid #d8dde2; background: #fff; color: #354555; }
    .payment-total strong { font-size: 40px; }
    .modal-actions .action-button { flex: 1; font-size: 16px; }
  `]
})

export class PaymentsComponent implements OnInit {

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  private readonly destroyRef = inject(DestroyRef);

  private readonly gateService = inject(GateService);

  private readonly slotService = inject(SlotService);

  // Mở sẵn phiếu thu khi được chuyển tới từ Check-in hoặc Lượt gửi xe
  private requestedSessionId = Number(
    inject(ActivatedRoute).snapshot.queryParamMap.get('session')
  );

  private readonly slotCodes = signal<Record<number, string>>({});

  readonly websocketService = inject(WebsocketService);

  private readonly confirmationService = inject(ConfirmService);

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

    this.slotService.getSlots()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: slots => this.slotCodes.set(
          Object.fromEntries(slots.map(slot => [slot.id, slot.code]))
        ),
        error: () => undefined
      });

    this.loadPayments();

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

          this.openRequestedSession();

        })

      )
      .subscribe({

        next: data => {

          this.sessions.set(data);

          this.reconcileUncertainSessions(data);

          this.syncSelectedSession();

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

        ' đã được máy chủ ghi nhận thanh toán. ' +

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

    this.activeTab.set(tab);

    this.searchText = '';

    this.clearDates();

    this.message.set('');

    this.closePaymentForm();

    this.loadPayments();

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

    return 'Lọc ngày';

  }

  clearDates(): void {

    this.fromDate = '';

    this.toDate = '';

    this.showDateFilter = false;

  }

  // ==========================
  // PAYMENT FORM
  // ==========================

  private openRequestedSession(): void {

    if (!this.requestedSessionId || !this.canOperate()) return;

    const session = this.findCurrentSession(this.requestedSessionId);
    this.requestedSessionId = 0;

    if (session && this.isPayable(session)) {
      this.openPaymentForm(session);
    }

  }

  getSlotCode(slotId?: number | null): string {
    if (slotId == null) return '—';
    return this.slotCodes()[slotId] ?? 'Chỗ #' + slotId;
  }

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

    this.guardNote = '';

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
        'Bạn đã đối soát với nhân viên liên quan, tiền mặt thực nhận và trạng thái máy chủ của phiên #' +
        current.id +
        ' chưa? Chỉ mở khóa khi đã xác định rõ kết quả giao dịch trước đó. Không thu tiền trùng.',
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
    return formatVnDate(value);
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

      return 'Không kết nối được máy chủ.';

    }

    if (httpErr?.status === 401) {

      return 'Phiên đăng nhập không hợp lệ.';

    }

    if (httpErr?.status === 403) {

      return 'Bạn không có quyền thanh toán.';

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
