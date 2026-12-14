
import {
  Component,
  OnInit,
  DestroyRef,
  inject,
  signal,
  computed
} from '@angular/core';

import { RouterLink } from '@angular/router';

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

import { ReportService } from '../../../services/report.service';
import { GateService } from '../../../services/gate.service';
import { SlotService } from '../../../services/slot.service';
import { WebsocketService } from '../../../services/websocket.service';

import {
  ReportSummary,
  RevenuePoint,
  TrafficPoint,
  GateEvent
} from '../../../models/report.models';

import {
  GatewayStatus
} from '../../../models/gate.models';

import { SlotStatus } from '../../../models/parking.models';
import { SlotUpdatedData } from '../../../models/websocket.models';
import { formatVnDate } from '../../../shared/date.util';

@Component({
  selector: 'app-admin-dashboard',
  standalone: true,
  imports: [RouterLink],

  template: `
    <div class="dashboard">

      <!-- PAGE HEADING -->

      <div class="page-heading">

        <div>
          <h1>Tổng quan</h1>
          </div>

        <button
          class="date-button"
          type="button"
          [disabled]="loading()"
          (click)="loadDashboard()"
        >
          <i class="pi pi-refresh"></i>
          {{ loading() ? 'Đang tải...' : 'Làm mới' }}
        </button>

      </div>

      @if (errorMessage()) {
        <p class="error-message">
          {{ errorMessage() }}
        </p>
      }

      

      @if (websocketService.status() !== 'CONNECTED' && websocketService.status() !== 'CONNECTING') {
        <p class="realtime-warning">Mất kết nối trực tiếp, số liệu có thể đã cũ.</p>
      }

      

      <!-- SLOT STATISTICS -->

      

      <!-- BUSINESS STATISTICS -->

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-icon green"><i class="pi pi-car"></i></div>
          <span>Chỗ trống</span>
          <strong>{{ summary() ? summary()!.available_slots + '/' + summary()!.total_slots : '—' }}</strong>
        </div>

        <div class="stat-card">
          <div class="stat-icon blue"><i class="pi pi-wallet"></i></div>
          <span>Doanh thu hôm nay</span>
          <strong class="money-value">{{ summary() ? formatCurrency(summary()!.today_revenue) : '—' }}</strong>
        </div>

        <div class="stat-card">
          <div class="stat-icon purple"><i class="pi pi-calendar"></i></div>
          <span>Tổng lượt đặt chỗ</span>
          <strong>{{ summary()?.total_bookings ?? '—' }}</strong>
          @if (summary()) {
            <small>{{ summary()!.no_show_rate }}% không đến</small>
          }
        </div>

        <div class="stat-card">
          <div class="stat-icon orange"><i class="pi pi-clock"></i></div>
          <span>Thời gian gửi trung bình</span>
          <strong>{{ summary() ? summary()!.avg_parking_minutes + ' phút' : '—' }}</strong>
        </div>
      </div>

      <div class="dashboard-grid">

        <!-- TRAFFIC CHART -->

        <section class="dashboard-panel traffic-panel">

          <div class="panel-heading">

            <div>
              <h2>Lượt xe vào theo giờ</h2>
            </div>

            <span class="panel-tag">Hôm nay</span>

          </div>

          @if (traffic().length > 0) {

            <div class="chart-summary">
              Tổng lượt vào:
              <strong>{{ totalEntries() }}</strong>
            </div>

            <div class="chart-scroll">

              <div class="chart traffic-chart">

                @for (item of traffic(); track item.hour) {

                  <div class="chart-column">

                    <div class="bar-wrapper">

                      <div
                        class="bar"
                        [style.height.%]="getTrafficHeight(item.entries)"
                        [title]="item.label + ': ' + item.entries + ' lượt'"
                      >
                      </div>

                    </div>

                    <span>{{ item.hour }}h</span>

                  </div>

                }

              </div>

            </div>

          } @else {

            <p class="empty-text">
              {{
                loading()
                  ? 'Đang tải lưu lượng xe...'
                  : 'Không có dữ liệu lưu lượng xe.'
              }}
            </p>

          }

        </section>

        <!-- SLOT USAGE -->

        <section class="dashboard-panel usage-panel">

          <div class="panel-heading">

            <div>
              <h2>Chỗ đỗ hiện tại</h2>
            </div>

          </div>

          <div class="usage-number">
            {{ summary() ? occupancyRate() + '%' : '—' }}
          </div>

          <div class="usage-track">

            <div
              class="usage-progress"
              [style.width.%]="occupancyRate()"
            ></div>

            <div
              class="reserved-progress"
              [style.width.%]="reservedRate()"
            ></div>

          </div>

          <div class="usage-legend">

            <div>
              <span class="dot occupied"></span>
              Đang sử dụng
              <strong>
                {{ summary()?.occupied_slots ?? '—' }}
              </strong>
            </div>

            <div>
              <span class="dot reserved"></span>
              Đã giữ chỗ
              <strong>
                {{ summary()?.reserved_slots ?? '—' }}
              </strong>
            </div>

            <div>
              <span class="dot available"></span>
              Còn trống
              <strong>
                {{ summary()?.available_slots ?? '—' }}
              </strong>
            </div>

          </div>

        </section>

      </div>

      <div class="dashboard-grid">

        <!-- REVENUE -->

        <section class="dashboard-panel">

          <div class="panel-heading">

            <div>
              <h2>Doanh thu 7 ngày</h2>
            </div>

            <a
              class="panel-link"
              routerLink="/admin/revenue"
            >
              Chi tiết
            </a>

          </div>

          <div class="revenue-total">

            {{
              revenue().length
                ? formatCurrency(totalRevenue())
                : '—'
            }}

          </div>

          @if (revenue().length > 0) {

            <div class="chart">

              @for (item of revenue(); track item.period) {

                <div class="chart-column">

                  <div class="bar-wrapper">

                    <div
                      class="bar revenue-bar"
                      [style.height.%]="getRevenueHeight(item.revenue)"
                      [title]="item.label + ': ' + formatCurrency(item.revenue)"
                    ></div>

                  </div>

                  <span>{{ item.label }}</span>

                </div>

              }

            </div>

          } @else {

            <p class="empty-text">
              Không có dữ liệu doanh thu.
            </p>

          }

        </section>

        <!-- IOT STATUS -->

        <section class="dashboard-panel">

          <div class="panel-heading">

            <div>
              <h2>Thiết bị</h2>
            </div>

            <a
              class="panel-link"
              routerLink="/admin/parking-lots/iot"
            >
              Chi tiết
            </a>

          </div>

          <div class="device-row">

            <div>
              <strong>Máy chủ MQTT</strong>
            </div>

            <span
              class="device-status"
              [class.online]="gateway()?.mqtt_connected === true"
              [class.offline]="gateway()?.mqtt_connected === false"
            >
              {{
                gateway() === null
                  ? 'Chưa xác định'
                  : gateway()!.mqtt_connected
                    ? 'Đã kết nối'
                    : 'Mất kết nối'
              }}
            </span>

          </div>

          <div class="device-row">

            <div>
              <strong>Mạch ESP32</strong>
            </div>

            <span
              class="device-status"
              [class.online]="gateway()?.gateway_online === true"
              [class.offline]="gateway()?.gateway_online === false"
            >
              {{
                gateway() === null
                  ? 'Chưa xác định'
                  : gateway()!.gateway_online
                    ? 'Online'
                    : 'Offline'
              }}
            </span>

          </div>

          <div class="device-row">

            <div>
              <strong>Tín hiệu cuối</strong>
            </div>

            <small>
              {{ formatDate(gateway()?.gateway_last_seen) }}
            </small>

          </div>

        </section>

      </div>

      <!-- GATE EVENTS -->

      <section class="dashboard-panel alerts-panel">

        <div class="panel-heading">

          <div>
            <h2>Hoạt động gần đây</h2>
          </div>

          <a routerLink="/admin/parking-lots/iot">
            Xem tất cả
          </a>

        </div>

        @for (event of events(); track event.id) {

          <div class="alert-row">

            <i
              [class]="getEventIcon(event.event_type)"
            ></i>

            <div>

              <strong>
                {{ getEventLabel(event.event_type) }}
              </strong>

              <span>
                {{ event.actor_name || 'Hệ thống' }}

                @if (event.card_uid) {
                  · RFID: {{ event.card_uid }}
                }

                @if (event.gate) {
                  · Cổng {{ event.gate }}
                }

              </span>

              @if (event.detail) {
                <span>{{ event.detail }}</span>
              }

            </div>

            <small>
              {{ formatDate(event.created_at) }}
            </small>

          </div>

        } @empty {

          <p class="empty-text">
            Chưa có dữ liệu sự kiện cổng.
          </p>

        }

      </section>

    </div>
  `,

  styles: [`
    :host {
      display: block;
    }

    .dashboard {
      max-width: 1400px;
      margin: auto;
    }

    .page-heading {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 25px;
      gap: 15px;
    }

    h1 {
      font-size: 24px;
      margin: 0 0 7px;
      color: #263445;
    }

    h2 {
      font-size: 15px;
      margin: 0 0 6px;
      color: #263445;
    }

    p {
      margin: 0;
      color: #64748b;
      font-size: 14px;
    }

    .date-button {
      border: 1px solid #e3e7eb;
      background: white;
      padding: 10px 14px;
      border-radius: 7px;
      display: flex;
      gap: 9px;
      align-items: center;
      cursor: pointer;
      white-space: nowrap;
    }

    .date-button:disabled {
      opacity: .5;
      cursor: not-allowed;
    }

    .stats-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 16px;
      margin-bottom: 20px;
    }

    .stat-card,
    .dashboard-panel {
      background: white;
      border: 1px solid #e8ebef;
      border-radius: 9px;
      padding: 20px;
      min-width: 0;
    }

    .stat-card {
      display: grid;
      gap: 10px;
    }

    .stat-icon {
      width: 36px;
      height: 36px;
      border-radius: 8px;
      display: grid;
      place-items: center;
    }

    .blue {
      background: #eaf1fb;
      color: #4677bd;
    }

    .green {
      background: #e9f5ed;
      color: #3b9160;
    }

    .orange {
      background: #fff3e5;
      color: #d28a36;
    }

    .red {
      background: #fcecec;
      color: #c75b5b;
    }

    .purple {
      background: #f1ebfb;
      color: #8060bb;
    }

    .stat-card > span {
      color: #64748b;
      font-size: 14px;
    }

    .stat-card > strong {
      font-size: 27px;
      color: #263445;
    }

    .stat-card > .money-value {
      font-size: 22px;
      overflow-wrap: anywhere;
    }

    .stat-card > small {
      color: #64748b;
      font-size: 13px;
    }

    .dashboard-grid {
      display: grid;
      grid-template-columns: 1.6fr 1fr;
      gap: 16px;
      margin-bottom: 20px;
    }

    .panel-heading {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 24px;
      gap: 10px;
    }

    .panel-tag {
      background: #f2f4f6;
      padding: 6px 10px;
      border-radius: 5px;
      font-size: 13px;
      color: #657181;
      white-space: nowrap;
    }

    .chart-scroll {
      overflow-x: auto;
    }

    .chart {
      height: 210px;
      display: flex;
      align-items: end;
      justify-content: space-around;
      gap: 10px;
      border-bottom: 1px solid #e8ebef;
    }

    .traffic-chart {
      min-width: 480px;
      gap: 5px;
    }

    .chart-column {
      flex: 1;
      min-width: 0;
      height: 100%;
      display: flex;
      flex-direction: column;
      justify-content: end;
      align-items: center;
      gap: 9px;
      color: #64748b;
      font-size: 12px;
    }

    .bar-wrapper {
      height: 175px;
      width: 100%;
      display: flex;
      align-items: end;
      justify-content: center;
    }

    .bar {
      width: min(28px, 70%);
      background: #8797a9;
      border-radius: 4px 4px 0 0;
      min-height: 0;
      transition: height .25s ease;
    }

    .revenue-bar {
      background: #639b80;
    }

    .chart-summary {
      font-size: 14px;
      color: #64748b;
      margin-bottom: 10px;
    }

    .revenue-total {
      font-size: 26px;
      font-weight: 700;
      color: #263445;
      margin-bottom: 12px;
    }

    .usage-number {
      font-size: 38px;
      font-weight: 700;
      margin: 35px 0 18px;
      color: #263445;
    }

    .usage-track {
      height: 12px;
      background: #edf0f3;
      border-radius: 20px;
      overflow: hidden;
      display: flex;
    }

    .usage-progress {
      height: 100%;
      background: #71859b;
      transition: width .25s ease;
    }

    .reserved-progress {
      height: 100%;
      background: #d7a65b;
      transition: width .25s ease;
    }

    .usage-legend {
      display: grid;
      gap: 16px;
      margin-top: 28px;
    }

    .usage-legend > div {
      display: flex;
      align-items: center;
      gap: 9px;
      color: #64748b;
      font-size: 14px;
    }

    .usage-legend strong {
      margin-left: auto;
      color: #263445;
    }

    .dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
    }

    .occupied {
      background: #71859b;
    }

    .reserved {
      background: #d7a65b;
    }

    .available {
      background: #d8dfe6;
    }

    .device-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 17px 0;
      border-bottom: 1px solid #edf0f3;
    }

    .device-row strong {
      font-size: 14px;
      color: #263445;
    }

    .device-row p {
      margin-top: 5px;
    }

    .device-row small {
      font-size: 13px;
      color: #64748b;
    }

    .device-status {
      padding: 6px 9px;
      border-radius: 20px;
      font-size: 13px;
      background: #f1f5f9;
      color: #64748b;
      white-space: nowrap;
    }

    .device-status.online {
      background: #dcfce7;
      color: #15803d;
    }

    .device-status.offline {
      background: #fee2e2;
      color: #b91c1c;
    }

    .panel-link,
    .alerts-panel a {
      color: #536b83;
      font-size: 14px;
      text-decoration: none;
    }

    .alerts-panel .panel-heading {
      margin-bottom: 8px;
    }

    .alert-row {
      display: flex;
      align-items: center;
      gap: 13px;
      padding: 15px 0;
      border-top: 1px solid #f0f1f3;
    }

    .alert-row > i {
      color: #71859b;
      font-size: 17px;
    }

    .alert-row > div {
      display: grid;
      gap: 5px;
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
    }

    .alert-row strong {
      font-size: 14px;
      font-weight: 600;
    }

    .alert-row span,
    .alert-row small {
      font-size: 13px;
      color: #64748b;
    }

    .error-message {
      white-space: pre-line;
      background: #fee2e2;
      color: #b91c1c;
      padding: 12px;
      border-radius: 6px;
      margin-bottom: 15px;
    }

    .updated-text {
      margin-bottom: 16px;
    }

    .empty-text {
      padding: 25px 0;
      text-align: center;
      color: #64748b;
    }

    @media(max-width: 1000px) {
      .stats-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }

      .dashboard-grid {
        grid-template-columns: 1fr;
      }
    }

    @media(max-width: 560px) {
      .chart { gap: 4px; }
      .chart-column { font-size: 10px; }
      .stats-grid {
        gap: 9px;
      }

      .stat-card {
        padding: 13px;
      }

      .stat-card > strong {
        font-size: 22px;
      }

      .stat-card > .money-value {
        font-size: 18px;
      }

      .page-heading {
        align-items: start;
      }

      .alert-row {
        gap: 8px;
      }
    }

    .realtime-warning {
      padding: 12px;
      margin-bottom: 18px;
      border: 1px solid #fde68a;
      border-radius: 7px;
      background: #fffbeb;
      color: #92400e;
      font-size: 14px;
      line-height: 1.6;
    }

    .bar { background: var(--brand); }
    .panel-heading h2 { margin: 0; }
    .panel-link, .alerts-panel a { color: var(--brand); font-weight: 600; }
    .date-button { min-height: 44px; }
  `]
})

export class DashboardComponent implements OnInit {

  // ==========================
  // LIFECYCLE
  // ==========================

  private readonly destroyRef = inject(DestroyRef);

  private readonly refreshSubject = new Subject<void>();

  private readonly revenueRefreshSubject = new Subject<void>();

  private readonly activityRefreshSubject = new Subject<void>();

  private readonly slotStatusMap = new Map<number, SlotStatus>();

  private refreshPending = false;

  // ==========================
  // STATE
  // ==========================

  readonly summary =
    signal<ReportSummary | null>(null);

  readonly traffic =
    signal<TrafficPoint[]>([]);

  readonly revenue =
    signal<RevenuePoint[]>([]);

  readonly events =
    signal<GateEvent[]>([]);

  readonly gateway =
    signal<GatewayStatus | null>(null);

  readonly loading = signal(false);

  readonly errorMessage = signal('');

  // ==========================
  // COMPUTED
  // ==========================

  readonly occupancyRate = computed(() => {

    const data = this.summary();

    if (!data || data.total_slots === 0) {
      return 0;
    }

    return Math.round(
      data.occupied_slots /
      data.total_slots * 1000
    ) / 10;

  });

  readonly reservedRate = computed(() => {

    const data = this.summary();

    if (!data || data.total_slots === 0) {
      return 0;
    }

    return Math.round(
      data.reserved_slots /
      data.total_slots * 1000
    ) / 10;

  });

  readonly totalEntries = computed(() =>
    this.traffic().reduce(
      (total, item) => total + item.entries,
      0
    )
  );

  readonly totalRevenue = computed(() =>
    this.revenue().reduce(
      (total, item) => total + item.revenue,
      0
    )
  );

  readonly maxTraffic = computed(() =>
    Math.max(
      1,
      ...this.traffic().map(item => item.entries)
    )
  );

  readonly maxRevenue = computed(() =>
    Math.max(
      1,
      ...this.revenue().map(item => item.revenue)
    )
  );

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  constructor(
    private reportService: ReportService,
    private gateService: GateService,
    private slotService: SlotService,
    public websocketService: WebsocketService
  ) {}

  // ==========================
  // INITIALIZATION
  // ==========================

  ngOnInit(): void {

    this.setupRefreshPipeline();

    this.setupRealtimeListeners();

    this.loadDashboard();

  }

  // ==========================
  // REFRESH PIPELINE
  // ==========================

  private setupRefreshPipeline(): void {

    this.refreshSubject
      .pipe(

        auditTime(10000),

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        this.loadDashboard();

      });

    this.revenueRefreshSubject
      .pipe(
        auditTime(10000),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {
        this.refreshRevenueAndSummary();
      });

    this.activityRefreshSubject
      .pipe(
        auditTime(10000),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {
        this.refreshActivityAndTraffic();
      });

  }

  private requestRefresh(): void {

    this.refreshSubject.next();

  }

  // ==========================
  // WEBSOCKET LISTENERS
  // ==========================

  private setupRealtimeListeners(): void {

    // Cập nhật số slot trực tiếp trong bộ nhớ, không gọi lại 5 API báo cáo
    this.websocketService
      .on('SLOT_UPDATED')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(data => {
        this.applySlotUpdateInMemory(data);
      });

    // Cập nhật trạng thái Gateway trực tiếp
    this.websocketService
      .on('GATEWAY_STATUS')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(data => {
        this.gateway.update(current => ({
          mqtt_connected: current?.mqtt_connected ?? true,
          gateway_online: data.online,
          gateway_last_seen: data.last_seen ?? current?.gateway_last_seen ?? null
        }));
      });

    // Chỉ tải lại doanh thu khi có PAYMENT_CONFIRMED (gom sự kiện 10 giây)
    this.websocketService
      .on('PAYMENT_CONFIRMED')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.revenueRefreshSubject.next();
      });

    const activityEvents = new Set<string>([
      'BOOKING_VERIFIED',
      'BOOKING_EXPIRED',
      'BOOKING_CANCELLED',
      'ENTRY_EXPIRED',
      'GATE_EVENT',
      'GATE_DENIED',
      'PAYMENT_REQUIRED',
      'VEHICLE_EXITED',
      'BARRIER_OVERRIDE'
    ]);

    this.websocketService.messages$
      .pipe(
        filter(message => activityEvents.has(message.event)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {
        this.activityRefreshSubject.next();
      });

    // Đồng bộ lại toàn bộ sau khi mất kết nối
    this.websocketService.reconnected$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.loadDashboard();
      });

  }

  private applySlotUpdateInMemory(data: SlotUpdatedData): void {
    if (!data || typeof data.id !== 'number') {
      return;
    }

    this.slotStatusMap.set(data.id, data.status);

    let available = 0;
    let reserved = 0;
    let occupied = 0;
    for (const status of this.slotStatusMap.values()) {
      if (status === 'AVAILABLE') available++;
      else if (status === 'RESERVED') reserved++;
      else if (status === 'OCCUPIED') occupied++;
    }

    const total = this.slotStatusMap.size;
    this.summary.update(current => {
      if (!current) {
        return current;
      }
      return {
        ...current,
        total_slots: total,
        available_slots: available,
        reserved_slots: reserved,
        occupied_slots: occupied
      };
    });
  }

  private refreshRevenueAndSummary(): void {
    forkJoin({
      summary: this.reportService.getSummary().pipe(
        timeout(15000),
        catchError(() => of(null))
      ),
      revenue: this.reportService.getRevenue(7, 'day').pipe(
        timeout(15000),
        catchError(() => of(null))
      ),
      events: this.reportService.getGateEvents(5).pipe(
        timeout(15000),
        catchError(() => of(null))
      )
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(result => {
        if (result.summary !== null) this.summary.set(result.summary);
        if (result.revenue !== null) this.revenue.set(result.revenue);
        if (result.events !== null) this.events.set(result.events);
      });
  }

  private refreshActivityAndTraffic(): void {
    forkJoin({
      summary: this.reportService.getSummary().pipe(
        timeout(15000),
        catchError(() => of(null))
      ),
      traffic: this.reportService.getTraffic(1).pipe(
        timeout(15000),
        catchError(() => of(null))
      ),
      events: this.reportService.getGateEvents(5).pipe(
        timeout(15000),
        catchError(() => of(null))
      )
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(result => {
        if (result.summary !== null) this.summary.set(result.summary);
        if (result.traffic !== null) this.traffic.set(result.traffic);
        if (result.events !== null) this.events.set(result.events);
      });
  }

  // ==========================
  // LOAD DASHBOARD
  // ==========================

  loadDashboard(): void {

    if (this.loading()) {

      this.refreshPending = true;

      return;

    }

    this.loading.set(true);

    this.errorMessage.set('');

    // Không xóa dữ liệu cũ khi đồng bộ.
    // Chỉ thay đổi Signal khi API thành công.

    forkJoin({

      summary: this.reportService
        .getSummary()
        .pipe(

          timeout(15000),

          catchError(err => {

            this.appendError(
              'Tổng quan',
              err
            );

            return of(null);

          })

        ),

      traffic: this.reportService
        .getTraffic(1)
        .pipe(

          timeout(15000),

          catchError(err => {

            this.appendError(
              'Lưu lượng xe',
              err
            );

            return of(null);

          })

        ),

      revenue: this.reportService
        .getRevenue(7, 'day')
        .pipe(

          timeout(15000),

          catchError(err => {

            this.appendError(
              'Doanh thu',
              err
            );

            return of(null);

          })

        ),

      gateway: this.gateService
        .getGatewayStatus()
        .pipe(

          timeout(15000),

          catchError(err => {

            this.appendError(
              'Trạng thái IoT',
              err
            );

            return of(null);

          })

        ),

      events: this.reportService
        .getGateEvents(5)
        .pipe(

          timeout(15000),

          catchError(err => {

            this.appendError(
              'Nhật ký cổng',
              err
            );

            return of(null);

          })

        ),

      slots: this.slotService
        .getSlots()
        .pipe(
          timeout(15000),
          catchError(() => of(null))
        )

    })
    .pipe(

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

      next: result => {

        if (result.summary !== null) {

          this.summary.set(result.summary);

        }

        if (result.traffic !== null) {

          this.traffic.set(result.traffic);

        }

        if (result.revenue !== null) {

          this.revenue.set(result.revenue);

        }

        if (result.gateway !== null) {

          this.gateway.set(result.gateway);

        }

        if (result.events !== null) {

          this.events.set(result.events);

        }

        if (result.slots !== null) {
          this.slotStatusMap.clear();
          for (const slot of result.slots) {
            this.slotStatusMap.set(slot.id, slot.status);
          }
        }

      },

      error: err => {

        this.appendError(
          'Dashboard',
          err
        );

      }

    });

  }

  // ==========================
  // CHART HELPERS
  // ==========================

  getTrafficHeight(entries: number): number {

    return Math.max(
      0,
      entries / this.maxTraffic() * 100
    );

  }

  getRevenueHeight(revenue: number): number {

    return Math.max(
      0,
      revenue / this.maxRevenue() * 100
    );

  }

  // ==========================
  // DISPLAY HELPERS
  // ==========================

  formatCurrency(value: number): string {

    return new Intl.NumberFormat('vi-VN', {

      style: 'currency',

      currency: 'VND'

    }).format(value);

  }

  formatDate(value?: string | null): string {
    return formatVnDate(value, true);
  }

  getEventLabel(eventType: string): string {

    const labels: Record<string, string> = {

      CARD_REGISTERED: 'Đăng ký thẻ RFID',

      CARD_ISSUED: 'Cấp thẻ cho khách đặt chỗ',

      WALK_IN_ISSUED: 'Cấp thẻ cho khách vãng lai',

      ENTRY: 'Ghi nhận xe vào',

      EXIT_REQUESTED: 'Yêu cầu ra bãi',

      PAYMENT_CONFIRMED: 'Xác nhận thanh toán',

      VEHICLE_EXITED: 'Xác nhận xe đã ra',

      EXIT_REOPEN: 'Mở lại cổng ra',

      DENIED: 'Từ chối truy cập',

      BARRIER_OVERRIDE: 'Điều khiển barrier thủ công',

      BOOKING_CANCELLED: 'Hủy đặt chỗ'

    };

    return labels[eventType] ?? eventType;

  }

  getEventIcon(eventType: string): string {

    switch (eventType) {

      case 'ENTRY':
        return 'pi pi-sign-in';

      case 'VEHICLE_EXITED':
        return 'pi pi-sign-out';

      case 'PAYMENT_CONFIRMED':
        return 'pi pi-wallet';

      case 'DENIED':
        return 'pi pi-exclamation-circle';

      case 'BARRIER_OVERRIDE':
        return 'pi pi-cog';

      case 'CARD_REGISTERED':
      case 'CARD_ISSUED':
      case 'WALK_IN_ISSUED':
        return 'pi pi-id-card';

      default:
        return 'pi pi-info-circle';

    }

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
      name?: string;
      error?: { detail?: unknown };
    };

    let message = 'Không tải được dữ liệu.';

    if (httpErr?.status === 0) {

      message = 'Không kết nối được máy chủ.';

    } else if (httpErr?.status === 401) {

      message = 'Phiên đăng nhập không hợp lệ.';

    } else if (httpErr?.status === 403) {

      message = 'Không có quyền truy cập.';

    } else if (httpErr?.name === 'TimeoutError') {

      message = 'Máy chủ phản hồi quá lâu.';

    } else if (
      typeof httpErr?.error?.detail === 'string'
    ) {

      message = httpErr.error.detail;

    }

    this.errorMessage.update(current =>

      current

        ? `${current}\n${section}: ${message}`

        : `${section}: ${message}`

    );

  }

}
