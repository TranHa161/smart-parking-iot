
import {
  Component,
  OnInit,
  DestroyRef,
  inject,
  signal,
  computed
} from '@angular/core';

import { Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';

import {
  Subject,
  auditTime,
  interval,
  finalize,
  timeout
} from 'rxjs';

import {
  takeUntilDestroyed,
  toObservable
} from '@angular/core/rxjs-interop';

import { BookingService } from '../../../services/booking.service';
import { AuthService } from '../../../services/auth.service';
import { WebsocketService } from '../../../services/websocket.service';

import {
  BookingResponse
} from '../../../models/parking.models';

import { formatVnDate, parseApiDate } from '../../../shared/date.util';

type HistoryTab = 'ALL' | 'ACTIVE' | 'FINISHED';

@Component({
  selector: 'app-customer-history',

  standalone: true,

  imports: [
    RouterLink,
    FormsModule
  ],

  template: `
    <div class="history-page">

      <!-- PAGE HEADER -->

      <div class="page-header">

        <div>
          <h1>Lịch sử gửi xe</h1>
        </div>

        <a class="primary-button" routerLink="/booking">
          <i class="pi pi-plus"></i>
          Đặt chỗ mới
        </a>

      </div>

      <!-- REALTIME STATUS -->

      

      

      @if (error()) {
        <div class="error-box" role="alert">
          {{ error() }}
          <button type="button" class="clear-button" [disabled]="loading()" (click)="loadHistory()">Tải lại</button>
        </div>
      }

      <!-- SUMMARY CARDS -->

      

      <!-- HISTORY PANEL -->

      <section class="history-panel">

        <!-- TABS -->

        <div class="history-tabs">

          <button
            type="button"
            [class.active]="activeTab() === 'ALL'"
            (click)="changeTab('ALL')"
          >
            Tất cả
          </button>

          <button
            type="button"
            [class.active]="activeTab() === 'ACTIVE'"
            (click)="changeTab('ACTIVE')"
          >
            Đang hoạt động
            <span class="tab-count">{{ activeCount() }}</span>
          </button>

          <button
            type="button"
            [class.active]="activeTab() === 'FINISHED'"
            (click)="changeTab('FINISHED')"
          >
            Đã kết thúc
          </button>

        </div>

        <!-- SEARCH AND FILTER -->

        <div class="toolbar">

          <div class="search-box">

            <i class="pi pi-search"></i>

            <input
              type="text"
              placeholder="Tìm mã vé, vị trí, biển số..."
              aria-label="Tìm kiếm đặt chỗ"
              [ngModel]="searchText()"
              (ngModelChange)="onSearch($event)"
            />

          </div>

          

          

        </div>

        <!-- LOADING -->

        @if (loading() && !historyLoaded()) {
          <div class="loading-message">Đang tải...</div>
        }

        <!-- HISTORY TABLE -->

        @if (historyLoaded()) {

          <div class="table-wrapper">

            <table>

              <thead>
                <tr>
                  <th>Vé</th>
                  <th>Vị trí</th>
                  <th>Vào</th>
                  <th>Ra</th>
                  <th>Phí</th>
                  <th>Trạng thái</th>
                  <th></th>
                </tr>
              </thead>

              <tbody>

                @for (
                  item of paginatedHistory();
                  track item.id
                ) {

                  <tr>
                    <td class="cell-code">
                      <strong>BK-{{ item.id }}</strong>
                      <small>{{ item.license_plate || formatDate(item.created_at) }}</small>
                    </td>
                    <td data-label="Vị trí">{{ item.slot_code || 'Chỗ ' + item.slot_id }}</td>
                    <td data-label="Vào">{{ formatDate(item.time_in) }}</td>
                    <td data-label="Ra">{{ formatDate(item.time_out) }}</td>
                    <td data-label="Phí"><strong>{{ formatCurrency(item.total_fee) }}</strong></td>
                    <td class="cell-status">
                      <span
                        class="status-badge"
                        [class]="
                          'status-badge status-' +
                          getDisplayStatus(item).toLowerCase()
                        "
                      >
                        {{ getStatusText(getDisplayStatus(item)) }}
                      </span>
                    </td>
                    <td class="cell-action">
                      <button type="button" class="detail-button" (click)="viewBooking(item)">
                        {{ item.status === 'PENDING' ? 'Mở mã QR' : 'Chi tiết' }}
                      </button>
                    </td>
                  </tr>

                } @empty {

                  <tr>
                    <td colspan="7">

                      <div class="empty-state">

                        <i class="pi pi-calendar-times"></i>

                        

                        <p>
                          {{
                            history().length === 0
                              ? 'Bạn chưa đặt chỗ lần nào.'
                              : 'Không tìm thấy đặt chỗ phù hợp.'
                          }}
                        </p>

                        @if (history().length === 0) {

                          <a
                            class="primary-button"
                            routerLink="/booking"
                          >
                            Đặt chỗ ngay
                          </a>

                        } @else {

                          <button
                            type="button"
                            class="clear-button"
                            (click)="resetView()"
                          >
                            Hiển thị tất cả
                          </button>

                        }

                      </div>

                    </td>
                  </tr>

                }

              </tbody>

            </table>

          </div>

          <!-- PAGINATION -->

          <div class="table-footer">

            <span>
              {{ filteredHistory().length }} vé
            </span>

            <div class="pagination">

              

              <button
                type="button"
                aria-label="Trang trước"
                [disabled]="currentPage() <= 1"
                (click)="changePage(-1)"
              >
                <i class="pi pi-chevron-left"></i>
              </button>

              <span>
                {{ currentPage() }} / {{ totalPages() }}
              </span>

              <button
                type="button"
                aria-label="Trang tiếp theo"
                [disabled]="currentPage() >= totalPages()"
                (click)="changePage(1)"
              >
                <i class="pi pi-chevron-right"></i>
              </button>

            </div>

          </div>

        }

      </section>

      </div>
  `,

  styles: [`

    :host {
      display: block;
      min-height: 100vh;
    }

    .history-page {
      width: 100%;
      padding: 28px 30px;
      color: #252d36;
      box-sizing: border-box;
    }

    .page-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 18px;
      margin-bottom: 24px;
    }

    h1 {
      font-size: 26px;
      font-weight: 700;
      margin: 0 0 8px;
    }

    .primary-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      border: none;
      border-radius: 7px;
      padding: 12px 18px;
      background: var(--brand);
      color: white;
      text-decoration: none;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }

    .primary-button:hover {
      background: var(--brand);
    }

    button:disabled {
      opacity: .45;
      cursor: not-allowed;
    }

    .error-box {
      padding: 14px 16px;
      margin-bottom: 20px;
      border-radius: 8px;
      font-size: 14px;
      line-height: 1.6;
    }

    .error-box {
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #b91c1c;
    }

    .history-panel {
      background: white;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      overflow: hidden;
    }

    .history-tabs {
      display: flex;
      gap: 20px;
      padding: 0 20px;
      border-bottom: 1px solid #e2e8f0;
      overflow-x: auto;
    }

    .history-tabs button {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 17px 4px;
      border: none;
      border-bottom: 2px solid transparent;
      background: transparent;
      color: #64748b;
      cursor: pointer;
      font-size: 14px;
      white-space: nowrap;
    }

    .history-tabs button.active {
      color: var(--brand);
      border-bottom-color: var(--brand);
      font-weight: 600;
    }

    .tab-count {
      padding: 3px 7px;
      border-radius: 10px;
      background: #e8f5f1;
      color: var(--brand);
      font-size: 12px;
    }

    .toolbar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
      padding: 20px;
    }

    .search-box {
      flex: 1;
      min-width: 200px;
      height: 44px;
      display: flex;
      align-items: center;
      gap: 10px;
      border: 1px solid #dce1e7;
      border-radius: 7px;
      padding: 0 13px;
    }

    .search-box i {
      color: #64748b;
      font-size: 14px;
    }

    .search-box input {
      width: 100%;
      height: 100%;
      border: none;
      outline: none;
      font-size: 14px;
      background: transparent;
    }

    .clear-button {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      border: 1px solid #dce1e7;
      border-radius: 7px;
      padding: 10px 12px;
      background: white;
      color: #64748b;
      font-size: 14px;
      cursor: pointer;
    }

    .loading-message {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 12px 20px;
      color: #64748b;
      background: #f8fafc;
      font-size: 14px;
    }

    .table-wrapper {
      width: 100%;
      overflow-x: auto;
    }

    table {
      width: 100%;
      min-width: 720px;
      border-collapse: collapse;
      font-size: 14px;
    }

    th {
      padding: 15px 16px;
      text-align: left;
      font-weight: 600;
      background: #f8fafc;
      color: #64748b;
      border-bottom: 1px solid #e2e8f0;
      white-space: nowrap;
    }

    td {
      padding: 16px;
      border-bottom: 1px solid #f1f5f9;
      white-space: nowrap;
    }

    tbody tr:hover {
      background: #fafcfd;
    }

    .status-badge {
      display: inline-block;
      padding: 6px 9px;
      border-radius: 5px;
      font-size: 13px;
      font-weight: 600;
      background: #f1f5f9;
      color: #64748b;
    }

    .status-pending,
    .status-payment_pending {
      background: #fffbeb;
      color: #b45309;
    }

    .status-verified,
    .status-authorized {
      background: #eff6ff;
      color: #1d4ed8;
    }

    .status-parking,
    .status-checked_in {
      background: #e0f2fe;
      color: #0369a1;
    }

    .status-paid,
    .status-exited {
      background: #f0fdf4;
      color: #15803d;
    }

    .status-expired {
      background: #fef2f2;
      color: #b91c1c;
    }

    .status-cancelled {
      background: #f1f5f9;
      color: #64748b;
    }

    .detail-button {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      border: 1px solid #b8dcd3;
      border-radius: 6px;
      padding: 8px 10px;
      background: #f0fdf9;
      color: var(--brand);
      cursor: pointer;
      font-size: 13px;
      font-weight: 600;
    }

    .detail-button:hover {
      background: #dff4eb;
    }

    .empty-state {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      padding: 45px 20px;
      color: #64748b;
      text-align: center;
      white-space: normal;
    }

    .empty-state > i {
      font-size: 42px;
    }

    .empty-state p {
      margin: 0 0 8px;
      font-size: 14px;
    }

    .table-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 16px;
      padding: 16px 20px;
      font-size: 14px;
      color: #64748b;
    }

    .pagination {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .pagination button {
      display: grid;
      place-items: center;
      width: 40px;
      height: 40px;
      border: 1px solid #e2e8f0;
      border-radius: 5px;
      background: white;
      color: #475569;
      cursor: pointer;
      font-size: 14px;
    }

    @media (max-width: 600px) {
      .history-tabs { justify-content: space-between; padding: 0 8px; gap: 2px; }
      .history-tabs button { padding: 0 2px; font-size: 13px; gap: 4px; }

      .history-page {
        padding: 22px 16px;
      }

      h1 {
        font-size: 21px;
      }

      .toolbar {
        align-items: stretch;
      }

      .search-box {
        width: 100%;
      }

    }

    h1 { margin: 0; }
    .error-box { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .history-tabs button { border-radius: 0 !important; min-height: 48px; }
    .cell-code small { display: block; margin-top: 3px; color: #64748b; }
    .detail-button { min-height: 40px; padding: 0 14px; }

    /* Điện thoại: mỗi vé là một thẻ thay vì bảng phải kéo ngang */
    @media (max-width: 1100px) {
      table, tbody { display: block; min-width: 0; }
      tbody { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); }
      thead { display: none; }
      tbody tr { display: grid; grid-template-columns: 1fr auto; gap: 8px 12px; padding: 16px; border-bottom: 8px solid #f5f8fa; }
      td { padding: 0; border: 0; }
      td[data-label] { grid-column: 1 / -1; display: flex; justify-content: space-between; }
      td[data-label]::before { content: attr(data-label); color: #64748b; }
      td[colspan] { grid-column: 1 / -1; }
      .cell-code { order: -2; }
      .cell-status { order: -1; }
      .cell-action { grid-column: 1 / -1; }
      .detail-button { width: 100%; justify-content: center; }
    }
  `]
})
export class HistoryComponent implements OnInit {

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  private readonly destroyRef = inject(DestroyRef);

  private readonly bookingService = inject(BookingService);

  private readonly auth = inject(AuthService);

  private readonly router = inject(Router);

  readonly websocketService = inject(WebsocketService);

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

  readonly history = signal<BookingResponse[]>([]);

  readonly historyLoaded = signal(false);

  readonly loading = signal(false);

  readonly error = signal('');

  readonly activeTab = signal<HistoryTab>('ALL');

  readonly searchText = signal('');

  readonly currentPage = signal(1);

  readonly pageSize = signal(10);

  // ==========================
  // STATISTICS
  // ==========================

  readonly activeCount = computed(() =>

    this.history().filter(
      item => this.isActiveBooking(item)
    ).length

  );

  // ==========================
  // FILTERED HISTORY
  // ==========================

  readonly filteredHistory = computed(() => {

    const keyword =
      this.searchText().trim().toLowerCase();

    const tab = this.activeTab();

    return this.history()
      .filter(item => {

        const isActive = this.isActiveBooking(item);

        if (tab === 'ACTIVE' && !isActive) {

          return false;

        }

        if (tab === 'FINISHED' && isActive) {

          return false;

        }

        const displayStatus = this.getDisplayStatus(item);

        const searchableText = [

          String(item.id),

          'BK-' + item.id,

          String(item.slot_id),

          item.slot_code ?? '',

          item.license_plate ?? '',

          item.status,

          item.session_status ?? '',

          this.getStatusText(displayStatus)

        ].join(' ').toLowerCase();

        return searchableText.includes(keyword);

      })
      .sort((a, b) =>

        (parseApiDate(b.created_at)?.getTime() ?? 0) -

        (parseApiDate(a.created_at)?.getTime() ?? 0)

      );

  });

  // ==========================
  // PAGINATION
  // ==========================

  readonly totalPages = computed(() =>

    Math.max(

      1,

      Math.ceil(

        this.filteredHistory().length /

        this.pageSize()

      )

    )

  );

  readonly paginatedHistory = computed(() => {

    const start =

      (this.currentPage() - 1) * this.pageSize();

    return this.filteredHistory().slice(

      start,

      start + this.pageSize()

    );

  });

  // ==========================
  // INITIALIZATION
  // ==========================

  ngOnInit(): void {

    if (!this.checkCustomerAccess()) {

      return;

    }

    this.setupRefreshPipeline();

    this.setupRealtimeListeners();

    this.setupFallbackRefresh();

    this.loadHistory();

  }

  // ==========================
  // AUTHORIZATION
  // ==========================

  private checkCustomerAccess(): boolean {

    const user = this.auth.getCurrentUser();

    if (

      !this.auth.isLoggedIn() ||

      !user ||

      user.is_active === false

    ) {

      this.router.navigateByUrl('/login');

      return false;

    }

    if (!this.auth.hasRole('user')) {

      this.router.navigateByUrl(

        user.role === 'admin'

          ? '/admin/dashboard'

          : '/admin/check-in'

      );

      return false;

    }

    return true;

  }

  // ==========================
  // LOAD HISTORY
  // ==========================

  loadHistory(): void {

    if (this.destroyRef.destroyed) return;

    if (this.loading()) {

      this.refreshPending = true;

      return;

    }

    if (!this.checkCustomerAccess()) return;

    this.refreshPending = false;

    this.loading.set(true);

    this.error.set('');

    this.bookingService.getMyBookings()
      .pipe(

        timeout(15000),

        takeUntilDestroyed(this.destroyRef),

        finalize(() => {

          this.loading.set(false);

          if (

            this.refreshPending &&

            !this.destroyRef.destroyed

          ) {

            this.refreshPending = false;

            this.requestRefresh();

          }

        })

      )
      .subscribe({

        next: bookings => {

          this.history.set(bookings);

          this.historyLoaded.set(true);

          // Giữ trang hiện tại nếu còn hợp lệ.

          this.currentPage.update(page =>

            Math.min(page, this.totalPages())

          );

        },

        error: err => {

          if (

            err?.status === 401 ||

            err?.status === 403

          ) {

            this.history.set([]);

            this.historyLoaded.set(false);

            this.currentPage.set(1);

          }

          this.error.set(

            this.getErrorMessage(err)

          );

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

        this.loadHistory();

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

  // ==========================
  // REALTIME LISTENERS
  // ==========================

  private setupRealtimeListeners(): void {

    this.websocketService.messages$
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(message => {

        switch (message.event) {

          case 'BOOKING_VERIFIED':

          case 'BOOKING_CANCELLED':

          case 'BOOKING_EXPIRED': {

            const data = message.data as

              { booking_id?: number } | null;

            const relatedBooking = this.history().some(

              item => item.id === data?.booking_id

            );

            if (relatedBooking) {

              this.requestRefresh();

            }

            break;

          }

          case 'GATE_EVENT':

          case 'ENTRY_EXPIRED':

          case 'VEHICLE_EXITED':

          case 'PAYMENT_REQUIRED':

          case 'PAYMENT_CONFIRMED': {

            // Public WebSocket có thể không chứa
            // đầy đủ thông tin để đối chiếu Booking ID.

            if (this.activeCount() > 0) {

              this.requestRefresh();

            }

            break;

          }

        }

      });

    // Đồng bộ khi kết nối lần đầu hoặc kết nối lại.

    this.connectionStatus$
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(status => {

        if (status === 'CONNECTED') {

          this.requestRefresh();

        }

      });

  }

  // ==========================
  // HTTP FALLBACK
  // ==========================

  private setupFallbackRefresh(): void {

    interval(30000)
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        if (
          !this.loading() &&
          this.websocketService.status() !== 'CONNECTED'
        ) {

          this.requestRefresh();

        }

      });

  }

  // ==========================
  // BOOKING BUSINESS LOGIC
  // ==========================

  isActiveBooking(item: BookingResponse): boolean {

    if (

      item.status === 'CANCELLED' ||

      item.status === 'EXPIRED' ||

      item.session_status === 'EXITED' ||

      item.session_status === 'CANCELLED'

    ) {

      return false;

    }

    return (

      item.status === 'PENDING' ||

      item.status === 'VERIFIED' ||

      item.status === 'CHECKED_IN'

    );

  }

  getDisplayStatus(item: BookingResponse): string {

    // Booking đã hủy hoặc hết hạn
    // được ưu tiên hiển thị trước.

    if (

      item.status === 'CANCELLED' ||

      item.status === 'EXPIRED'

    ) {

      return item.status;

    }

    // Trạng thái AUTHORIZED tương ứng
    // với Booking đã xác minh QR.

    if (

      item.session_status &&

      item.session_status !== 'AUTHORIZED'

    ) {

      return item.session_status;

    }

    return item.status;

  }

  // ==========================
  // SEARCH AND FILTER
  // ==========================

  onSearch(value: string): void {

    this.searchText.set(value);

    this.currentPage.set(1);

  }

  changeTab(tab: HistoryTab): void {

    this.activeTab.set(tab);

    this.currentPage.set(1);

  }

  clearFilters(): void {

    this.searchText.set('');

    this.currentPage.set(1);

  }

  resetView(): void {

    this.activeTab.set('ALL');

    this.clearFilters();

  }

  // ==========================
  // PAGINATION ACTIONS
  // ==========================

  changePage(direction: number): void {

    const nextPage = this.currentPage() + direction;

    if (

      nextPage >= 1 &&

      nextPage <= this.totalPages()

    ) {

      this.currentPage.set(nextPage);

    }

  }

  // ==========================
  // NAVIGATION
  // ==========================

  viewBooking(booking: BookingResponse): void {

    if (!this.checkCustomerAccess()) return;

    this.router.navigate(

      ['/booking/confirmation'],

      {

        queryParams: {

          bookingId: booking.id

        }

      }

    );

  }

  // ==========================
  // DISPLAY HELPERS
  // ==========================

  getStatusText(status: string): string {

    const labels: Record<string, string> = {

      PENDING: 'Đang giữ chỗ',

      VERIFIED: 'Đã xác minh QR',

      AUTHORIZED: 'Đã cấp RFID',

      CHECKED_IN: 'Đã check-in',

      PARKING: 'Đang gửi xe',

      PAYMENT_PENDING: 'Chờ thanh toán',

      PAID: 'Đã thanh toán',

      EXITED: 'Đã hoàn thành',

      EXPIRED: 'Đã hết hạn',

      CANCELLED: 'Đã hủy'

    };

    return labels[status] ?? status;

  }

  formatDate(value?: string | null): string {
    return formatVnDate(value);
  }

  formatCurrency(value?: number | null): string {

    if (value == null || !Number.isFinite(value)) {

      return '—';

    }

    return new Intl.NumberFormat('vi-VN', {

      style: 'currency',

      currency: 'VND'

    }).format(value);

  }

  // ==========================
  // ERROR HANDLING
  // ==========================

  private getErrorMessage(err: unknown): string {
    const httpErr = err as {
      status?: number;
      name?: string;
      error?: { detail?: unknown };
    };

    if (httpErr?.status === 0) {

      return 'Không kết nối được máy chủ.';

    }

    if (httpErr?.name === 'TimeoutError') {

      return 'Máy chủ phản hồi quá lâu.';

    }

    if (httpErr?.status === 401) {

      return 'Phiên đăng nhập không còn hợp lệ.';

    }

    if (httpErr?.status === 403) {

      return 'Bạn không có quyền xem lịch sử đặt chỗ.';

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

    return 'Không thể tải lịch sử đặt chỗ.';

  }

}
