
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
import { ConfirmService } from '../../../shared/confirm.service';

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

import { AuthService } from '../../../services/auth.service';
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
  imports: [FormsModule, RouterLink],

  template: `
    <div class="sessions-page">

      <div class="page-header">
        <h1>Lượt gửi xe</h1>
        <button class="secondary-button" type="button" [disabled]="loading() || busy()" (click)="loadData()">
          <i class="pi pi-refresh" [class.pi-spin]="loading()"></i> Làm mới
        </button>
      </div>

      

      @if (websocketService.status() !== 'CONNECTED' && websocketService.status() !== 'CONNECTING') {
        <p class="warning">Mất kết nối trực tiếp. Bấm Làm mới trước khi thao tác.</p>
      }

      

      <!-- STATISTICS -->
      <div class="stats-grid">
        <button
          type="button"
          class="stat-card"
          [class.active]="selectedStatus === 'AUTHORIZED'"
          [attr.aria-pressed]="selectedStatus === 'AUTHORIZED'"
          (click)="toggleStatus('AUTHORIZED')"
        >
          <span>Chờ xe vào</span>
          <strong>{{ authorizedCount() }}</strong>
        </button>

        <button
          type="button"
          class="stat-card"
          [class.active]="selectedStatus === 'PARKING'"
          [attr.aria-pressed]="selectedStatus === 'PARKING'"
          (click)="toggleStatus('PARKING')"
        >
          <span>Đang gửi xe</span>
          <strong>{{ parkingCount() }}</strong>
        </button>

        <button
          type="button"
          class="stat-card"
          [class.active]="selectedStatus === 'PAYMENT_PENDING'"
          [attr.aria-pressed]="selectedStatus === 'PAYMENT_PENDING'"
          (click)="toggleStatus('PAYMENT_PENDING')"
        >
          <span>Chờ thu phí</span>
          <strong>{{ pendingCount() }}</strong>
        </button>

        <button
          type="button"
          class="stat-card"
          [class.active]="selectedStatus === 'PAID'"
          [attr.aria-pressed]="selectedStatus === 'PAID'"
          (click)="toggleStatus('PAID')"
        >
          <span>Chờ xe ra</span>
          <strong>{{ paidCount() }}</strong>
        </button>

      </div>

      

      <!-- TOOLBAR -->
      <div class="toolbar">

        <input
          class="search-input"
          type="text"
          placeholder="Tìm mã phiên, RFID, chỗ..."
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
          class="secondary-button"
          type="button"
          (click)="showDateFilter = !showDateFilter"
        >
          <i class="pi pi-calendar"></i>
          Lọc ngày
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

      @if (simulationEnabled && !isAdmin) {
        <p class="warning">Đang bật giả lập RFID. Lệnh có thể mở barrier thật.</p>
      }

      <!-- MESSAGES -->
      

      @if (loadError()) {
        <p class="message error" role="alert">{{ loadError() }} Dữ liệu bên dưới có thể đã cũ.</p>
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

      

      <!-- TABLE -->
      <div class="table-wrapper">

        <table class="stack-table stack-wide">

          <thead>
            <tr>
              <th>Lượt / Thẻ</th>
              <th>Khách</th>
              <th>Vị trí</th>
              <th>Giờ vào</th>
              <th>Giờ ra</th>
              <th>Đã gửi</th>
              <th>Phí</th>
              <th>Trạng thái</th>
              @if (!isAdmin) { <th>Thao tác</th> }
            </tr>
          </thead>

          <tbody>

            @for (
              session of paginatedSessions;
              track session.id
            ) {

              <tr>

                <td data-label="Lượt / Thẻ"><strong>#{{ session.id }}</strong><small>{{ session.card_uid }}</small></td>

                <td data-label="Khách">
                  {{
                    session.booking_id ? 'Đặt trước #' + session.booking_id : 'Vãng lai'
                  }}
                </td>

                <td data-label="Vị trí">
                  {{ getSlotCode(session.slot_id) }}
                </td>

                <td data-label="Giờ vào">
                  {{ formatDate(session.time_in) }}
                </td>

                <td data-label="Giờ ra">{{ session.time_in && session.time_out ? formatDate(session.time_out) : '—' }}</td>

                <td data-label="Đã gửi">
                  {{ getDuration(session) }}
                </td>

                <td data-label="Phí">
                  {{
                    session.status === 'PAYMENT_PENDING' ||
                    session.payment_status === 'PAID'
                      ? formatCurrency(session.total_fee)
                      : '—'
                  }}
                </td>

                <td data-label="Trạng thái">

                  <span
                    class="status"
                    [attr.data-status]="session.status"
                  >
                    {{ session.time_out && session.status === 'PAYMENT_PENDING'
                      ? 'Đã ra · Chờ thu phí' : getStatusLabel(session.status) }}
                  </span>

                </td>

                @if (!isAdmin) {
                <td data-label="Thao tác">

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
                      [queryParams]="{ session: session.id }"
                    >
                      Thu phí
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
                }

              </tr>

            } @empty {

              <tr>

                <td [attr.colspan]="isAdmin ? 8 : 9" class="empty-message">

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
          {{ filteredSessions.length }} lượt (trong 200 lượt gần nhất)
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

    </div>
  `,

  styles: [`
    :host {
      display: block;
      min-height: 100vh;
    }

    .sessions-page {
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
      font-size: 14px;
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
      min-height: 44px;
      padding: 0 12px;
      border: 1px solid #d8dde2;
      border-radius: 6px;
      background: white;
      color: #354555;
      font-size: 14px;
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
      background: var(--brand);
      color: white;
      cursor: pointer;
      white-space: nowrap;
    }

    .primary-button {
      height: 44px;
      padding: 0 15px;
      font-size: 14px;
    }

    .action-button {
      padding: 8px 12px;
      font-size: 13px;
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
      font-size: 14px;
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
      min-width: 860px;
      border-collapse: collapse;
      background: white;
      font-size: 14px;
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
      color: #64748b;
    }

    .pagination {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 16px;
      color: #64748b;
      font-size: 14px;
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
      background: var(--brand);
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
      font-size: 14px;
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
      font-size: 14px;
    }

    .helper-text {
      color: #64748b;
      font-size: 14px;
    }

    @media (max-width: 900px) {
      .stats-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }

    @media (max-width: 760px) {

      .toolbar {
        flex-direction: column;
        align-items: stretch;
      }

      .pagination {
        flex-wrap: wrap;
        gap: 12px;
      }
    }

    .message.error p {
      margin: 8px 0;
    }

    .message.error span {
      font-size: 14px;
      line-height: 1.6;
    }

    @media (max-width: 600px) {
    }

    .page-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 18px; }
    h1 { margin: 0; font-size: 24px; }
    .secondary-button { min-height: 44px; font-weight: 600; white-space: nowrap; }
    .stat-card { font: inherit; text-align: left; color: inherit; cursor: pointer; }
    .stat-card:hover { border-color: #94a3b8; }
    .stat-card.active { border-color: var(--brand); background: var(--brand-soft); }
    td small { display: block; margin-top: 3px; color: #64748b; }
    .action-button, .payment-link {
      display: inline-flex; align-items: center; min-height: 40px; padding: 0 14px;
      border-radius: 10px; background: var(--brand); color: #fff; font-weight: 600;
    }
    .page-controls button { width: 36px; height: 36px; }
  `]
})

export class ParkingSessionsComponent implements OnInit {

  // Quản trị chỉ theo dõi; bảo vệ thao tác
  readonly isAdmin = inject(AuthService).isAdmin();

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  private readonly destroyRef = inject(DestroyRef);

  private readonly gateService = inject(GateService);

  private readonly slotService = inject(SlotService);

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

  readonly slots = signal<ParkingSlot[]>([]);

  readonly loading = signal(false);

  readonly busy = signal(false);

  readonly sessionsReady = signal(false);

  readonly message = signal('');

  readonly loadError = signal('');

  readonly isError = signal(false);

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
                'Không tải được danh sách chỗ.'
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

  toggleStatus(status: SessionStatus): void {

    this.selectedStatus = this.selectedStatus === status ? '' : status;
    this.resetPage();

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

        } else {
          this.showMessage(
            response.command_sent
              ? `Đã gửi lệnh mở cổng ${gate}. Kiểm tra barrier thực tế.`
              : `Kiểm tra trạng thái phiên và kết nối barrier ${gate}.`,
            !response.command_sent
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

    )?.code ?? 'Chỗ #' + slotId;

  }

  getStatusLabel(status: SessionStatus): string {

    const labels: Record<SessionStatus, string> = {

      AUTHORIZED: 'Chờ xe vào',

      PARKING: 'Đang gửi xe',

      PAYMENT_PENDING: 'Chờ thu phí',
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

      return 'Bạn không có quyền thực hiện thao tác.';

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
