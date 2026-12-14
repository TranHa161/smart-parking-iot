import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Subject, Subscription, auditTime, debounceTime, filter, finalize, merge, timeout } from 'rxjs';
import { ConfirmService } from '../../../shared/confirm.service';

import { BookingService } from '../../../services/booking.service';
import { WebsocketService } from '../../../services/websocket.service';
import {
  AdminBookingItem,
  BookingStatus
} from '../../../models/parking.models';
import { formatVnDate } from '../../../shared/date.util';

// Đặt mới, hủy, hết giờ, quẹt thẻ: đều làm danh sách thay đổi
const REFRESH_EVENTS = new Set([
  'SLOT_UPDATED', 'BOOKING_VERIFIED', 'BOOKING_EXPIRED', 'BOOKING_CANCELLED',
  'ENTRY_EXPIRED', 'GATE_EVENT', 'PAYMENT_REQUIRED', 'PAYMENT_CONFIRMED', 'VEHICLE_EXITED'
]);

@Component({
  selector: 'app-admin-bookings',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="bookings-page">
      <div class="page-header">
        <h1>Đặt chỗ</h1>
        <button
          type="button"
          class="filter-button"
          [disabled]="loading()"
          (click)="loadBookings()"
        >
          <i class="pi pi-refresh" [class.pi-spin]="loading()"></i>
          Làm mới
        </button>
      </div>

      <div class="toolbar">
        <input
          class="search-input"
          type="text"
          aria-label="Tìm kiếm đặt chỗ"
          placeholder="Tìm tên, SĐT, biển số, vị trí..."
          [(ngModel)]="searchText"
          (ngModelChange)="onSearchChange()"
        />

        <div class="date-filter">
          <button
            type="button"
            class="filter-button"
            (click)="showDateFilter = !showDateFilter"
          >
            <i class="pi pi-calendar"></i>
            {{ dateFilterLabel }}
          </button>

          @if (showDateFilter) {
            <div class="date-popover">
              <label>
                Từ ngày
                <input
                  type="date"
                  [(ngModel)]="fromDate"
                  (ngModelChange)="onFilterChange()"
                />
              </label>

              <label>
                Đến ngày
                <input
                  type="date"
                  [(ngModel)]="toDate"
                  (ngModelChange)="onFilterChange()"
                />
              </label>

              <button type="button" (click)="clearDates()">
                Xóa bộ lọc ngày
              </button>
            </div>
          }
        </div>

        <select
          class="status-filter"
          aria-label="Lọc theo trạng thái đặt chỗ"
          [(ngModel)]="selectedStatus"
          (ngModelChange)="onFilterChange()"
        >
          <option value="">Tất cả trạng thái</option>
          <option value="PENDING">Đang giữ chỗ</option>
          <option value="VERIFIED">Đã cấp thẻ</option>
          <option value="CHECKED_IN">Đã vào bãi</option>
          <option value="EXPIRED">Hết hạn</option>
          <option value="CANCELLED">Đã hủy</option>
        </select>
      </div>

      @if (fromDate && toDate && fromDate > toDate) {
        <p class="feedback error" role="alert">
          Từ ngày không được lớn hơn đến ngày.
        </p>
      }

      @if (unavailableMessage()) {
        <div class="feedback info" role="status">
          {{ unavailableMessage() }}
        </div>
      }

      @if (errorMessage()) {
        <p class="feedback error" role="alert">
          {{ errorMessage() }}
        </p>
      }

      @if (successMessage()) {
        <p class="feedback success" role="status">
          {{ successMessage() }}
        </p>
      }

      

      <div class="table-wrapper">
        <table class="stack-table stack-wide">
          <thead>
            <tr>
              <th>Mã</th>
              <th>Khách hàng</th>
              <th>Vị trí</th>
              <th>Biển số</th>
              <th>Tạo lúc</th>
              <th>Giữ đến</th>
              <th>Trạng thái</th>
              <th>Thao tác</th>
            </tr>
          </thead>

          <tbody>
            @for (booking of bookings(); track booking.id) {
              <tr [class.new-row]="booking.id > newAfterId()">
                <td data-label="Mã">
                  <strong>#{{ booking.id }}</strong>
                  @if (booking.id > newAfterId()) { <span class="new-tag">Mới</span> }
                </td>
                <td data-label="Khách hàng">
                  <div class="customer-cell">
                    <strong>{{ booking.user_name || 'Khách hàng' }}</strong>
                    <small>{{ booking.phone_number }}</small>
                  </div>
                </td>
                <td data-label="Vị trí">{{ booking.slot_code || ('Chỗ #' + booking.slot_id) }}</td>
                <td data-label="Biển số">{{ booking.license_plate || '—' }}</td>
                <td data-label="Tạo lúc">{{ formatDate(booking.created_at) }}</td>
                <td data-label="Giữ đến">{{ formatDate(booking.expires_at) }}</td>
                <td data-label="Trạng thái">
                  <span
                    class="status"
                    [attr.data-status]="booking.status"
                  >
                    {{ getStatusLabel(booking.status) }}
                  </span>
                </td>
                <td data-label="Thao tác">
                  <div class="row-actions">
                    <button
                      type="button"
                      class="action-link"
                      aria-label="Xem chi tiết đặt chỗ"
                      (click)="viewBooking(booking)"
                    >
                      Chi tiết
                    </button>

                    @if (booking.status === 'PENDING') {
                      <button
                        type="button"
                        class="action-link danger"
                        [disabled]="cancellingId() === booking.id"
                        (click)="confirmCancelBooking(booking)"
                      >
                        {{ cancellingId() === booking.id ? 'Đang hủy...' : 'Hủy' }}
                      </button>
                    }
                  </div>
                </td>
              </tr>
            } @empty {
              <tr>
                <td colspan="8" class="empty-message">
                  {{
                    loading()
                      ? 'Đang tải danh sách đặt chỗ...'
                      : 'Không tìm thấy đặt chỗ phù hợp.'
                  }}
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>

      <div class="pagination">
        <span class="total">
          Tổng {{ total() }} đặt chỗ · Trang {{ currentPage }} / {{ totalPages }}
        </span>

        <div class="page-controls">
          <button
            type="button"
            aria-label="Trang trước"
            (click)="changePage(currentPage - 1)"
            [disabled]="currentPage === 1 || loading()"
          >
            ‹
          </button>

          @for (page of visiblePages; track page) {
            <button
              type="button"
              [class.current]="currentPage === page"
              [disabled]="loading()"
              (click)="changePage(page)"
            >
              {{ page }}
            </button>
          }

          <button
            type="button"
            aria-label="Trang sau"
            (click)="changePage(currentPage + 1)"
            [disabled]="currentPage === totalPages || loading()"
          >
            ›
          </button>
        </div>
      </div>

      @if (selectedBooking(); as booking) {
        <div class="modal-overlay" (click)="selectedBooking.set(null)">
          <div
            class="detail-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Thông tin đặt chỗ"
            (click)="$event.stopPropagation()"
          >
            <div class="modal-header">
              <h2>Chi tiết đặt chỗ #{{ booking.id }}</h2>
              <button
                type="button"
                class="close-button"
                aria-label="Đóng hộp thoại"
                (click)="selectedBooking.set(null)"
              >
                ×
              </button>
            </div>

            <div class="detail-row">
              <span>Khách hàng</span>
              <strong>{{ booking.user_name || 'Khách hàng' }}</strong>
            </div>

            <div class="detail-row">
              <span>Số điện thoại</span>
              <strong>{{ booking.phone_number }}</strong>
            </div>

            <div class="detail-row">
              <span>Vị trí</span>
              <strong>{{ booking.slot_code || ('Chỗ #' + booking.slot_id) }}</strong>
            </div>

            <div class="detail-row">
              <span>Biển số xe</span>
              <strong>{{ booking.license_plate || '—' }}</strong>
            </div>

            <div class="detail-row">
              <span>Thời gian đặt</span>
              <strong>{{ formatDate(booking.created_at) }}</strong>
            </div>

            <div class="detail-row">
              <span>Giữ đến</span>
              <strong>{{ formatDate(booking.expires_at) }}</strong>
            </div>

            <div class="detail-row">
              <span>Trạng thái đặt chỗ</span>
              <strong>{{ getStatusLabel(booking.status) }}</strong>
            </div>

            @if (booking.session_status) {
              <div class="detail-row">
                <span>Lượt gửi xe</span>
                <strong>{{ sessionLabels[booking.session_status] }}</strong>
              </div>
            }

            @if (booking.total_fee != null) {
              <div class="detail-row">
                <span>Phí gửi xe</span>
                <strong>{{ formatCurrency(booking.total_fee) }}</strong>
              </div>
            }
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

    .bookings-page {
      color: #263445;
    }

    .page-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 22px;
    }

    h1 {
      margin: 0;
      font-size: 23px;
      font-weight: 700;
    }

    h2 {
      margin: 0 0 15px;
      font-size: 14px;
      font-weight: 700;
    }

    .toolbar {
      display: flex;
      align-items: center;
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
      background: #fff;
    }

    .search-input:focus {
      border-color: #647b91;
    }

    .date-filter {
      position: relative;
    }

    .filter-button,
    .status-filter {
      height: 44px;
      padding: 0 13px;
      border: 1px solid #d8dde2;
      border-radius: 6px;
      background: #fff;
      color: #354555;
      font-size: 14px;
      white-space: nowrap;
    }

    .filter-button {
      cursor: pointer;
    }

    .filter-button i {
      margin-right: 6px;
    }

    .status-filter {
      min-width: 185px;
      cursor: pointer;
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
      box-sizing: border-box;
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

    .feedback {
      padding: 12px 14px;
      border-radius: 6px;
      font-size: 14px;
      margin: 0 0 16px;
    }

    .feedback.error {
      background: #fee2e2;
      color: #b91c1c;
    }

    .feedback.success {
      background: #dcfce7;
      color: #15803d;
    }

    .feedback.info {
      background: #eff6ff;
      color: #1d4ed8;
      border: 1px solid #bfdbfe;
    }

    .table-wrapper {
      width: 100%;
      overflow-x: auto;
    }

    table {
      width: 100%;
      min-width: 780px;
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

    .customer-cell {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .customer-cell small {
      color: #64748b;
      font-size: 13px;
    }

    .status {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 600;
      background: #f1f5f9;
      color: #475569;
    }

    .status[data-status="PENDING"] {
      background: #fef3c7;
      color: #92400e;
    }

    .status[data-status="VERIFIED"] {
      background: #dbeafe;
      color: #1d4ed8;
    }

    .status[data-status="CHECKED_IN"] {
      background: #dcfce7;
      color: #15803d;
    }

    .status[data-status="CANCELLED"],
    .status[data-status="EXPIRED"] {
      background: #fee2e2;
      color: #b91c1c;
    }

    .row-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .action-link {
      border: none;
      background: transparent;
      color: #2563eb;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      padding: 0;
    }

    .action-link.danger {
      color: #b42318;
    }

    .action-link:disabled {
      opacity: .5;
      cursor: not-allowed;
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
      flex-wrap: wrap;
      gap: 10px;
    }

    .page-controls {
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .page-controls button {
      min-width: 29px;
      height: 29px;
      padding: 0 6px;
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

    .page-controls button:disabled {
      opacity: .35;
      cursor: not-allowed;
    }

    .modal-overlay {
      position: fixed;
      inset: 0;
      z-index: 1000;
      display: grid;
      place-items: center;
      padding: 20px;
      background: rgba(0, 0, 0, .35);
    }

    .detail-modal {
      width: min(440px, 100%);
      padding: 22px;
      border-radius: 9px;
      background: white;
    }

    .modal-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 15px;
    }

    .modal-header h2 {
      margin: 0;
      font-size: 17px;
    }

    .close-button {
      border: none;
      background: transparent;
      color: #777;
      font-size: 24px;
      cursor: pointer;
    }

    .detail-row {
      display: flex;
      justify-content: space-between;
      gap: 15px;
      padding: 12px 0;
      border-bottom: 1px solid #edf0f2;
      font-size: 14px;
    }

    .detail-row span {
      color: #64748b;
    }

    .detail-row strong {
      text-align: right;
    }

    @media (max-width: 760px) {

      .toolbar {
        align-items: stretch;
        flex-direction: column;
      }

      .status-filter,
      .date-filter,
      .filter-button {
        width: 100%;
      }

      .date-popover {
        left: 0;
        right: auto;
      }
    }

    .new-row { background: var(--brand-soft); }
    .new-tag { margin-left: 6px; padding: 2px 8px; border-radius: 10px; background: var(--brand); color: #fff; font-size: 12px; }
    h1 { margin: 0; font-size: 24px; }
    .filter-button, .status-filter, .search-input { min-height: 44px; }
    .action-link { min-height: 36px; }
    .page-controls button { width: 36px; height: 36px; }
  `]
})
export class BookingsComponent implements OnInit {

  readonly sessionLabels: Record<string, string> = {
    AUTHORIZED: 'Chờ xe vào',
    PARKING: 'Đang gửi xe',
    PAYMENT_PENDING: 'Chờ thu phí',
    PAID: 'Đã thanh toán',
    EXITED: 'Đã ra bãi',
    CANCELLED: 'Đã hủy'
  };
  private readonly destroyRef = inject(DestroyRef);
  private readonly bookingService = inject(BookingService);
  private readonly confirmationService = inject(ConfirmService);

  private readonly websocketService = inject(WebsocketService);

  private readonly searchSubject = new Subject<void>();
  private request?: Subscription;

  readonly bookings = signal<AdminBookingItem[]>([]);
  readonly total = signal(0);
  /** Lượt đặt có id lớn hơn mốc này vừa xuất hiện khi trang đang mở */
  readonly newAfterId = signal(Infinity);
  readonly loading = signal(false);
  readonly cancellingId = signal<number | null>(null);
  readonly errorMessage = signal('');
  readonly successMessage = signal('');
  readonly unavailableMessage = signal('');
  readonly selectedBooking = signal<AdminBookingItem | null>(null);

  searchText = '';
  selectedStatus: BookingStatus | '' = '';
  fromDate = '';
  toDate = '';
  showDateFilter = false;
  currentPage = 1;
  readonly pageSize = 10;

  ngOnInit(): void {
    this.searchSubject
      .pipe(debounceTime(300), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.currentPage = 1;
        this.loadBookings();
      });

    merge(
      this.websocketService.messages$.pipe(filter(message => REFRESH_EVENTS.has(message.event))),
      this.websocketService.reconnected$
    )
      .pipe(auditTime(500), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadBookings(true));

    this.loadBookings();
  }

  onSearchChange(): void {
    this.searchSubject.next();
  }

  onFilterChange(): void {
    this.currentPage = 1;
    this.loadBookings();
  }

  loadBookings(live = false): void {
    this.request?.unsubscribe();
    if (this.fromDate && this.toDate && this.fromDate > this.toDate) {
      this.bookings.set([]);
      this.total.set(0);
      return;
    }

    const latestId = Math.max(0, ...this.bookings().map(booking => booking.id));
    this.loading.set(true);
    this.errorMessage.set('');
    this.unavailableMessage.set('');

    this.request = this.bookingService
      .getAdminBookings({
        status: this.selectedStatus || undefined,
        from: this.fromDate || undefined,
        to: this.toDate || undefined,
        q: this.searchText.trim() || undefined,
        limit: this.pageSize,
        offset: (this.currentPage - 1) * this.pageSize
      })
      .pipe(
        timeout(15000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.loading.set(false))
      )
      .subscribe({
        next: response => {
          this.bookings.set(response.items ?? []);
          this.total.set(response.total ?? 0);
          this.newAfterId.set(live && this.currentPage === 1 ? Math.min(latestId, this.newAfterId()) : Infinity);
          const selected = this.selectedBooking();
          if (selected) {
            this.selectedBooking.set(response.items?.find(item => item.id === selected.id) ?? selected);
          }
        },
        error: (err: unknown) => {
          const httpErr = err as { status?: number; error?: { detail?: unknown } };
          if (httpErr?.status === 404) {
            this.bookings.set([]);
            this.total.set(0);
            this.unavailableMessage.set('Chức năng đang được cập nhật.');
            return;
          }
          this.errorMessage.set(
            this.getErrorMessage(err, 'Không tải được danh sách đặt chỗ.')
          );
        }
      });
  }

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.total() / this.pageSize));
  }

  get visiblePages(): number[] {
    const total = this.totalPages;
    const start = Math.max(1, this.currentPage - 2);
    const end = Math.min(total, start + 4);
    const pages: number[] = [];
    for (let i = start; i <= end; i++) {
      pages.push(i);
    }
    return pages;
  }

  get dateFilterLabel(): string {
    if (this.fromDate && this.toDate) {
      return `${this.fromDate} – ${this.toDate}`;
    }
    if (this.fromDate) return `Từ ${this.fromDate}`;
    if (this.toDate) return `Đến ${this.toDate}`;
    return 'Từ ngày – Đến ngày';
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.currentPage) {
      return;
    }
    this.currentPage = page;
    this.loadBookings();
  }

  clearDates(): void {
    this.fromDate = '';
    this.toDate = '';
    this.showDateFilter = false;
    this.currentPage = 1;
    this.loadBookings();
  }

  viewBooking(booking: AdminBookingItem): void {
    this.selectedBooking.set(booking);
  }

  confirmCancelBooking(booking: AdminBookingItem): void {
    if (booking.status !== 'PENDING' || this.cancellingId() !== null) {
      return;
    }

    this.confirmationService.confirm({
      header: 'Xác nhận hủy đặt chỗ',
      message: `Bạn có chắc chắn muốn hủy vé đặt chỗ #${booking.id} (${booking.phone_number})? Chỗ đang giữ sẽ được giải phóng ngay.`,
      acceptLabel: 'Hủy đặt chỗ',
      danger: true,
      rejectLabel: 'Đóng',
      accept: () => {
        this.executeCancelBooking(booking);
      }
    });
  }

  private executeCancelBooking(booking: AdminBookingItem): void {
    this.cancellingId.set(booking.id);
    this.errorMessage.set('');
    this.successMessage.set('');

    this.bookingService
      .cancelBooking(booking.id)
      .pipe(
        timeout(15000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.cancellingId.set(null))
      )
      .subscribe({
        next: () => {
          this.successMessage.set(`Đã hủy đặt chỗ #${booking.id}.`);
          this.loadBookings();
        },
        error: (err: unknown) => {
          this.errorMessage.set(
            this.getErrorMessage(err, `Không thể hủy đặt chỗ #${booking.id}.`)
          );
        }
      });
  }

  getStatusLabel(status: BookingStatus): string {
    const map: Record<BookingStatus, string> = {
      PENDING: 'Đang giữ chỗ',
      VERIFIED: 'Đã cấp thẻ',
      CHECKED_IN: 'Đã vào bãi',
      EXPIRED: 'Hết hạn',
      CANCELLED: 'Đã hủy'
    };
    return map[status] ?? status;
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

  private getErrorMessage(err: unknown, fallback: string): string {
    const httpErr = err as {
      status?: number;
      name?: string;
      error?: { detail?: unknown };
    };
    if (httpErr?.status === 0) {
      return 'Không kết nối được máy chủ.';
    }
    if (httpErr?.status === 401) {
      return 'Phiên đăng nhập đã hết hạn.';
    }
    if (httpErr?.status === 403) {
      return 'Bạn không có quyền xem danh sách đặt chỗ.';
    }
    if (httpErr?.name === 'TimeoutError') {
      return 'Máy chủ phản hồi quá lâu.';
    }
    const detail = httpErr?.error?.detail;
    if (typeof detail === 'string') {
      return detail;
    }
    return fallback;
  }
}
