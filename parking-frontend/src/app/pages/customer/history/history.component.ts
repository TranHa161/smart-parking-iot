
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
          <div class="eyebrow">PARKSMART</div>

          <h1>Lịch sử đặt chỗ</h1>

          <p class="page-description">
            Quản lý và theo dõi các phiên gửi xe của bạn.
          </p>
        </div>

        <a class="primary-button" routerLink="/booking">
          <i class="pi pi-plus"></i>
          Đặt chỗ mới
        </a>

      </div>

      <!-- REALTIME STATUS -->

      <div class="realtime-bar">

        <div class="realtime-status">

          <span
            class="realtime-dot"
            [class.online]="
              websocketService.status() === 'CONNECTED'
            "
          ></span>

          <strong>{{ realtimeLabel }}</strong>

        </div>

        @if (lastUpdated()) {
          <span>
            Đồng bộ: {{ formatDate(lastUpdated()) }}
          </span>
        }

        <button
          type="button"
          class="refresh-button"
          [disabled]="loading()"
          (click)="loadHistory()"
        >
          <i
            class="pi pi-refresh"
            [class.pi-spin]="loading()"
          ></i>

          Làm mới
        </button>

      </div>

      @if (websocketService.status() !== 'CONNECTED') {

        <div class="warning-box">

          <i class="pi pi-info-circle"></i>

          Realtime chưa kết nối.
          Hệ thống sẽ định kỳ cập nhật qua HTTP.

        </div>

      }

      @if (error()) {

        <div class="error-box">

          <i class="pi pi-exclamation-circle"></i>

          {{ error() }}

          @if (history().length > 0) {
            <p>
              Dữ liệu bên dưới có thể chưa được cập nhật.
            </p>
          }

        </div>

      }

      <!-- SUMMARY CARDS -->

      <div class="stats-grid">

        <article class="stat-card">

          <div class="stat-icon blue">
            <i class="pi pi-calendar"></i>
          </div>

          <div>
            <span>Đặt chỗ đã tải</span>
            <strong>
              {{ historyLoaded() ? history().length : '—' }}
            </strong>
          </div>

        </article>

        <article class="stat-card">

          <div class="stat-icon orange">
            <i class="pi pi-clock"></i>
          </div>

          <div>
            <span>Đang hoạt động</span>
            <strong>
              {{ historyLoaded() ? activeCount() : '—' }}
            </strong>
          </div>

        </article>

        <article class="stat-card">

          <div class="stat-icon green">
            <i class="pi pi-check-circle"></i>
          </div>

          <div>
            <span>Đã hoàn thành</span>
            <strong>
              {{ historyLoaded() ? completedCount() : '—' }}
            </strong>
          </div>

        </article>

        <article class="stat-card">

          <div class="stat-icon gray">
            <i class="pi pi-times-circle"></i>
          </div>

          <div>
            <span>Đã hủy / hết hạn</span>
            <strong>
              {{ historyLoaded() ? closedCount() : '—' }}
            </strong>
          </div>

        </article>

      </div>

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
              placeholder="Tìm mã đặt chỗ, slot, biển số..."
              aria-label="Tìm kiếm đặt chỗ"
              [ngModel]="searchText()"
              (ngModelChange)="onSearch($event)"
            />

          </div>

          <select
            class="filter-select"
            aria-label="Lọc trạng thái"
            [ngModel]="selectedStatus()"
            (ngModelChange)="changeStatus($event)"
          >
            <option value="">Tất cả trạng thái</option>
            <option value="PENDING">Đang giữ chỗ</option>
            <option value="VERIFIED">Đã xác minh QR</option>
            <option value="PARKING">Đang gửi xe</option>
            <option value="PAYMENT_PENDING">Chờ thanh toán</option>
            <option value="PAID">Đã thanh toán</option>
            <option value="EXITED">Đã hoàn thành</option>
            <option value="EXPIRED">Hết hạn</option>
            <option value="CANCELLED">Đã hủy</option>
          </select>

          @if (searchText() || selectedStatus()) {

            <button
              type="button"
              class="clear-button"
              (click)="clearFilters()"
            >
              <i class="pi pi-filter-slash"></i>
              Xóa bộ lọc
            </button>

          }

        </div>

        <!-- LOADING -->

        @if (loading()) {

          <div class="loading-message">
            <i class="pi pi-spinner pi-spin"></i>
            Đang cập nhật lịch sử đặt chỗ...
          </div>

        }

        <!-- HISTORY TABLE -->

        @if (historyLoaded()) {

          <div class="table-wrapper">

            <table>

              <thead>
                <tr>
                  <th>Mã đặt chỗ</th>
                  <th>Thời gian đặt</th>
                  <th>Slot</th>
                  <th>Biển số xe</th>
                  <th>Thời gian vào</th>
                  <th>Thời gian ra</th>
                  <th>Phí ghi nhận</th>
                  <th>Trạng thái</th>
                  <th>Chi tiết</th>
                </tr>
              </thead>

              <tbody>

                @for (
                  item of paginatedHistory();
                  track item.id
                ) {

                  <tr>

                    <td class="booking-code-cell">
                      BK-{{ item.id }}
                    </td>

                    <td>
                      {{ formatDate(item.created_at) }}
                    </td>

                    <td>
                      <span class="slot-code">
                        {{
                          item.slot_code ||
                          ('Slot ' + item.slot_id)
                        }}
                      </span>
                    </td>

                    <td>
                      {{ item.license_plate || '—' }}
                    </td>

                    <td>
                      {{ formatDate(item.time_in) }}
                    </td>

                    <td>
                      {{ formatDate(item.time_out) }}
                    </td>

                    <td class="fee-cell">
                      {{ formatCurrency(item.total_fee) }}
                    </td>

                    <td>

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

                    <td>

                      <button
                        type="button"
                        class="detail-button"
                        (click)="viewBooking(item)"
                      >

                        <i
                          class="pi"
                          [class.pi-qrcode]="
                            item.status === 'PENDING'
                          "
                          [class.pi-eye]="
                            item.status !== 'PENDING'
                          "
                        ></i>

                        {{
                          item.status === 'PENDING'
                            ? 'Chi tiết / QR'
                            : 'Xem chi tiết'
                        }}

                      </button>

                    </td>

                  </tr>

                } @empty {

                  <tr>
                    <td colspan="9">

                      <div class="empty-state">

                        <i class="pi pi-calendar-times"></i>

                        <h3>Không có kết quả</h3>

                        <p>
                          {{
                            history().length === 0
                              ? 'Bạn chưa có thông tin đặt chỗ.'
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
              Hiển thị {{ rangeStart() }}–{{ rangeEnd() }}
              / {{ filteredHistory().length }} kết quả
            </span>

            <div class="pagination">

              <select
                aria-label="Số dòng mỗi trang"
                [ngModel]="pageSize()"
                (ngModelChange)="changePageSize($event)"
              >
                <option [ngValue]="5">5 dòng</option>
                <option [ngValue]="10">10 dòng</option>
                <option [ngValue]="20">20 dòng</option>
              </select>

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

      <!-- API LIMIT NOTE -->

      <div class="history-note">

        <i class="pi pi-info-circle"></i>

        Thống kê, tìm kiếm và phân trang dựa trên
        danh sách đặt chỗ mà Backend trả về.

      </div>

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

    .eyebrow {
      color: #287d72;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 1.5px;
      margin-bottom: 8px;
    }

    h1 {
      font-size: 26px;
      font-weight: 700;
      margin: 0 0 8px;
    }

    .page-description {
      color: #64748b;
      font-size: 13px;
      margin: 0;
    }

    .primary-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      border: none;
      border-radius: 7px;
      padding: 12px 18px;
      background: #287d72;
      color: white;
      text-decoration: none;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }

    .primary-button:hover {
      background: #20665d;
    }

    .realtime-bar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px 20px;
      padding: 12px 16px;
      margin-bottom: 20px;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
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
      background: #d97706;
    }

    .realtime-dot.online {
      background: #16a34a;
      box-shadow: 0 0 0 4px #dcfce7;
    }

    .refresh-button {
      margin-left: auto;
      display: flex;
      align-items: center;
      gap: 7px;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      background: white;
      padding: 8px 12px;
      color: #475569;
      cursor: pointer;
      font-size: 12px;
    }

    button:disabled {
      opacity: .45;
      cursor: not-allowed;
    }

    .warning-box,
    .error-box {
      padding: 14px 16px;
      margin-bottom: 20px;
      border-radius: 8px;
      font-size: 13px;
      line-height: 1.6;
    }

    .warning-box {
      background: #fffbeb;
      border: 1px solid #fde68a;
      color: #92400e;
    }

    .error-box {
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #b91c1c;
    }

    .error-box p {
      margin: 8px 0 0;
    }

    .stats-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 16px;
      margin-bottom: 24px;
    }

    .stat-card {
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 20px;
      background: white;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
    }

    .stat-icon {
      display: grid;
      place-items: center;
      flex-shrink: 0;
      width: 46px;
      height: 46px;
      border-radius: 10px;
      font-size: 20px;
    }

    .stat-icon.blue {
      background: #eff6ff;
      color: #2563eb;
    }

    .stat-icon.orange {
      background: #fff7ed;
      color: #ea580c;
    }

    .stat-icon.green {
      background: #f0fdf4;
      color: #16a34a;
    }

    .stat-icon.gray {
      background: #f1f5f9;
      color: #64748b;
    }

    .stat-card span {
      display: block;
      color: #64748b;
      font-size: 12px;
      margin-bottom: 6px;
    }

    .stat-card strong {
      font-size: 25px;
      font-weight: 700;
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
      font-size: 13px;
      white-space: nowrap;
    }

    .history-tabs button.active {
      color: #287d72;
      border-bottom-color: #287d72;
      font-weight: 600;
    }

    .tab-count {
      padding: 3px 7px;
      border-radius: 10px;
      background: #e8f5f1;
      color: #287d72;
      font-size: 10px;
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
      height: 42px;
      display: flex;
      align-items: center;
      gap: 10px;
      border: 1px solid #dce1e7;
      border-radius: 7px;
      padding: 0 13px;
    }

    .search-box i {
      color: #94a3b8;
      font-size: 14px;
    }

    .search-box input {
      width: 100%;
      height: 100%;
      border: none;
      outline: none;
      font-size: 13px;
      background: transparent;
    }

    .filter-select,
    .pagination select {
      padding: 10px 12px;
      border: 1px solid #dce1e7;
      border-radius: 7px;
      background: white;
      color: #475569;
      font-size: 12px;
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
      font-size: 12px;
      cursor: pointer;
    }

    .loading-message {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 12px 20px;
      color: #64748b;
      background: #f8fafc;
      font-size: 12px;
    }

    .table-wrapper {
      width: 100%;
      overflow-x: auto;
    }

    table {
      width: 100%;
      min-width: 1080px;
      border-collapse: collapse;
      font-size: 12px;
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

    .booking-code-cell {
      color: #287d72;
      font-weight: 600;
    }

    .slot-code {
      display: inline-block;
      padding: 5px 8px;
      background: #f1f5f9;
      border-radius: 5px;
      font-weight: 600;
    }

    .fee-cell {
      font-weight: 600;
    }

    .status-badge {
      display: inline-block;
      padding: 6px 9px;
      border-radius: 5px;
      font-size: 11px;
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
      color: #287d72;
      cursor: pointer;
      font-size: 11px;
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
      color: #94a3b8;
      text-align: center;
      white-space: normal;
    }

    .empty-state > i {
      font-size: 42px;
    }

    .empty-state h3 {
      color: #475569;
      margin: 0;
      font-size: 16px;
    }

    .empty-state p {
      margin: 0 0 8px;
      font-size: 13px;
    }

    .table-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 16px;
      padding: 16px 20px;
      font-size: 12px;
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
      width: 32px;
      height: 32px;
      border: 1px solid #e2e8f0;
      border-radius: 5px;
      background: white;
      color: #475569;
      cursor: pointer;
      font-size: 12px;
    }

    .history-note {
      display: flex;
      align-items: center;
      gap: 8px;
      color: #94a3b8;
      font-size: 12px;
      line-height: 1.6;
      margin-top: 18px;
    }

    @media (max-width: 1100px) {
      .stats-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }

    @media (max-width: 600px) {

      .history-page {
        padding: 22px 16px;
      }

      h1 {
        font-size: 21px;
      }

      .stats-grid {
        gap: 10px;
      }

      .stat-card {
        padding: 14px;
        gap: 10px;
      }

      .stat-icon {
        width: 35px;
        height: 35px;
        font-size: 16px;
      }

      .stat-card strong {
        font-size: 21px;
      }

      .refresh-button {
        margin-left: 0;
      }

      .toolbar {
        align-items: stretch;
      }

      .search-box,
      .filter-select {
        width: 100%;
      }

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

  readonly lastUpdated = signal<string | null>(null);

  readonly activeTab = signal<HistoryTab>('ALL');

  readonly searchText = signal('');

  readonly selectedStatus = signal('');

  readonly currentPage = signal(1);

  readonly pageSize = signal(5);

  // ==========================
  // STATISTICS
  // ==========================

  readonly activeCount = computed(() =>

    this.history().filter(
      item => this.isActiveBooking(item)
    ).length

  );

  readonly completedCount = computed(() =>

    this.history().filter(
      item => item.session_status === 'EXITED'
    ).length

  );

  readonly closedCount = computed(() =>

    this.history().filter(item =>

      item.status === 'CANCELLED' ||

      item.status === 'EXPIRED' ||

      item.session_status === 'CANCELLED'

    ).length

  );

  // ==========================
  // FILTERED HISTORY
  // ==========================

  readonly filteredHistory = computed(() => {

    const keyword =
      this.searchText().trim().toLowerCase();

    const tab = this.activeTab();

    const status = this.selectedStatus();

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

        if (status && displayStatus !== status) {

          return false;

        }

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

        (this.parseDate(b.created_at) || 0) -

        (this.parseDate(a.created_at) || 0)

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

  readonly rangeStart = computed(() =>

    this.filteredHistory().length === 0

      ? 0

      : (this.currentPage() - 1) * this.pageSize() + 1

  );

  readonly rangeEnd = computed(() =>

    Math.min(

      this.currentPage() * this.pageSize(),

      this.filteredHistory().length

    )

  );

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

          this.lastUpdated.set(

            new Date().toISOString()

          );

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

            this.lastUpdated.set(null);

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

        if (!this.loading()) {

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
        return 'Đang kết nối';

      case 'RECONNECTING':
        return 'Đang kết nối lại';

      default:
        return 'Realtime chưa kết nối';

    }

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

    this.selectedStatus.set('');

    this.currentPage.set(1);

  }

  changeStatus(status: string): void {

    this.selectedStatus.set(status);

    this.currentPage.set(1);

  }

  clearFilters(): void {

    this.searchText.set('');

    this.selectedStatus.set('');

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

  changePageSize(size: number): void {

    if (![5, 10, 20].includes(size)) return;

    this.pageSize.set(size);

    this.currentPage.set(1);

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

  private parseDate(value?: string | null): number {

    if (!value) return NaN;

    const normalized =

      /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)

        ? value

        : value + 'Z';

    return new Date(normalized).getTime();

  }

  formatDate(value?: string | null): string {

    const timestamp = this.parseDate(value);

    if (!Number.isFinite(timestamp)) {

      return '—';

    }

    return new Date(timestamp).toLocaleString(

      'vi-VN',

      {

        timeZone: 'Asia/Ho_Chi_Minh'

      }

    );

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

  private getErrorMessage(err: any): string {

    if (err?.status === 0) {

      return 'Không thể kết nối Backend.';

    }

    if (err?.name === 'TimeoutError') {

      return 'Backend phản hồi quá thời gian chờ.';

    }

    if (err?.status === 401) {

      return 'Phiên đăng nhập không còn hợp lệ.';

    }

    if (err?.status === 403) {

      return 'Bạn không có quyền xem lịch sử đặt chỗ.';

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

    return 'Không thể tải lịch sử đặt chỗ.';

  }

}
