
import {
  Component,
  OnInit,
  signal,
  computed
} from '@angular/core';

import { FormsModule } from '@angular/forms';

import {
  forkJoin,
  finalize,
  catchError,
  of
} from 'rxjs';

import {
  ReportService
} from '../../../../services/report.service';

import {
  RevenueGroup,
  RevenuePoint,
  ReportSummary
} from '../../../../models/report.models';

@Component({
  selector: 'app-revenue-report',
  standalone: true,
  imports: [FormsModule],

  template: `
    <div class="revenue-report">

      <!-- FILTER -->

      <div class="report-toolbar">

        <label>
          Khoảng thời gian

          <select
            [(ngModel)]="days"
            [disabled]="loading()"
            (ngModelChange)="loadReport()"
          >
            <option [ngValue]="7">7 ngày</option>
            <option [ngValue]="30">30 ngày</option>
            <option [ngValue]="90">90 ngày</option>
          </select>
        </label>

        <label>
          Nhóm dữ liệu

          <select
            [(ngModel)]="group"
            [disabled]="loading()"
            (ngModelChange)="loadReport()"
          >
            <option value="day">Theo ngày</option>
            <option value="week">Theo tuần</option>
            <option value="month">Theo tháng</option>
          </select>
        </label>

        <button
          type="button"
          class="refresh-button"
          [disabled]="loading()"
          (click)="loadReport()"
        >
          <i class="pi pi-refresh"></i>
          Làm mới
        </button>

      </div>

      @if (loading()) {
        <p class="helper-text">
          Đang tải báo cáo doanh thu...
        </p>
      }

      @if (errorMessage()) {
        <p class="error-message">
          {{ errorMessage() }}
        </p>
      }

      <!-- STATISTICS -->

      <div class="report-stats">

        <div class="stat-card">

          <span>Tổng doanh thu trong kỳ</span>

          <strong>
            {{
              revenueLoaded()
                ? formatCurrency(totalRevenue())
                : '—'
            }}
          </strong>

          <small>{{ days }} ngày gần nhất</small>

        </div>

        <div class="stat-card">

          <span>Lượt đã thanh toán</span>

          <strong>
            {{
              revenueLoaded()
                ? totalSessions()
                : '—'
            }}
          </strong>

          <small>Trong kỳ báo cáo</small>

        </div>

        <div class="stat-card">

          <span>Doanh thu trung bình / lượt</span>

          <strong>
            {{
              revenueLoaded()
                ? formatCurrency(averageRevenue())
                : '—'
            }}
          </strong>

          <small>Doanh thu chia số lượt</small>

        </div>

        <div class="stat-card">

          <span>Doanh thu hôm nay</span>

          <strong>
            {{
              summary()
                ? formatCurrency(summary()!.today_revenue)
                : '—'
            }}
          </strong>

          <small>Theo thống kê Backend</small>

        </div>

      </div>

      <!-- CHART -->

      <section class="report-panel">

        <h2>Biểu đồ doanh thu</h2>

        <p class="helper-text">
          Thống kê {{ groupLabel }}
        </p>

        @if (revenue().length > 0) {

          <div class="chart-scroll">

            <div
              class="chart"
              [style.min-width.px]="chartWidth()"
            >

              @for (item of revenue(); track item.period) {

                <div class="chart-column">

                  <div class="bar-wrapper">

                    <div
                      class="bar"
                      [style.height.%]="getBarHeight(item.revenue)"
                      [title]="item.label + ': ' + formatCurrency(item.revenue)"
                    ></div>

                  </div>

                  <span>{{ item.label }}</span>

                </div>

              }

            </div>

          </div>

        } @else {

          <p class="empty-text">
            {{
              loading()
                ? 'Đang tải dữ liệu...'
                : revenueLoaded()
                  ? 'Chưa có dữ liệu doanh thu.'
                  : 'Chưa tải được dữ liệu doanh thu.'
            }}
          </p>

        }

      </section>

      <!-- TABLE -->

      <section class="report-panel">

        <h2>Chi tiết doanh thu</h2>

        <div class="table-wrapper">

          <table>

            <thead>
              <tr>
                <th>Thời gian</th>
                <th>Lượt thanh toán</th>
                <th>Doanh thu</th>
              </tr>
            </thead>

            <tbody>

              @for (item of revenue(); track item.period) {

                <tr>
                  <td>{{ item.label }}</td>
                  <td>{{ item.sessions }}</td>
                  <td>
                    <strong>
                      {{ formatCurrency(item.revenue) }}
                    </strong>
                  </td>
                </tr>

              } @empty {

                <tr>
                  <td colspan="3" class="empty-text">
                    Không có dữ liệu hiển thị.
                  </td>
                </tr>

              }

            </tbody>

            @if (revenueLoaded()) {

              <tfoot>

                <tr>
                  <td>Tổng cộng</td>
                  <td>{{ totalSessions() }}</td>
                  <td>{{ formatCurrency(totalRevenue()) }}</td>
                </tr>

              </tfoot>

            }

          </table>

        </div>

      </section>

    </div>
  `,

  styles: [`
    :host {
      display: block;
    }

    .revenue-report {
      display: grid;
      gap: 20px;
    }

    .report-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: end;
      gap: 14px;
    }

    .report-toolbar label {
      display: grid;
      gap: 8px;
      color: #64748b;
      font-size: 12px;
    }

    select,
    .refresh-button {
      min-height: 38px;
      padding: 9px 14px;
      border: 1px solid #dfe4e9;
      border-radius: 6px;
      background: white;
      color: #354555;
      font: inherit;
    }

    .refresh-button {
      cursor: pointer;
      font-size: 13px;
    }

    button:disabled,
    select:disabled {
      opacity: .5;
      cursor: not-allowed;
    }

    .report-stats {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 16px;
    }

    .stat-card,
    .report-panel {
      background: white;
      border: 1px solid #e8ebef;
      border-radius: 9px;
      padding: 20px;
      min-width: 0;
    }

    .stat-card {
      display: grid;
      gap: 12px;
    }

    .stat-card span {
      color: #64748b;
      font-size: 12px;
    }

    .stat-card strong {
      font-size: 24px;
      color: #263445;
      overflow-wrap: anywhere;
    }

    .stat-card small {
      color: #94a3b8;
      font-size: 11px;
    }

    h2 {
      font-size: 16px;
      color: #263445;
      margin: 0 0 12px;
    }

    .helper-text {
      color: #94a3b8;
      font-size: 12px;
      margin: 0;
    }

    .chart-scroll {
      overflow-x: auto;
      margin-top: 20px;
    }

    .chart {
      height: 240px;
      display: flex;
      gap: 10px;
      align-items: end;
      border-bottom: 1px solid #e8ebef;
    }

    .chart-column {
      flex: 1;
      min-width: 48px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
      font-size: 10px;
      color: #64748b;
    }

    .bar-wrapper {
      height: 200px;
      width: 100%;
      display: flex;
      align-items: end;
      justify-content: center;
    }

    .bar {
      width: 65%;
      max-width: 40px;
      background: #71859b;
      border-radius: 4px 4px 0 0;
      transition: height .25s ease;
    }

    .chart-column span {
      white-space: nowrap;
    }

    .table-wrapper {
      overflow-x: auto;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }

    th,
    td {
      padding: 14px;
      text-align: left;
      border-bottom: 1px solid #edf0f3;
    }

    th {
      color: #64748b;
      background: #f8fafc;
    }

    th:not(:first-child),
    td:not(:first-child) {
      text-align: right;
    }

    tfoot {
      font-weight: 700;
      background: #f1f5f9;
    }

    .empty-text {
      text-align: center;
      padding: 25px;
      color: #94a3b8;
      font-size: 13px;
    }

    .error-message {
      padding: 12px;
      border-radius: 6px;
      background: #fee2e2;
      color: #b91c1c;
      font-size: 13px;
      white-space: pre-line;
    }

    @media(max-width: 1000px) {
      .report-stats {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }

    @media(max-width: 560px) {
      .stat-card {
        padding: 14px;
      }

      .stat-card strong {
        font-size: 18px;
      }
    }
  `]
})
export class RevenueReportComponent implements OnInit {

  // ==========================
  // STATE
  // ==========================

  readonly revenue = signal<RevenuePoint[]>([]);

  readonly summary = signal<ReportSummary | null>(null);

  readonly loading = signal(false);

  readonly revenueLoaded = signal(false);

  readonly errorMessage = signal('');

  days = 7;

  group: RevenueGroup = 'day';

  // ==========================
  // COMPUTED
  // ==========================

  readonly totalRevenue = computed(() =>
    this.revenue().reduce(
      (total, item) => total + item.revenue,
      0
    )
  );

  readonly totalSessions = computed(() =>
    this.revenue().reduce(
      (total, item) => total + item.sessions,
      0
    )
  );

  readonly averageRevenue = computed(() => {

    const sessions = this.totalSessions();

    if (sessions === 0) return 0;

    return Math.round(
      this.totalRevenue() / sessions
    );
  });

  readonly maxRevenue = computed(() =>
    Math.max(
      1,
      ...this.revenue().map(item => item.revenue)
    )
  );

  readonly chartWidth = computed(() =>
    Math.max(320, this.revenue().length * 65)
  );

  constructor(
    private reportService: ReportService
  ) {}

  ngOnInit(): void {
    this.loadReport();
  }

  // ==========================
  // LOAD REPORT
  // ==========================

  loadReport(): void {

    if (this.loading()) return;

    this.loading.set(true);
    this.errorMessage.set('');

    this.revenue.set([]);
    this.summary.set(null);
    this.revenueLoaded.set(false);

    forkJoin({

      revenue: this.reportService
        .getRevenue(this.days, this.group)
        .pipe(
          catchError(err => {

            this.appendError('Doanh thu', err);

            return of(null);
          })
        ),

      summary: this.reportService
        .getSummary()
        .pipe(
          catchError(err => {

            this.appendError('Tổng quan', err);

            return of(null);
          })
        )

    })
    .pipe(
      finalize(() => this.loading.set(false))
    )
    .subscribe({

      next: result => {

        if (result.revenue !== null) {

          this.revenue.set(result.revenue);

          this.revenueLoaded.set(true);
        }

        this.summary.set(result.summary);
      },

      error: err => {
        this.appendError('Báo cáo', err);
      }

    });
  }

  // ==========================
  // DISPLAY
  // ==========================

  get groupLabel(): string {

    switch (this.group) {

      case 'week':
        return 'theo tuần';

      case 'month':
        return 'theo tháng';

      default:
        return 'theo ngày';
    }
  }

  getBarHeight(value: number): number {

    return Math.max(
      0,
      value / this.maxRevenue() * 100
    );
  }

  formatCurrency(value: number): string {

    return new Intl.NumberFormat('vi-VN', {
      style: 'currency',
      currency: 'VND'
    }).format(value);
  }

  // ==========================
  // ERROR HANDLING
  // ==========================

  private appendError(
    section: string,
    err: unknown
  ): void {
    const httpErr = err as {
      status?: number;
      error?: { detail?: unknown };
    };

    let message = 'Không tải được dữ liệu.';

    if (httpErr?.status === 0) {

      message = 'Không thể kết nối Backend.';

    } else if (httpErr?.status === 401) {

      message = 'Phiên đăng nhập không hợp lệ.';

    } else if (httpErr?.status === 403) {

      message = 'Bạn không có quyền xem báo cáo.';

    } else if (
      typeof httpErr?.error?.detail === 'string'
    ) {

      message = httpErr.error.detail;
    }

    this.errorMessage.update(current =>
      current
        ? current + '\n' + section + ': ' + message
        : section + ': ' + message
    );
  }
}
