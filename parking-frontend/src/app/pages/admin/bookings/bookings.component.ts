
import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';

type BookingStatus =
  | 'Đã đặt'
  | 'Chờ check-in'
  | 'Đã hủy'
  | 'Đã check-in';

interface AdminBooking {
  code: string;
  customer: string;
  slot: string;
  arrival: string;
  arrivalDate: string;
  status: BookingStatus;
}

@Component({
  selector: 'app-admin-bookings',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="bookings-page">
      <h1>Quản lý đặt chỗ</h1>

      <div class="toolbar">
        <input
          class="search-input"
          type="text"
          placeholder="Tìm mã đặt chỗ, khách hàng, slot..."
          [(ngModel)]="searchText"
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
                <input type="date" [(ngModel)]="fromDate" />
              </label>

              <label>
                Đến ngày
                <input type="date" [(ngModel)]="toDate" />
              </label>

              <button type="button" (click)="clearDates()">
                Xóa bộ lọc ngày
              </button>
            </div>
          }
        </div>

        <select
          class="status-filter"
          [(ngModel)]="selectedStatus"
        >
          <option value="">Tất cả trạng thái</option>
          <option value="Đã đặt">Đã đặt</option>
          <option value="Chờ check-in">Chờ check-in</option>
          <option value="Đã hủy">Đã hủy</option>
          <option value="Đã check-in">Đã check-in</option>
        </select>
      </div>

      <h2>Danh sách đặt chỗ</h2>

      <div class="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Mã đặt chỗ</th>
              <th>Khách hàng</th>
              <th>Thời gian đến</th>
              <th>Trạng thái</th>
              <th>Thao tác</th>
            </tr>
          </thead>

          <tbody>
            @for (booking of paginatedBookings; track booking.code) {
              <tr>
                <td>{{ booking.code }}</td>
                <td>{{ booking.customer }}</td>
                <td>{{ booking.arrival }}</td>
                <td>
                  <span
                    class="status"
                    [class.booked]="booking.status === 'Đã đặt'"
                    [class.waiting]="booking.status === 'Chờ check-in'"
                    [class.cancelled]="booking.status === 'Đã hủy'"
                    [class.checked]="booking.status === 'Đã check-in'"
                  >
                    {{ booking.status }}
                  </span>
                </td>
                <td>
                  <button
                    type="button"
                    class="more-button"
                    title="Xem thông tin đặt chỗ"
                    (click)="viewBooking(booking)"
                  >
                    ···
                  </button>
                </td>
              </tr>
            } @empty {
              <tr>
                <td colspan="5" class="empty-message">
                  Không tìm thấy đặt chỗ phù hợp.
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>

      <div class="pagination">
        <span class="total">
          {{ filteredBookings.length }} đặt chỗ
        </span>

        <div class="page-controls">
          <button
            type="button"
            (click)="changePage(currentPage - 1)"
            [disabled]="currentPage === 1"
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
            (click)="changePage(currentPage + 1)"
            [disabled]="currentPage === totalPages"
          >
            ›
          </button>
        </div>
      </div>

      @if (selectedBooking) {
        <div class="modal-overlay" (click)="selectedBooking = null">
          <div class="detail-modal" (click)="$event.stopPropagation()">
            <div class="modal-header">
              <h2>Thông tin đặt chỗ</h2>
              <button
                type="button"
                class="close-button"
                (click)="selectedBooking = null"
              >
                ×
              </button>
            </div>

            <div class="detail-row">
              <span>Mã đặt chỗ</span>
              <strong>{{ selectedBooking.code }}</strong>
            </div>

            <div class="detail-row">
              <span>Khách hàng</span>
              <strong>{{ selectedBooking.customer }}</strong>
            </div>

            <div class="detail-row">
              <span>Slot</span>
              <strong>{{ selectedBooking.slot }}</strong>
            </div>

            <div class="detail-row">
              <span>Thời gian đến</span>
              <strong>{{ selectedBooking.arrival }}</strong>
            </div>

            <div class="detail-row">
              <span>Trạng thái</span>
              <strong>{{ selectedBooking.status }}</strong>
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

    .bookings-page {
      padding: 28px 24px 40px;
      color: #263445;
    }

    h1 {
      margin: 0 0 22px;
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

    .date-filter {
      position: relative;
    }

    .filter-button,
    .status-filter {
      height: 43px;
      padding: 0 13px;
      border: none;
      border-radius: 6px;
      background: #354555;
      color: #fff;
      font-size: 12px;
      white-space: nowrap;
    }

    .filter-button {
      cursor: pointer;
    }

    .filter-button i {
      margin-right: 6px;
    }

    .status-filter {
      min-width: 145px;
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
    }

    .status {
      font-size: 12px;
      white-space: nowrap;
    }

    .status.booked {
      color: #28734f;
    }

    .status.waiting {
      color: #b7791f;
    }

    .status.cancelled {
      color: #b34b4b;
    }

    .status.checked {
      color: #3472a5;
    }

    .more-button {
      padding: 0 8px;
      border: none;
      background: transparent;
      color: #596572;
      font-size: 16px;
      cursor: pointer;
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
      color: #89929b;
      font-size: 12px;
    }

    .page-controls {
      display: flex;
      align-items: center;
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
      width: min(420px, 100%);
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
      font-size: 12px;
    }

    .detail-row span {
      color: #89929b;
    }

    .detail-row strong {
      text-align: right;
    }

    @media (max-width: 760px) {
      .bookings-page {
        padding: 20px 14px;
      }

      .toolbar {
        align-items: stretch;
        flex-direction: column;
      }

      .status-filter {
        width: 100%;
      }

      .date-filter,
      .filter-button {
        width: 100%;
      }

      .date-popover {
        left: 0;
        right: auto;
      }
    }
  `]
})
export class BookingsComponent {
  searchText = '';
  selectedStatus = '';
  fromDate = '';
  toDate = '';
  showDateFilter = false;
  currentPage = 1;
  pageSize = 5;

  selectedBooking: AdminBooking | null = null;

  bookings: AdminBooking[] = [
    {
      code: 'BK001',
      customer: 'Nguyễn Văn A',
      slot: 'A12',
      arrival: '24/04 10:30',
      arrivalDate: '2025-04-24',
      status: 'Đã đặt'
    },
    {
      code: 'BK002',
      customer: 'Trần Thị B',
      slot: 'B03',
      arrival: '24/04 11:00',
      arrivalDate: '2025-04-24',
      status: 'Chờ check-in'
    },
    {
      code: 'BK003',
      customer: 'Lê Văn C',
      slot: 'C07',
      arrival: '24/04 11:30',
      arrivalDate: '2025-04-24',
      status: 'Đã hủy'
    },
    {
      code: 'BK004',
      customer: 'Phạm Thị D',
      slot: 'A18',
      arrival: '24/04 12:00',
      arrivalDate: '2025-04-24',
      status: 'Đã đặt'
    },
    {
      code: 'BK005',
      customer: 'Hoàng Văn E',
      slot: 'B05',
      arrival: '24/04 13:00',
      arrivalDate: '2025-04-24',
      status: 'Đã check-in'
    }
  ];

  get filteredBookings(): AdminBooking[] {
    const keyword = this.searchText.trim().toLowerCase();

    return this.bookings.filter(booking => {
      const matchesKeyword =
        !keyword ||
        booking.code.toLowerCase().includes(keyword) ||
        booking.customer.toLowerCase().includes(keyword) ||
        booking.slot.toLowerCase().includes(keyword);

      const matchesStatus =
        !this.selectedStatus ||
        booking.status === this.selectedStatus;

      const matchesFromDate =
        !this.fromDate || booking.arrivalDate >= this.fromDate;

      const matchesToDate =
        !this.toDate || booking.arrivalDate <= this.toDate;

      return (
        matchesKeyword &&
        matchesStatus &&
        matchesFromDate &&
        matchesToDate
      );
    });
  }

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.filteredBookings.length / this.pageSize));
  }

  get pages(): number[] {
    return Array.from(
      { length: this.totalPages },
      (_, index) => index + 1
    );
  }

  get paginatedBookings(): AdminBooking[] {
    const start = (this.currentPage - 1) * this.pageSize;

    return this.filteredBookings.slice(
      start,
      start + this.pageSize
    );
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
    if (page < 1 || page > this.totalPages) return;
    this.currentPage = page;
  }

  clearDates(): void {
    this.fromDate = '';
    this.toDate = '';
    this.showDateFilter = false;
    this.currentPage = 1;
  }

  viewBooking(booking: AdminBooking): void {
    this.selectedBooking = booking;
  }
}
