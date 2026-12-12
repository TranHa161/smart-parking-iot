
import {
  Component,
  OnInit,
  DestroyRef,
  inject,
  signal,
  computed
} from '@angular/core';

import {
  forkJoin,
  catchError,
  finalize,
  of,
  Subject,
  auditTime,
  filter,
  timeout
} from 'rxjs';

import {
  takeUntilDestroyed
} from '@angular/core/rxjs-interop';

import { AuthService } from '../../../services/auth.service';
import { GateService } from '../../../services/gate.service';
import { SlotService } from '../../../services/slot.service';
import { ReportService } from '../../../services/report.service';
import { WebsocketService } from '../../../services/websocket.service';

import {
  ParkingSlot,
  SlotStatus
} from '../../../models/parking.models';

import {
  GatewayStatus,
  RfidCard,
  RfidCardStatus
} from '../../../models/gate.models';

import {
  GateEvent
} from '../../../models/report.models';

import {
  SlotDistanceData,
  SlotUpdatedData
} from '../../../models/websocket.models';

import { formatVnDate } from '../../../shared/date.util';

interface ConnectionStatus {
  name: string;
  online: boolean | null;
  detail: string;
}

@Component({
  selector: 'app-admin-iot',
  standalone: true,

  template: `
    <div class="iot-page">

      <!-- HEADER -->

      <div class="page-header">
        <div>
          <h1>Giám sát thiết bị IoT</h1>
          <p class="subtitle">
            Theo dõi kết nối, cảm biến và hoạt động RFID
          </p>
        </div>

        <button
          type="button"
          class="refresh-button"
          [disabled]="loading()"
          (click)="loadData()"
        >
          <i
            class="pi pi-refresh"
            [class.pi-spin]="loading()"
          ></i>

          {{ loading() ? 'Đang đồng bộ...' : 'Làm mới' }}
        </button>
      </div>

      <!-- REALTIME INFORMATION -->

      <div class="realtime-information">

        <span
          class="status-dot"
          [class.online]="
            websocketService.status() === 'CONNECTED'
          "
        ></span>

        <strong>{{ realtimeLabel }}</strong>

        @if (lastUpdated()) {
          <span>
            HTTP: {{ formatDate(lastUpdated()) }}
          </span>
        }

        @if (lastRealtimeUpdate()) {
          <span>
            Realtime: {{ formatDate(lastRealtimeUpdate()) }}
          </span>
        }

      </div>

      @if (websocketService.status() !== 'CONNECTED') {

        <div class="information-box">
          <i class="pi pi-info-circle"></i>

          Realtime chưa kết nối.
          Dữ liệu có thể chưa được cập nhật.
        </div>

      }

      @if (errorMessage()) {

        <div class="error-box">
          {{ errorMessage() }}
        </div>

      }

      <!-- CONNECTION STATUS -->

      <div class="connection-grid">

        @for (item of connections(); track item.name) {

          <div class="connection-card">

            <span>{{ item.name }}</span>

            <div class="connection-status">

              <span
                class="status-dot"
                [class.online]="item.online === true"
                [class.offline]="item.online === false"
              ></span>

              <strong
                [class.offline-text]="item.online === false"
              >
                {{
                  item.online === null
                    ? 'Chưa xác định'
                    : item.online
                      ? 'Online'
                      : 'Offline'
                }}
              </strong>

            </div>

            <small>{{ item.detail }}</small>

          </div>

        }

      </div>

      <!-- SLOT STATISTICS -->

      <div class="statistics-grid">

        <div class="stat-card">
          <span>Tổng số slot</span>
          <strong>{{ slotsLoaded() ? slots().length : '—' }}</strong>
        </div>

        <div class="stat-card">
          <span>Còn trống</span>
          <strong class="green">
            {{ slotsLoaded() ? availableCount() : '—' }}
          </strong>
        </div>

        <div class="stat-card">
          <span>Đã đặt trước</span>
          <strong class="orange">
            {{ slotsLoaded() ? reservedCount() : '—' }}
          </strong>
        </div>

        <div class="stat-card">
          <span>Có xe</span>
          <strong class="red">
            {{ slotsLoaded() ? occupiedCount() : '—' }}
          </strong>
        </div>

      </div>

      <div class="monitor-grid">

        <!-- SENSOR MONITORING -->

        <section class="monitor-section">

          <h2>
            <i class="pi pi-microchip"></i>
            Giám sát cảm biến
          </h2>

          <div class="table-wrapper">

            <table>

              <thead>
                <tr>
                  <th>Slot</th>
                  <th>Sensor ID</th>
                  <th>Khoảng cách</th>
                  <th>Trạng thái</th>
                  <th>Cập nhật từ API</th>
                </tr>
              </thead>

              <tbody>

                @for (slot of slots(); track slot.id) {

                  <tr>

                    <td>
                      <strong>{{ slot.code }}</strong>
                    </td>

                    <td>
                      {{ slot.sensor_id || 'Chưa gán' }}
                    </td>

                    <td>
                      @if (slot.distance_measured === false) {
                        <span>—</span>
                        <small class="distance-note">chưa có số đo</small>
                      } @else {
                        {{ formatDistance(slot.distance_cm) }}
                      }
                    </td>

                    <td>

                      <span
                        class="status-badge"
                        [class.available]="
                          slot.status === 'AVAILABLE'
                        "
                        [class.reserved]="
                          slot.status === 'RESERVED'
                        "
                        [class.occupied]="
                          slot.status === 'OCCUPIED'
                        "
                      >
                        {{ getSlotStatusLabel(slot.status) }}
                      </span>

                    </td>

                    <td>
                      {{ formatDate(slot.updated_at) }}
                    </td>

                  </tr>

                } @empty {

                  <tr>
                    <td colspan="5" class="empty-state">
                      {{
                        loading()
                          ? 'Đang tải cảm biến...'
                          : slotsLoaded()
                            ? 'Chưa có slot'
                            : 'Chưa lấy được dữ liệu slot'
                      }}
                    </td>
                  </tr>

                }

              </tbody>

            </table>

          </div>

        </section>

        <!-- RFID MONITORING -->

        <section class="monitor-section">

          <h2>
            <i class="pi pi-id-card"></i>
            Quản lý trạng thái RFID
          </h2>

          <div class="table-wrapper">

            <table>

              <thead>
                <tr>
                  <th>UID</th>
                  <th>Loại thẻ</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>

              <tbody>

                @for (card of cards(); track card.id) {

                  <tr>

                    <td>
                      <strong>{{ card.card_uid }}</strong>
                    </td>

                    <td>
                      {{
                        card.is_temporary
                          ? 'Tạm thời'
                          : 'Thông thường'
                      }}
                    </td>

                    <td>

                      <span
                        class="status-badge"
                        [class.available]="
                          card.status === 'ACTIVE'
                        "
                        [class.reserved]="
                          card.status === 'ASSIGNED'
                        "
                        [class.occupied]="
                          card.status === 'BLOCKED'
                        "
                        [class.in-use]="
                          card.status === 'IN_USE'
                        "
                      >
                        {{ getCardStatusLabel(card.status) }}
                      </span>

                    </td>

                  </tr>

                } @empty {

                  <tr>
                    <td colspan="3" class="empty-state">
                      {{
                        loading()
                          ? 'Đang tải RFID...'
                          : cardsLoaded()
                            ? 'Chưa có thẻ RFID'
                            : 'Chưa lấy được dữ liệu RFID'
                      }}
                    </td>
                  </tr>

                }

              </tbody>

            </table>

          </div>

        </section>

      </div>

      <!-- DEVICE LIMITATIONS -->

      <section class="monitor-section device-section">

        <h2>Trạng thái phần cứng</h2>

        <div class="table-wrapper">

          <table>

            <thead>
              <tr>
                <th>Thiết bị</th>
                <th>Thông tin giám sát</th>
              </tr>
            </thead>

            <tbody>

              <tr>
                <td>Servo / Barrier</td>
                <td>Chưa có trạng thái vật lý riêng</td>
              </tr>

              <tr>
                <td>Đầu đọc RFID</td>
                <td>Chưa có trạng thái kết nối riêng</td>
              </tr>

              <tr>
                <td>Bảng LED</td>
                <td>Chưa có trạng thái kết nối riêng</td>
              </tr>

              <tr>
                <td>Wi-Fi</td>
                <td>Chưa có dữ liệu trạng thái riêng</td>
              </tr>

            </tbody>

          </table>

        </div>

      </section>

      <!-- ADMIN EVENT HISTORY -->

      @if (isAdmin) {

        <section class="monitor-section event-section">

          <h2>
            <i class="pi pi-history"></i>
            Nhật ký hoạt động gần đây
          </h2>

          <div class="table-wrapper">

            <table>

              <thead>
                <tr>
                  <th>Thời gian</th>
                  <th>Sự kiện</th>
                  <th>Nguồn</th>
                  <th>Cổng</th>
                  <th>RFID</th>
                  <th>Người thực hiện</th>
                  <th>Chi tiết</th>
                </tr>
              </thead>

              <tbody>

                @for (event of events(); track event.id) {

                  <tr>

                    <td>
                      {{ formatDate(event.created_at) }}
                    </td>

                    <td>

                      <span
                        [class.red]="
                          event.event_type === 'DENIED'
                        "
                      >
                        {{ getEventLabel(event.event_type) }}
                      </span>

                    </td>

                    <td>{{ event.source }}</td>

                    <td>{{ event.gate || '—' }}</td>

                    <td>{{ event.card_uid || '—' }}</td>

                    <td>{{ event.actor_name || '—' }}</td>

                    <td class="event-detail">
                      {{ event.detail || '—' }}
                    </td>

                  </tr>

                } @empty {

                  <tr>
                    <td colspan="7" class="empty-state">
                      {{
                        loading()
                          ? 'Đang tải nhật ký...'
                          : eventsLoaded()
                            ? 'Chưa có sự kiện'
                            : 'Chưa lấy được nhật ký'
                      }}
                    </td>
                  </tr>

                }

              </tbody>

            </table>

          </div>

        </section>

      }

    </div>
  `,

  styles: [`
    :host {
      display: block;
      min-height: 100vh;
    }

    .iot-page {
      padding: 28px 24px 40px;
      color: #263445;
    }

    .page-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 14px;
      margin-bottom: 18px;
    }

    h1 {
      margin: 0 0 6px;
      font-size: 23px;
      font-weight: 700;
    }

    h2 {
      margin: 0 0 14px;
      font-size: 14px;
      font-weight: 700;
    }

    h2 i {
      margin-right: 5px;
    }

    .subtitle {
      margin: 0;
      font-size: 12px;
      color: #64748b;
    }

    .refresh-button {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 9px 14px;
      border: 1px solid #dce1e5;
      border-radius: 6px;
      background: white;
      color: #334155;
      cursor: pointer;
      font-size: 12px;
    }

    .refresh-button:hover {
      background: #f1f5f9;
    }

    .refresh-button:disabled {
      opacity: .6;
      cursor: not-allowed;
    }

    .realtime-information {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px 18px;
      margin-bottom: 18px;
      padding: 12px;
      border: 1px solid #e2e8f0;
      border-radius: 7px;
      background: #f8fafc;
      color: #64748b;
      font-size: 12px;
    }

    .information-box,
    .error-box {
      padding: 12px;
      margin-bottom: 16px;
      border-radius: 6px;
      font-size: 12px;
      line-height: 1.6;
    }

    .information-box {
      background: #eff6ff;
      color: #1d4ed8;
      border: 1px solid #bfdbfe;
    }

    .error-box {
      background: #fef2f2;
      color: #b91c1c;
      border: 1px solid #fecaca;
      white-space: pre-line;
    }

    .connection-grid,
    .statistics-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 18px;
    }

    .connection-card,
    .stat-card {
      min-height: 76px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 9px;
      padding: 14px;
      border: 1px solid #e0e3e7;
      border-radius: 9px;
      background: white;
      font-size: 12px;
    }

    .connection-card small {
      font-size: 11px;
      color: #64748b;
    }

    .connection-status {
      display: flex;
      align-items: center;
      gap: 7px;
    }

    .connection-status strong {
      font-size: 12px;
      font-weight: 500;
    }

    .status-dot {
      width: 8px;
      height: 8px;
      flex-shrink: 0;
      border-radius: 50%;
      background: #94a3b8;
    }

    .status-dot.online {
      background: #25945c;
    }

    .status-dot.offline {
      background: #d04444;
    }

    .offline-text {
      color: #b42318 !important;
    }

    .stat-card span {
      color: #64748b;
    }

    .stat-card strong {
      font-size: 25px;
      font-weight: 700;
    }

    .green {
      color: #15803d;
    }

    .orange {
      color: #d97706;
    }

    .red {
      color: #dc2626;
    }

    .monitor-grid {
      display: grid;
      grid-template-columns: 1.5fr 1fr;
      gap: 20px;
      align-items: start;
    }

    .monitor-section {
      min-width: 0;
    }

    .table-wrapper {
      width: 100%;
      overflow-x: auto;
      border: 1px solid #e0e3e7;
      border-radius: 8px;
      background: white;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      background: white;
      font-size: 12px;
    }

    th {
      padding: 12px 10px;
      border-bottom: 1px solid #dce1e5;
      text-align: left;
      color: #344150;
      font-weight: 600;
      white-space: nowrap;
      background: #f8fafc;
    }

    td {
      padding: 12px 10px;
      border-bottom: 1px solid #e9ecef;
      color: #424b55;
      white-space: nowrap;
    }

    tbody tr:last-child td {
      border-bottom: none;
    }

    tbody tr:hover {
      background: #f8fafc;
    }

    .status-badge {
      display: inline-block;
      padding: 5px 9px;
      border-radius: 5px;
      font-size: 11px;
      background: #f1f5f9;
      color: #64748b;
    }

    .status-badge.available {
      background: #dcfce7;
      color: #166534;
    }

    .status-badge.reserved {
      background: #fef3c7;
      color: #92400e;
    }

    .status-badge.occupied {
      background: #fee2e2;
      color: #991b1b;
    }

    .status-badge.in-use {
      background: #dbeafe;
      color: #1d4ed8;
    }

    .empty-state {
      padding: 25px;
      text-align: center;
      color: #94a3b8;
    }

    .device-section,
    .event-section {
      margin-top: 25px;
    }

    .event-detail {
      min-width: 180px;
      max-width: 350px;
      white-space: normal;
      overflow-wrap: anywhere;
    }

    .distance-note {
      display: inline-block;
      margin-left: 6px;
      color: #64748b;
      font-size: 11px;
      font-style: italic;
    }

    @media (max-width: 1100px) {
      .monitor-grid {
        grid-template-columns: 1fr;
      }
    }

    @media (max-width: 850px) {
      .connection-grid,
      .statistics-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }

    @media (max-width: 560px) {
      .iot-page {
        padding: 20px 14px;
      }

      .connection-grid,
      .statistics-grid {
        gap: 8px;
      }
    }
  `]
})
export class IotComponent implements OnInit {

  // ==========================
  // LIFECYCLE
  // ==========================

  private readonly destroyRef = inject(DestroyRef);

  private readonly refreshSubject = new Subject<void>();

  private refreshPending = false;

  // ==========================
  // STATE
  // ==========================

  readonly gateway =
    signal<GatewayStatus | null>(null);

  readonly slots =
    signal<ParkingSlot[]>([]);

  readonly cards =
    signal<RfidCard[]>([]);

  readonly events =
    signal<GateEvent[]>([]);

  readonly loading = signal(false);

  readonly slotsLoaded = signal(false);

  readonly cardsLoaded = signal(false);

  readonly eventsLoaded = signal(false);

  readonly errorMessage = signal('');

  readonly lastUpdated =
    signal<string | null>(null);

  readonly lastRealtimeUpdate =
    signal<string | null>(null);

  // ==========================
  // COMPUTED
  // ==========================

  readonly availableCount = computed(() =>
    this.slots().filter(
      slot => slot.status === 'AVAILABLE'
    ).length
  );

  readonly reservedCount = computed(() =>
    this.slots().filter(
      slot => slot.status === 'RESERVED'
    ).length
  );

  readonly occupiedCount = computed(() =>
    this.slots().filter(
      slot => slot.status === 'OCCUPIED'
    ).length
  );

  readonly connections = computed<ConnectionStatus[]>(() => {

    const gateway = this.gateway();

    const wsStatus = this.websocketService.status();

    return [

      {
        name: 'WebSocket',
        online:
          wsStatus === 'CONNECTED'
            ? true
            : wsStatus === 'CONNECTING' ||
              wsStatus === 'RECONNECTING'
              ? null
              : false,

        detail: 'Frontend ↔ Backend'
      },

      {
        name: 'MQTT Broker',
        online: gateway?.mqtt_connected ?? null,
        detail: 'Kết nối MQTT của Backend'
      },

      {
        name: 'IoT Gateway',
        online: gateway?.gateway_online ?? null,
        detail: 'Trạng thái do Backend ghi nhận'
      },

      {
        name: 'Gateway Last Seen',
        online: null,
        detail: this.formatDate(
          gateway?.gateway_last_seen
        )
      }

    ];
  });

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  constructor(
    private authService: AuthService,
    private gateService: GateService,
    private slotService: SlotService,
    private reportService: ReportService,
    public websocketService: WebsocketService
  ) {}

  // ==========================
  // ROLE
  // ==========================

  get isAdmin(): boolean {

    return this.authService
      .getCurrentUser()?.role === 'admin';

  }

  get realtimeLabel(): string {

    switch (this.websocketService.status()) {

      case 'CONNECTED':
        return 'Realtime đang hoạt động';

      case 'CONNECTING':
        return 'Đang kết nối';

      case 'RECONNECTING':
        return 'Đang kết nối lại';

      case 'UNAUTHORIZED':
        return 'Phiên kết nối không hợp lệ';

      default:
        return 'Realtime mất kết nối';

    }
  }

  // ==========================
  // INITIALIZATION
  // ==========================

  ngOnInit(): void {

    this.setupRefreshPipeline();

    this.setupRealtimeListeners();

    this.loadData();

  }

  // ==========================
  // LOAD DATA FROM API
  // ==========================

  loadData(): void {

    if (this.loading()) {

      this.refreshPending = true;

      return;
    }

    this.loading.set(true);

    this.errorMessage.set('');

    const gateway$ =
      this.gateService.getGatewayStatus().pipe(

        timeout(15000),

        catchError(error => {

          this.appendError(
            'Trạng thái Gateway',
            error
          );

          return of(null);

        })

      );

    const slots$ =
      this.slotService.getSlots().pipe(

        timeout(15000),

        catchError(error => {

          this.appendError(
            'Danh sách slot',
            error
          );

          return of(null);

        })

      );

    const cards$ =
      this.gateService.getCards().pipe(

        timeout(15000),

        catchError(error => {

          this.appendError(
            'Danh sách RFID',
            error
          );

          return of(null);

        })

      );

    // Reports chỉ dành cho Admin

    const events$ = this.isAdmin

      ? this.reportService.getGateEvents(30).pipe(

          timeout(15000),

          catchError(error => {

            this.appendError(
              'Nhật ký hoạt động',
              error
            );

            return of(null);

          })

        )

      : of([] as GateEvent[]);

    forkJoin({

      gateway: gateway$,

      slots: slots$,

      cards: cards$,

      events: events$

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

        this.gateway.set(result.gateway);

        if (result.slots !== null) {

          this.slots.set(result.slots);

          this.slotsLoaded.set(true);

        }

        if (result.cards !== null) {

          this.cards.set(result.cards);

          this.cardsLoaded.set(true);

        }

        if (result.events !== null) {

          this.events.set(result.events);

          this.eventsLoaded.set(true);

        }

        if (!this.errorMessage()) {

          this.lastUpdated.set(
            new Date().toISOString()
          );

        }

      },

      error: error => {

        this.appendError(
          'Đồng bộ dữ liệu',
          error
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

        if (this.loading()) {

          this.refreshPending = true;

          return;
        }

        this.loadData();

      });
  }

  private requestRefresh(): void {

    this.refreshSubject.next();

  }

  // ==========================
  // WEBSOCKET EVENTS
  // ==========================

  private setupRealtimeListeners(): void {

    // Cập nhật slot trực tiếp

    this.websocketService
      .on('SLOT_UPDATED')
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(data => {

        this.updateSlotRealtime(data);

      });

    this.websocketService
      .on('SLOT_DISTANCE')
      .pipe(
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(data => {
        this.updateSlotDistanceRealtime(data);
      });

    // Các sự kiện cần đồng bộ HTTP

    const refreshEvents = new Set<string>([

      'GATEWAY_STATUS',

      'RFID_SCANNED',

      'BOOKING_EXPIRED',

      'BOOKING_CANCELLED',

      'BOOKING_VERIFIED',

      'ENTRY_EXPIRED',

      'GATE_EVENT',

      'GATE_DENIED',

      'PAYMENT_REQUIRED',

      'PAYMENT_CONFIRMED',

      'VEHICLE_EXITED',

      'BARRIER_OVERRIDE'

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

    // Đồng bộ sau khi reconnect

    this.websocketService.reconnected$
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        this.requestRefresh();

      });
  }

  // ==========================
  // UPDATE SLOT REALTIME
  // ==========================

  private updateSlotRealtime(
    data: SlotUpdatedData
  ): void {

    if (

      !data ||

      typeof data.id !== 'number' ||

      typeof data.code !== 'string' ||

      typeof data.distance_cm !== 'number' ||

      !Number.isFinite(data.distance_cm) ||

      ![
        'AVAILABLE',
        'RESERVED',
        'OCCUPIED'
      ].includes(data.status)

    ) {

      this.requestRefresh();

      return;
    }

    this.lastRealtimeUpdate.set(
      new Date().toISOString()
    );

    if (this.loading()) {

      this.refreshPending = true;

      return;
    }

    const exists = this.slots().some(
      slot => slot.id === data.id
    );

    if (!exists) {

      this.requestRefresh();

      return;
    }

    this.slots.update(currentSlots =>

      currentSlots.map(slot => {

        if (slot.id !== data.id) {

          return slot;

        }

        return {

          ...slot,

          code: data.code,

          status: data.status,

          distance_cm: data.distance_cm,

          ...(typeof data.distance_measured === 'boolean'
            ? { distance_measured: data.distance_measured }
            : {})

        };

      })

    );
  }

  private updateSlotDistanceRealtime(data: SlotDistanceData): void {
    if (!data || typeof data.id !== 'number') {
      return;
    }

    this.lastRealtimeUpdate.set(new Date().toISOString());

    this.slots.update(currentSlots =>
      currentSlots.map(slot => {
        if (slot.id !== data.id) {
          return slot;
        }
        return {
          ...slot,
          distance_cm:
            typeof data.distance_cm === 'number' && Number.isFinite(data.distance_cm)
              ? data.distance_cm
              : slot.distance_cm,
          distance_measured: data.distance_measured
        };
      })
    );
  }

  // ==========================
  // DISPLAY HELPERS
  // ==========================

  getSlotStatusLabel(
    status: SlotStatus
  ): string {

    switch (status) {

      case 'AVAILABLE':
        return 'Còn trống';

      case 'RESERVED':
        return 'Đã đặt trước';

      case 'OCCUPIED':
        return 'Có xe';

      default:
        return status;

    }
  }

  getCardStatusLabel(
    status: RfidCardStatus
  ): string {

    switch (status) {

      case 'ACTIVE':
        return 'Sẵn sàng';

      case 'ASSIGNED':
        return 'Đã cấp thẻ';

      case 'IN_USE':
        return 'Đang sử dụng';

      case 'BLOCKED':
        return 'Đã khóa';

      default:
        return status;

    }
  }

  getEventLabel(eventType: string): string {

    const labels: Record<string, string> = {

      CARD_REGISTERED: 'Đăng ký thẻ',

      CARD_ISSUED: 'Cấp thẻ RFID',

      WALK_IN_ISSUED: 'Cấp thẻ khách vãng lai',

      ENTRY: 'Xe vào bãi',

      EXIT_REQUESTED: 'Yêu cầu ra bãi',

      PAYMENT_CONFIRMED: 'Đã thanh toán',

      VEHICLE_EXITED: 'Xe đã ra bãi',

      EXIT_REOPEN: 'Mở lại cổng ra',

      DENIED: 'Từ chối truy cập',

      BARRIER_OVERRIDE: 'Điều khiển barrier',

      BOOKING_CANCELLED: 'Hủy đặt chỗ'

    };

    return labels[eventType] || eventType;
  }

  formatDistance(
    value: number | null | undefined
  ): string {

    if (
      typeof value !== 'number' ||
      !Number.isFinite(value)
    ) {

      return '—';

    }

    return `${value.toFixed(1)} cm`;
  }

  formatDate(
    value: string | null | undefined
  ): string {
    return formatVnDate(value, true);
  }

  // ==========================
  // ERROR HANDLING
  // ==========================

  private appendError(
    section: string,
    error: unknown
  ): void {
    const httpErr = error as {
      status?: number;
      name?: string;
      error?: { detail?: unknown };
    };

    let message = 'Không thể lấy dữ liệu.';

    if (httpErr?.status === 0) {

      message = 'Không kết nối được Backend.';

    } else if (httpErr?.status === 401) {

      message = 'Phiên đăng nhập không hợp lệ.';

    } else if (httpErr?.status === 403) {

      message = 'Không có quyền truy cập.';

    } else if (httpErr?.name === 'TimeoutError') {

      message = 'Backend phản hồi quá thời gian chờ.';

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
