
import {
  Component,
  OnInit,
  DestroyRef,
  inject,
  signal,
  computed
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { ConfirmationService } from 'primeng/api';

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
  takeUntilDestroyed,
  toObservable
} from '@angular/core/rxjs-interop';

import { GateService } from '../../../services/gate.service';
import { SlotService } from '../../../services/slot.service';
import { WebsocketService } from '../../../services/websocket.service';

import {
  ParkingSession,
  GateDirection
} from '../../../models/gate.models';

import {
  ParkingSlot,
  SessionStatus
} from '../../../models/parking.models';

import { environment } from '../../../../environments/environment';
import {
  formatVnDate,
  parseApiDate,
  toVnDateKey
} from '../../../shared/date.util';


@Component({
  selector: 'app-admin-parking-sessions',
  standalone: true,
  imports: [FormsModule, RouterLink, ConfirmDialogModule],
  providers: [ConfirmationService],

  template: `
    <div class="sessions-page">

      <h1>Quản lý lượt gửi xe</h1>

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

          <i class="pi pi-info-circle"></i>

          Realtime chưa kết nối.
          Hãy làm mới dữ liệu trước khi thực hiện thao tác.

        </p>

      }

      @if (!sessionsReady() && !loading() && !busy()) {

        <p class="warning">

          Dữ liệu phiên gửi xe chưa được đồng bộ.
          Các thao tác đang tạm thời bị khóa.

        </p>

      }

      <!-- STATISTICS -->
      <div class="stats-grid">

        <div class="stat-card">
          <span>Chờ xe vào</span>
          <strong>{{ authorizedCount() }}</strong>
        </div>

        <div class="stat-card">
          <span>Đang gửi xe</span>
          <strong>{{ parkingCount() }}</strong>
        </div>

        <div class="stat-card">
          <span>Chờ thanh toán</span>
          <strong>{{ pendingCount() }}</strong>
        </div>

        <div class="stat-card">
          <span>Chờ xe ra</span>
          <strong>{{ paidCount() }}</strong>
        </div>

      </div>

      <p class="helper-text">
        Dữ liệu thống kê dựa trên tối đa
        200 phiên gần nhất.
      </p>

      <!-- TOOLBAR -->
      <div class="toolbar">

        <input
          class="search-input"
          type="text"
          placeholder="Tìm mã phiên, RFID, slot..."
          [(ngModel)]="searchText"
          (ngModelChange)="resetPage()"
        />

        <select
          class="filter-select"
          [(ngModel)]="selectedStatus"
          (ngModelChange)="resetPage()"
        >

          <option value="">
            Tất cả trạng thái
          </option>

          @for (status of statuses; track status) {
            <option [value]="status">
              {{ getStatusLabel(status) }}
            </option>
          }

        </select>

        <button
          class="primary-button"
          type="button"
          (click)="showDateFilter = !showDateFilter"
        >
          <i class="pi pi-calendar"></i>
          Lọc ngày
        </button>

        <button
          class="primary-button"
          type="button"
          [disabled]="loading() || busy()"
          (click)="loadData()"
        >
          <i class="pi pi-refresh"></i>
          Làm mới
        </button>

      </div>

      <!-- DATE FILTER -->
      @if (showDateFilter) {

        <div class="date-filter">

          <label>
            Từ ngày

            <input
              type="date"
              [(ngModel)]="fromDate"
              (ngModelChange)="resetPage()"
            />
          </label>

          <label>
            Đến ngày

            <input
              type="date"
              [(ngModel)]="toDate"
              (ngModelChange)="resetPage()"
            />
          </label>

          <button
            class="secondary-button"
            type="button"
            (click)="clearDates()"
          >
            Xóa bộ lọc
          </button>

        </div>

      }

      @if (fromDate && toDate && fromDate > toDate) {
        <p class="message error">
          Từ ngày không được lớn hơn đến ngày.
        </p>
      }

      @if (simulationEnabled) {
        <p class="warning">
          Chế độ kiểm thử RFID đang bật.
          API có thể điều khiển barrier thật.
          Chỉ sử dụng trong môi trường thử nghiệm an toàn.
        </p>
      }

      <!-- MESSAGES -->
      @if (loading()) {
        <p class="helper-text">
          Đang tải dữ liệu...
        </p>
      }


      @if (loadError()) {

        <div class="message error">

          <strong>Đồng bộ dữ liệu thất bại</strong>

          <p>{{ loadError() }}</p>

          <span>

            Dữ liệu đang hiển thị có thể thuộc
            lần đồng bộ trước.

            Vui lòng làm mới trước khi tiếp tục.

          </span>

        </div>

      }

      @if (message()) {
        <p
          class="message"
          [class.error]="isError()"
          role="status"
        >
          {{ message() }}
        </p>
      }

      <h2>Danh sách lượt gửi xe</h2>

      <!-- TABLE -->
      <div class="table-wrapper">

        <table>

          <thead>
            <tr>
              <th>Mã phiên</th>
              <th>RFID</th>
              <th>Đặt chỗ</th>
              <th>Slot</th>
              <th>Giờ vào</th>
              <th>Thời gian gửi</th>
              <th>Phí gửi xe</th>
              <th>Trạng thái</th>
              <th>Thao tác</th>
            </tr>
          </thead>

          <tbody>

            @for (
              session of paginatedSessions;
              track session.id
            ) {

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
                  {{ formatDate(session.time_in) }}
                </td>

                <td>
                  {{ getDuration(session) }}
                </td>

                <td>
                  {{
                    session.status === 'PAYMENT_PENDING' ||
                    session.payment_status === 'PAID'
                      ? formatCurrency(session.total_fee)
                      : 'Chưa tính phí'
                  }}
                </td>

                <td>

                  <span
                    class="status"
                    [attr.data-status]="session.status"
                  >
                    {{ getStatusLabel(session.status) }}
                  </span>

                </td>

                <td>

                  <div class="actions">

                    @if (
                      simulationEnabled &&
                      session.status === 'AUTHORIZED'
                    ) {

                      <button
                        class="action-button"
                        type="button"
                        [disabled]="!canOperate()"
                        (click)="simulateSwipe(session, 'IN')"
                      >
                        RFID IN
                      </button>

                    } @else if (
                      simulationEnabled &&
                      session.status === 'PARKING'
                    ) {

                      <button
                        class="action-button"
                        type="button"
                        [disabled]="busy() || loading() || !!loadError()"
                        (click)="simulateSwipe(session, 'OUT')"
                      >
                        RFID OUT
                      </button>

                    } @else if (
                      session.status === 'PAYMENT_PENDING'
                    ) {

                      <a
                        class="payment-link"
                        routerLink="/admin/payments"
                      >
                        Thanh toán
                      </a>

                    } @else if (
                      session.status === 'PAID'
                    ) {

                      <button
                        class="action-button exit-button"
                        type="button"
                        [disabled]="busy() || loading() || !!loadError()"
                        (click)="confirmExit(session)"
                      >
                        Xác nhận xe ra
                      </button>

                    } @else {
                      <span>—</span>
                    }

                  </div>

                </td>

              </tr>

            } @empty {

              <tr>

                <td colspan="9" class="empty-message">

                  {{
                    loading()
                      ? 'Đang tải dữ liệu...'
                      : loadError()
                        ? 'Không tải được dữ liệu.'
                        : 'Không tìm thấy lượt gửi xe.'
                  }}

                </td>

              </tr>

            }

          </tbody>

        </table>

      </div>

      <!-- PAGINATION -->
      <div class="pagination">

        <span>
          {{ filteredSessions.length }} lượt gửi xe
        </span>

        <div class="page-controls">

          <button
            type="button"
            [disabled]="currentPage === 1"
            (click)="changePage(currentPage - 1)"
          >
            ‹
          </button>

          @for (page of pages; track page) {

            <button
              type="button"
              [class.current]="currentPage === page"
              (click)="changePage(page)"
            >
              {{ page }}
            </button>

          }

          <button
            type="button"
            [disabled]="currentPage === totalPages"
            (click)="changePage(currentPage + 1)"
          >
            ›
          </button>

        </div>

      </div>

      <p-confirmdialog />

    </div>
  `,

  styles: [`
    :host {
      display: block;
      min-height: 100vh;
    }

    .sessions-page {
      padding: 28px 24px 40px;
      color: #263445;
    }

    h1 {
      margin: 0 0 22px;
      font-size: 23px;
      font-weight: 700;
    }

    h2 {
      margin: 24px 0 15px;
      font-size: 14px;
      font-weight: 700;
    }

    .stats-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 15px;
      margin-bottom: 16px;
    }

    .stat-card {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 20px;
      border: 1px solid #e0e3e7;
      border-radius: 8px;
      background: white;
    }

    .stat-card span {
      color: #64748b;
      font-size: 12px;
    }

    .stat-card strong {
      font-size: 28px;
    }

    .toolbar {
      display: flex;
      align-items: center;
      gap: 10px;
      margin: 20px 0;
    }

    .search-input,
    .filter-select {
      min-height: 43px;
      padding: 0 12px;
      border: 1px solid #d8dde2;
      border-radius: 6px;
      background: white;
      color: #354555;
      font-size: 12px;
      box-sizing: border-box;
    }

    .search-input {
      flex: 1;
      min-width: 120px;
    }

    .primary-button,
    .action-button {
      border: none;
      border-radius: 6px;
      background: #354555;
      color: white;
      cursor: pointer;
      white-space: nowrap;
    }

    .primary-button {
      height: 43px;
      padding: 0 15px;
      font-size: 12px;
    }

    .action-button {
      padding: 8px 12px;
      font-size: 11px;
    }

    .exit-button {
      background: #28734f;
    }

    .date-filter {
      display: flex;
      align-items: flex-end;
      flex-wrap: wrap;
      gap: 15px;
      padding: 15px;
      border: 1px solid #e0e3e7;
      border-radius: 8px;
      background: white;
    }

    .date-filter label {
      display: grid;
      gap: 6px;
      font-size: 12px;
    }

    .date-filter input {
      height: 36px;
      padding: 0 10px;
      border: 1px solid #d8dde2;
      border-radius: 5px;
    }

    .secondary-button {
      padding: 10px 14px;
      border: 1px solid #d8dde2;
      border-radius: 6px;
      background: white;
      color: #354555;
      cursor: pointer;
    }

    .table-wrapper {
      width: 100%;
      overflow-x: auto;
    }

    table {
      width: 100%;
      min-width: 1000px;
      border-collapse: collapse;
      background: white;
      font-size: 12px;
    }

    th, td {
      padding: 14px 10px;
      border-bottom: 1px solid #e9ecef;
      text-align: left;
      white-space: nowrap;
    }

    th {
      color: #344150;
      font-weight: 600;
    }

    td {
      color: #424b55;
    }

    .status {
      display: inline-block;
      padding: 6px 10px;
      border-radius: 20px;
      background: #f1f5f9;
      color: #475569;
    }

    .status[data-status="AUTHORIZED"],
    .status[data-status="PAYMENT_PENDING"] {
      background: #fef3c7;
      color: #92400e;
    }

    .status[data-status="PARKING"] {
      background: #dbeafe;
      color: #1d4ed8;
    }

    .status[data-status="PAID"],
    .status[data-status="EXITED"] {
      background: #dcfce7;
      color: #15803d;
    }

    .status[data-status="CANCELLED"] {
      background: #fee2e2;
      color: #b91c1c;
    }

    .actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .payment-link {
      color: #2563eb;
      font-weight: 600;
      text-decoration: none;
    }

    .payment-link:hover {
      text-decoration: underline;
    }

    .empty-message {
      padding: 30px;
      text-align: center;
      color: #89929b;
    }

    .pagination {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 16px;
      color: #64748b;
      font-size: 12px;
    }

    .page-controls {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }

    .page-controls button {
      width: 29px;
      height: 29px;
      border: none;
      border-radius: 5px;
      background: transparent;
      color: #596572;
      cursor: pointer;
    }

    .page-controls button.current {
      background: #354555;
      color: white;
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

    .warning {
      padding: 12px;
      border-radius: 6px;
      background: #fffbeb;
      color: #92400e;
      font-size: 12px;
    }

    .helper-text {
      color: #64748b;
      font-size: 12px;
    }

    @media (max-width: 900px) {
      .stats-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }

    @media (max-width: 760px) {
      .sessions-page {
        padding: 20px 14px;
      }

      .toolbar {
        flex-direction: column;
        align-items: stretch;
      }

      .pagination {
        flex-wrap: wrap;
        gap: 12px;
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

    .message.error p {
      margin: 8px 0;
    }

    .message.error span {
      font-size: 12px;
      line-height: 1.6;
    }

    @media (max-width: 600px) {
      .realtime-information {
        align-items: flex-start;
        flex-direction: column;
        gap: 8px;
      }
    }
  `]
})

export class ParkingSessionsComponent implements OnInit {

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  private readonly destroyRef = inject(DestroyRef);

  private readonly gateService = inject(GateService);

  private readonly slotService = inject(SlotService);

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

  readonly slots = signal<ParkingSlot[]>([]);

  readonly loading = signal(false);

  readonly busy = signal(false);

  readonly sessionsReady = signal(false);

  readonly message = signal('');

  readonly loadError = signal('');

  readonly isError = signal(false);

  readonly lastUpdated =
    signal<string | null>(null);

  readonly lastRealtimeUpdate =
    signal<string | null>(null);

  readonly now = signal(Date.now());

  readonly simulationEnabled =
    environment.enableRfidSimulation;

  // ==========================
  // FILTERS
  // ==========================

  searchText = '';

  selectedStatus: SessionStatus | '' = '';

  fromDate = '';

  toDate = '';

  showDateFilter = false;

  currentPage = 1;

  pageSize = 10;

  readonly statuses: SessionStatus[] = [

    'AUTHORIZED',

    'PARKING',

    'PAYMENT_PENDING',

    'PAID',

    'EXITED',

    'CANCELLED'

  ];

  // ==========================
  // STATISTICS
  // ==========================

  readonly authorizedCount = computed(() =>
    this.sessions().filter(
      session => session.status === 'AUTHORIZED'
    ).length
  );

  readonly parkingCount = computed(() =>
    this.sessions().filter(
      session => session.status === 'PARKING'
    ).length
  );

  readonly pendingCount = computed(() =>
    this.sessions().filter(
      session => session.status === 'PAYMENT_PENDING'
    ).length
  );

  readonly paidCount = computed(() =>
    this.sessions().filter(
      session => session.status === 'PAID'
    ).length
  );

  readonly canOperate = computed(() =>

    !this.loading() &&
    !this.busy() &&
    this.sessionsReady() &&
    !this.loadError()

  );

  // ==========================
  // INITIALIZATION
  // ==========================

  ngOnInit(): void {

    this.setupRefreshPipeline();

    this.setupRealtimeListeners();

    this.setupFallbackRefresh();

    this.setupDurationTimer();

    this.loadData();

  }

  private setupFallbackRefresh(): void {
    interval(30000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        const wsStatus = this.websocketService.status();
        if (
          wsStatus !== 'CONNECTED' &&
          wsStatus !== 'UNAUTHORIZED' &&
          !this.loading() &&
          !this.busy()
        ) {
          this.requestRefresh();
        }
      });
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

    // Dữ liệu có thể đã thay đổi.

    this.sessionsReady.set(false);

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

      'SLOT_UPDATED',

      'BOOKING_VERIFIED',

      'BOOKING_EXPIRED',

      'BOOKING_CANCELLED',

      'ENTRY_EXPIRED',

      'RFID_SCANNED',

      'GATE_EVENT',

      'GATE_DENIED',

      'PAYMENT_REQUIRED',

      'PAYMENT_CONFIRMED',

      'VEHICLE_EXITED'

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

    // Theo dõi mọi lần thay đổi kết nối,
    // bao gồm kết nối lại thủ công.

    this.connectionStatus$
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(status => {

        if (status === 'CONNECTED') {

          this.requestRefresh();

        } else {

          // Không sử dụng snapshot cũ
          // sau khi trạng thái kết nối thay đổi.

          this.sessionsReady.set(false);

        }

      });

  }

  // ==========================
  // DURATION TIMER
  // ==========================

  private setupDurationTimer(): void {

    interval(60000)
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        this.now.set(Date.now());

      });

  }

  // ==========================
  // LOAD DATA
  // ==========================

  loadData(): void {

    if (this.destroyRef.destroyed) return;

    if (this.loading() || this.busy()) {

      this.refreshPending = true;

      return;

    }

    this.refreshPending = false;

    this.loading.set(true);

    this.sessionsReady.set(false);

    this.loadError.set('');

    forkJoin({

      sessions: this.gateService
        .getSessions(200)
        .pipe(

          timeout(15000)

        ),

      slots: this.slotService
        .getSlots()
        .pipe(

          timeout(15000),

          catchError(err => {

            this.loadError.set(

              this.getErrorMessage(
                err,
                'Không tải được danh sách slot.'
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

        this.sessions.set(result.sessions);

        if (result.slots !== null) {

          this.slots.set(result.slots);

        }

        this.now.set(Date.now());

        // Không reset về trang 1 mỗi lần
        // nhận sự kiện Realtime.

        this.currentPage = Math.min(

          this.currentPage,

          this.totalPages

        );

        if (!this.loadError()) {

          this.lastUpdated.set(
            new Date().toISOString()
          );

          this.sessionsReady.set(
            !this.refreshPending
          );

        }

      },

      error: err => {

        // Giữ dữ liệu cũ để nhân viên
        // vẫn có thể tham khảo.

        this.sessionsReady.set(false);

        this.loadError.set(

          this.getErrorMessage(
            err,
            'Không tải được danh sách lượt gửi xe.'
          )

        );

      }

    });

  }

  // ==========================
  // FILTER
  // ==========================

  get filteredSessions(): ParkingSession[] {

    const keyword =
      this.searchText.trim().toLowerCase();

    if (

      this.fromDate &&

      this.toDate &&

      this.fromDate > this.toDate

    ) {

      return [];

    }

    return this.sessions().filter(session => {

      const matchesSearch =

        !keyword ||

        session.card_uid
          .toLowerCase()
          .includes(keyword) ||

        String(session.id)
          .includes(keyword) ||

        String(session.booking_id ?? '')
          .includes(keyword) ||

        this.getSlotCode(session.slot_id)
          .toLowerCase()
          .includes(keyword);

      const matchesStatus =

        !this.selectedStatus ||

        session.status === this.selectedStatus;

      const matchesDate =
        this.matchesDateFilter(session.time_in);

      return (

        matchesSearch &&

        matchesStatus &&

        matchesDate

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

    if (
      this.fromDate &&
      localDate < this.fromDate
    ) {

      return false;

    }

    if (
      this.toDate &&
      localDate > this.toDate
    ) {

      return false;

    }

    return true;

  }

  clearDates(): void {

    this.fromDate = '';

    this.toDate = '';

    this.showDateFilter = false;

    this.resetPage();

  }

  // ==========================
  // PAGINATION
  // ==========================

  get totalPages(): number {

    return Math.max(

      1,

      Math.ceil(
        this.filteredSessions.length /
        this.pageSize
      )

    );

  }

  get pages(): number[] {

    return Array.from(

      { length: this.totalPages },

      (_, index) => index + 1

    );

  }

  get paginatedSessions(): ParkingSession[] {

    const start =
      (this.currentPage - 1) * this.pageSize;

    return this.filteredSessions.slice(

      start,

      start + this.pageSize

    );

  }

  changePage(page: number): void {

    if (page < 1 || page > this.totalPages) {

      return;

    }

    this.currentPage = page;

  }

  resetPage(): void {

    this.currentPage = 1;

  }

  // ==========================
  // VALIDATE CURRENT SESSION
  // ==========================

  private findCurrentSession(
    sessionId: number
  ): ParkingSession | undefined {

    return this.sessions().find(

      session => session.id === sessionId

    );

  }

  // ==========================
  // RFID SIMULATION
  // ==========================

  simulateSwipe(
    session: ParkingSession,
    gate: GateDirection
  ): void {

    if (

      !this.simulationEnabled ||

      !this.canOperate()

    ) {

      return;

    }

    const currentSession =
      this.findCurrentSession(session.id);

    if (!currentSession) {

      this.showMessage(
        'Không tìm thấy phiên gửi xe.',
        true
      );

      this.loadData();

      return;

    }

    if (

      gate === 'IN' &&

      currentSession.status !== 'AUTHORIZED'

    ) {

      return;

    }

    if (

      gate === 'OUT' &&

      currentSession.status !== 'PARKING'

    ) {

      return;

    }

    this.confirmationService.confirm({
      header: `Xác nhận giả lập RFID ${gate}`,
      message:
        `Giả lập RFID ${gate} cho thẻ ${currentSession.card_uid}? ` +
        'API có thể điều khiển barrier thật. Chỉ tiếp tục trong môi trường thử nghiệm an toàn.',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Tiếp tục',
      rejectLabel: 'Hủy',
      accept: () => {
        this.executeSimulateSwipe(currentSession, gate);
      }
    });

  }

  private executeSimulateSwipe(
    currentSession: ParkingSession,
    gate: GateDirection
  ): void {
    this.busy.set(true);

    this.sessionsReady.set(false);

    this.message.set('');

    this.gateService.swipeCard({

      gate: gate,

      card_uid: currentSession.card_uid

    })
    .pipe(

      takeUntilDestroyed(this.destroyRef),

      finalize(() => {

        this.finishOperation();

      })

    )
    .subscribe({

      next: response => {

        if (response.duplicate === true) {

          this.showMessage(

            'Sự kiện RFID đã được xử lý trước đó.'

          );

        } else if (gate === 'IN') {

          if (response.command_sent === true) {

            this.showMessage(

              'Backend đã gửi lệnh mở barrier IN. ' +

              'Cần kiểm tra thiết bị thực tế.'

            );

          } else {

            this.showMessage(

              'Cần kiểm tra trạng thái phiên ' +

              'và kết nối barrier IN.',

              true

            );

          }

        } else {

          this.showMessage(

            'Backend đã phản hồi yêu cầu RFID OUT. ' +

            'Kiểm tra phí và trạng thái phiên.'

          );

        }

      },

      error: err => {

        this.showMessage(

          this.getErrorMessage(
            err,
            'Không thể xử lý RFID.'
          ) +

          ' Hãy kiểm tra trạng thái thực tế ' +

          'trước khi thử lại.',

          true

        );

      }

    });

  }

  // ==========================
  // CONFIRM EXIT
  // ==========================

  confirmExit(session: ParkingSession): void {

    if (!this.canOperate()) return;

    const currentSession =
      this.findCurrentSession(session.id);

    if (

      !currentSession ||

      currentSession.status !== 'PAID' ||

      currentSession.payment_status !== 'PAID'

    ) {

      this.showMessage(

        'Phiên chưa đủ điều kiện xác nhận xe ra.',

        true

      );

      this.loadData();

      return;

    }

    this.confirmationService.confirm({
      header: 'Xác nhận xe đã ra khỏi bãi',
      message:
        `Xác nhận xe thuộc phiên #${currentSession.id} đã thực sự qua cổng ra và hoàn trả thẻ RFID?`,
      icon: 'pi pi-check-circle',
      acceptLabel: 'Xác nhận xe ra',
      rejectLabel: 'Hủy',
      accept: () => {
        this.executeConfirmExit(currentSession);
      }
    });

  }

  private executeConfirmExit(currentSession: ParkingSession): void {
    this.busy.set(true);

    this.sessionsReady.set(false);

    this.message.set('');

    this.gateService.confirmExit({

      session_id: currentSession.id

    })
    .pipe(

      takeUntilDestroyed(this.destroyRef),

      finalize(() => {

        this.finishOperation();

      })

    )
    .subscribe({

      next: response => {

        this.showMessage(

          response.duplicate

            ? 'Phiên đã được xác nhận trước đó.'

            : 'Đã xử lý xác nhận xe ra cho phiên #' +

              currentSession.id

        );

      },

      error: err => {

        this.showMessage(

          this.getErrorMessage(
            err,
            'Không thể xác nhận xe ra.'
          ) +

          ' Hãy kiểm tra trạng thái phiên ' +

          'trước khi thử lại.',

          true

        );

      }

    });

  }

  // ==========================
  // FINISH OPERATION
  // ==========================

  private finishOperation(): void {

    this.busy.set(false);

    if (this.destroyRef.destroyed) return;

    this.sessionsReady.set(false);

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

    )?.code ?? 'Slot #' + slotId;

  }

  getStatusLabel(status: SessionStatus): string {

    const labels: Record<SessionStatus, string> = {

      AUTHORIZED: 'Chờ xe vào',

      PARKING: 'Đang gửi xe',

      PAYMENT_PENDING: 'Chờ thanh toán',

      PAID: 'Đã thanh toán',

      EXITED: 'Đã ra bãi',

      CANCELLED: 'Đã hủy'

    };

    return labels[status] ?? status;

  }

  getDuration(session: ParkingSession): string {

    const start = parseApiDate(session.time_in);

    if (!start) return '—';

    const recordedEnd = parseApiDate(

      session.exit_requested_at ||

      session.time_out

    );

    // Phiên đã kết thúc nhưng thiếu
    // thời điểm kết thúc thì không tự suy đoán.

    if (

      !recordedEnd &&

      (

        session.status === 'EXITED' ||

        session.status === 'CANCELLED' ||

        session.status === 'PAID' ||

        session.status === 'PAYMENT_PENDING'

      )

    ) {

      return '—';

    }

    const end =
      recordedEnd ?? new Date(this.now());

    const minutes = Math.max(

      0,

      Math.floor(

        (end.getTime() - start.getTime()) /

        60000

      )

    );

    const hours = Math.floor(minutes / 60);

    const remainingMinutes = minutes % 60;

    return hours > 0

      ? hours + 'h ' + remainingMinutes + 'p'

      : remainingMinutes + 'p';

  }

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

      return 'Bạn không có quyền thực hiện thao tác.';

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
