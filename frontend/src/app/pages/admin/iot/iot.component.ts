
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
  timeout,
  interval,
  exhaustMap
} from 'rxjs';

import {
  takeUntilDestroyed
} from '@angular/core/rxjs-interop';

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
  MqttMessage,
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

import { formatVnDate, parseApiDate, toVnDateKey } from '../../../shared/date.util';
import { LotTabsComponent } from '../lot-tabs.component';
import { toMqttRows } from './mqtt-message';

// Khớp với OCCUPIED_CM và FREE_CM trong firmware/stm32/Core/Inc/app_config.h
const OCCUPIED_CM = 6;
const FREE_CM = 8;
const BAR_MAX_CM = 30;

type LinkState = 'ok' | 'wait' | 'error';

interface ChainNode {
  name: string;
  icon: string;
  state: LinkState;
  detail: string;
}

type EventFilter = 'all' | 'in' | 'out' | 'denied' | 'manual';

const EVENT_GROUPS: Record<Exclude<EventFilter, 'all'>, string[]> = {
  in: ['CARD_ISSUED', 'WALK_IN_ISSUED', 'ENTRY'],
  out: ['EXIT_REQUESTED', 'PAYMENT_CONFIRMED', 'VEHICLE_EXITED', 'EXIT_REOPEN'],
  denied: ['DENIED'],
  manual: ['BARRIER_OVERRIDE']
};

@Component({
  selector: 'app-admin-iot',
  standalone: true,
  imports: [LotTabsComponent],

  template: `
    <div class="iot-page">

      <div class="page-header">
        <h1>Bãi xe & thiết bị</h1>
        <button type="button" class="app-button outlined" [disabled]="loading()" (click)="loadData()">
          <i class="pi pi-refresh" [class.pi-spin]="loading()"></i> Làm mới
        </button>
      </div>

      <app-lot-tabs />

      @if (errorMessage()) {
        <div class="error-box" role="alert">{{ errorMessage() }}</div>
      }

      <!-- Đường truyền: đứt ở đâu đỏ ở đó -->
      <section class="panel">
        <h2>Đường truyền <small>{{ lastSeenText() }}</small></h2>
        <ol class="chain">
          @for (node of chain(); track node.name) {
            <li [attr.data-state]="node.state">
              <span class="node"><i [class]="'pi ' + node.icon"></i></span>
              <strong>{{ node.name }}</strong>
              <small>{{ node.detail }}</small>
            </li>
          }
        </ol>
      </section>

      <!-- Cảm biến -->
      <section class="panel">
        <h2>Cảm biến</h2>
        <div class="sensors">
          @for (slot of slots(); track slot.id) {
            <article class="sensor" [attr.data-status]="slot.status">
              <header>
                <strong>{{ slot.code }}</strong>
                <span class="badge">{{ getSlotStatusLabel(slot.status) }}</span>
              </header>
              @if (hasDistance(slot)) {
                <p class="distance">{{ formatDistance(slot.distance_cm) }}</p>
              } @else {
                <p class="distance none">Chưa có số đo</p>
              }
              <div class="bar" [class.empty]="!hasDistance(slot)" aria-hidden="true">
                @if (hasDistance(slot)) {
                  <i [style.left.%]="barPosition(slot.distance_cm)"></i>
                }
              </div>
            </article>
          } @empty {
            <p class="empty">{{ loading() ? 'Đang tải...' : slotsLoaded() ? 'Chưa có chỗ đỗ' : 'Chưa lấy được dữ liệu chỗ' }}</p>
          }
        </div>
        <p class="legend">
          <span><b class="zone occupied"></b>Có xe (≤ ${OCCUPIED_CM} cm)</span>
          <span><b class="zone between"></b>Giữ nguyên trạng thái</span>
          <span><b class="zone free"></b>Trống (≥ ${FREE_CM} cm)</span>
        </p>
      </section>

      <!-- Nhật ký -->
      <section class="panel">
        <div class="log-header">
          <h2>Nhật ký</h2>
          <div class="segmented" role="group" aria-label="Loại nhật ký">
            <button type="button" [attr.aria-pressed]="logTab() === 'gate'" (click)="logTab.set('gate')">Cổng</button>
            <button type="button" [attr.aria-pressed]="logTab() === 'mqtt'" (click)="openMqtt()">MQTT</button>
          </div>
        </div>

        @if (logTab() === 'gate') {
          <div class="chips" role="group" aria-label="Lọc nhật ký cổng">
            @for (item of eventFilters; track item.value) {
              <button type="button" [attr.aria-pressed]="eventFilter() === item.value" (click)="eventFilter.set(item.value)">
                {{ item.label }}
              </button>
            }
          </div>
          <ul class="timeline">
            @for (event of filteredEvents(); track event.id) {
              <li [attr.data-tone]="getEventTone(event.event_type)">
                <time>{{ formatTime(event.created_at) }}</time>
                <div>
                  <strong>{{ getEventLabel(event.event_type) }}</strong>
                  <p>{{ describeEvent(event) }}</p>
                </div>
              </li>
            } @empty {
              <li class="empty">{{ loading() ? 'Đang tải...' : eventsLoaded() ? 'Chưa có sự kiện' : 'Chưa lấy được nhật ký' }}</li>
            }
          </ul>
        } @else {
          <div class="chips">
            <button type="button" [attr.aria-pressed]="mqttPaused()" (click)="mqttPaused.set(!mqttPaused())">
              <i class="pi" [class.pi-pause]="!mqttPaused()" [class.pi-play]="mqttPaused()"></i>
              {{ mqttPaused() ? 'Tiếp tục' : 'Tạm dừng' }}
            </button>
            <span class="muted">{{ mqttPaused() ? 'Đang tạm dừng' : 'Tự cập nhật mỗi 3 giây' }}</span>
          </div>
          @if (mqttError()) {
            <p class="error-box" role="alert">{{ mqttError() }}</p>
          }
          <ul class="timeline mqtt">
            @for (row of mqttRows(); track row.id) {
              <li [attr.data-tone]="row.direction === 'UP' ? 'in' : 'out'">
                <time>{{ formatTime(row.time) }}</time>
                <div>
                  <strong>{{ row.text }}</strong>
                  @if (row.repeat > 1) { <span class="repeat">×{{ row.repeat }}</span> }
                  <p>
                    {{ row.direction === 'UP' ? 'Mạch → Máy chủ' : 'Máy chủ → Mạch' }}{{ row.source === 'USB' ? ' (USB)' : '' }}
                    · <code>{{ row.topic }}</code> <code>{{ row.payload }}</code>
                  </p>
                </div>
              </li>
            } @empty {
              <li class="empty">{{ mqttLoaded() ? 'Chưa có bản tin nào từ lúc máy chủ khởi động' : mqttError() ? 'Chưa lấy được bản tin' : 'Đang tải...' }}</li>
            }
          </ul>
        }
      </section>

      <details class="panel">
        <summary>Thẻ RFID ({{ cards().length }})</summary>
        <div class="cards">
          @for (card of cards(); track card.id) {
            <span [attr.data-card]="card.status"><code>{{ card.card_uid }}</code> {{ getCardStatusLabel(card.status) }}</span>
          } @empty {
            <p class="empty">{{ cardsLoaded() ? 'Chưa có thẻ RFID' : 'Chưa lấy được danh sách thẻ' }}</p>
          }
        </div>
      </details>

    </div>
  `,

  styles: [`
    .iot-page { display: grid; gap: 16px; }
    .iot-page > * { min-width: 0; }
    app-lot-tabs { display: block; margin-bottom: -16px; }
    .page-header, .log-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
    h1 { margin: 0; font-size: 24px; }
    h2 { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; margin: 0 0 16px; font-size: 16px; }
    h2 small, .muted { color: var(--muted); font-size: 13px; font-weight: 400; }
    .log-header h2 { margin: 0; }
    .panel { padding: 20px; border: 1px solid var(--line); border-radius: 14px; background: #fff; }
    .error-box { margin: 0; padding: 12px; border-radius: 10px; background: #fef2f2; color: var(--danger); white-space: pre-line; }
    .empty { margin: 0; color: var(--muted); }

    .chain { display: flex; margin: 0; padding: 0; list-style: none; }
    .chain li { --c: #94a3b8; position: relative; flex: 1; display: grid; justify-items: center; align-content: start; gap: 4px; text-align: center; }
    .chain li[data-state="ok"] { --c: #16a34a; }
    .chain li[data-state="error"] { --c: #dc2626; }
    .chain li + li::before { content: ''; position: absolute; top: 22px; right: calc(50% + 26px); left: calc(-50% + 26px); border-top: 3px solid var(--c); }
    .chain li[data-state="error"]::before, .chain li[data-state="wait"]::before { border-top-style: dashed; }
    .node { display: grid; place-items: center; width: 46px; height: 46px; border: 2px solid var(--c); border-radius: 50%; color: var(--c); font-size: 18px; }
    .chain small { color: var(--muted); font-size: 12px; }
    .chain li[data-state="error"] small { color: var(--danger); }

    .sensors { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: 12px; }
    .sensor { --c: var(--status-available); --bg: var(--status-available-bg); padding: 16px; border: 1px solid var(--line); border-radius: 12px; }
    .sensor[data-status="RESERVED"] { --c: var(--status-reserved); --bg: var(--status-reserved-bg); }
    .sensor[data-status="OCCUPIED"] { --c: var(--status-occupied); --bg: var(--status-occupied-bg); }
    .sensor header { display: flex; justify-content: space-between; align-items: center; font-size: 18px; }
    .badge { padding: 4px 10px; border-radius: 99px; background: var(--bg); color: var(--c); font-size: 13px; font-weight: 600; }
    .distance { margin: 10px 0; font-size: 26px; font-weight: 700; }
    .distance.none { color: var(--muted); font-size: 16px; font-weight: 400; line-height: 34px; }
    .bar { position: relative; height: 10px; border-radius: 99px; background: linear-gradient(90deg, #fca5a5 ${OCCUPIED_CM / BAR_MAX_CM * 100}%, #fde68a 0 ${FREE_CM / BAR_MAX_CM * 100}%, #bbf7d0 0); }
    .bar.empty { background: #e2e8f0; }
    .bar i { position: absolute; top: 50%; width: 18px; height: 18px; margin: -9px 0 0 -9px; border: 3px solid #fff; border-radius: 50%; background: var(--ink); box-shadow: 0 1px 4px rgba(0, 0, 0, .35); transition: left .4s; }
    .legend { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 14px 0 0; color: var(--muted); font-size: 13px; }
    .zone { display: inline-block; width: 14px; height: 8px; margin-right: 6px; border-radius: 4px; background: #bbf7d0; }
    .zone.occupied { background: #fca5a5; }
    .zone.between { background: #fde68a; }

    .segmented, .chips { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .chips { margin: 14px 0; }
    .segmented button, .chips button { min-height: 40px; padding: 0 16px; border: 1px solid #d8dde2; background: #fff; color: #475569; cursor: pointer; }
    .segmented [aria-pressed="true"], .chips [aria-pressed="true"] { border-color: var(--brand); background: var(--brand-soft); color: var(--brand-dark); font-weight: 600; }

    .timeline { max-height: 460px; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
    .timeline li { --c: #94a3b8; display: grid; grid-template-columns: 92px 1fr; gap: 12px; padding: 10px 0; }
    .timeline li + li { border-top: 1px solid var(--line); }
    .timeline li[data-tone="in"] { --c: #16a34a; }
    .timeline li[data-tone="out"] { --c: #2563eb; }
    .timeline li[data-tone="denied"] { --c: #dc2626; }
    .timeline li[data-tone="manual"] { --c: #d97706; }
    .timeline time { color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; }
    .timeline div { position: relative; min-width: 0; padding-left: 20px; overflow-wrap: anywhere; }
    .timeline div::before { content: ''; position: absolute; top: 5px; left: 0; width: 10px; height: 10px; border-radius: 50%; background: var(--c); }
    .timeline p { margin: 3px 0 0; color: var(--muted); font-size: 13px; }
    .timeline li.empty { display: block; }
    .repeat { margin-left: 8px; color: var(--muted); font-size: 13px; }
    code { padding: 1px 5px; border-radius: 4px; background: #f1f5f9; color: #334155; font-size: 12px; }

    summary { cursor: pointer; font-weight: 600; }
    .cards { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
    .cards span { padding: 8px 12px; border: 1px solid var(--line); border-radius: 10px; font-size: 13px; }
    .cards [data-card="BLOCKED"] { border-color: #fca5a5; color: var(--danger); }

    @media (max-width: 600px) {
      .panel { padding: 14px; }
      .chain { display: grid; gap: 18px; }
      .chain li { grid-template-columns: 46px 1fr; justify-items: start; column-gap: 12px; text-align: left; }
      .node { grid-row: span 2; }
      .chain li + li::before { top: -18px; right: auto; left: 22px; height: 18px; border-top: 0; border-left: 3px solid var(--c); }
      .timeline li { grid-template-columns: 1fr; gap: 2px; }
      .timeline time { padding-left: 20px; }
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

  private readonly statusFailed = signal(false);

  // ==========================
  // COMPUTED
  // ==========================

  readonly logTab = signal<'gate' | 'mqtt'>('gate');
  readonly eventFilter = signal<EventFilter>('all');
  readonly eventFilters: { value: EventFilter; label: string }[] = [
    { value: 'all', label: 'Tất cả' },
    { value: 'in', label: 'Xe vào' },
    { value: 'out', label: 'Xe ra' },
    { value: 'denied', label: 'Từ chối' },
    { value: 'manual', label: 'Mở cổng tay' }
  ];

  readonly filteredEvents = computed(() => {
    const filter = this.eventFilter();
    return filter === 'all'
      ? this.events()
      : this.events().filter(event => EVENT_GROUPS[filter].includes(event.event_type));
  });

  private readonly mqttMessages = signal<MqttMessage[]>([]);
  readonly mqttRows = computed(() => toMqttRows(this.mqttMessages()));
  readonly mqttLoaded = signal(false);
  readonly mqttPaused = signal(false);
  readonly mqttError = signal('');

  // Số giây từ tín hiệu cuối của mạch, cập nhật theo nhịp hỏi trạng thái
  private readonly now = signal(Date.now());
  private readonly signalAge = computed(() => {
    const seen = parseApiDate(this.gateway()?.gateway_last_seen);
    return seen ? Math.max(0, Math.round((this.now() - seen.getTime()) / 1000)) : null;
  });

  readonly lastSeenText = computed(() => {
    const age = this.signalAge();
    if (age === null) return 'Chưa nhận được tín hiệu từ mạch';
    if (age < 60) return `Tín hiệu từ mạch: ${age} giây trước`;
    if (age < 3600) return `Tín hiệu từ mạch: ${Math.floor(age / 60)} phút trước`;
    return 'Tín hiệu cuối: ' + this.formatDate(this.gateway()?.gateway_last_seen);
  });

  readonly chain = computed<ChainNode[]>(() => {
    const gateway = this.gateway();
    const ws = this.websocketService.status();
    const age = this.signalAge();
    const online = (value: boolean | undefined): LinkState =>
      value === undefined ? 'wait' : value ? 'ok' : 'error';
    const label: Record<LinkState, string> = { ok: 'Hoạt động', wait: 'Chưa rõ', error: 'Mất kết nối' };

    const esp = online(gateway?.gateway_online);
    // STM32 gửi SLOTS mỗi 10 giây, quá 30 giây không có tin thì chưa chắc còn hoạt động
    const board: LinkState = esp !== 'ok' ? 'wait' : age !== null && age <= 30 ? 'ok' : 'wait';
    const mqtt = online(gateway?.mqtt_connected);
    const server = online(gateway ? true : this.statusFailed() ? false : undefined);
    const web: LinkState = ws === 'CONNECTED' ? 'ok' : ws === 'CONNECTING' || ws === 'RECONNECTING' ? 'wait' : 'error';

    return [
      { name: 'STM32', icon: 'pi-microchip', state: board, detail: board === 'ok' ? 'Cảm biến, RFID' : 'Chưa có tin mới' },
      { name: 'ESP32', icon: 'pi-wifi', state: esp, detail: label[esp] },
      { name: 'MQTT', icon: 'pi-share-alt', state: mqtt, detail: label[mqtt] },
      { name: 'Máy chủ', icon: 'pi-server', state: server, detail: label[server] },
      { name: 'Web', icon: 'pi-desktop', state: web, detail: web === 'ok' ? 'Trực tiếp' : web === 'wait' ? 'Đang kết nối lại' : 'Mất kết nối' }
    ];
  });

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  constructor(
    private gateService: GateService,
    private slotService: SlotService,
    private reportService: ReportService,
    public websocketService: WebsocketService
  ) {}

// ==========================
  // INITIALIZATION
  // ==========================

  ngOnInit(): void {

    this.setupRefreshPipeline();

    this.setupRealtimeListeners();

    this.setupPolling();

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
            'Danh sách chỗ',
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

    const events$ = this.reportService.getGateEvents(100).pipe(

          timeout(15000),

          catchError(error => {

            this.appendError(
              'Nhật ký hoạt động',
              error
            );

            return of(null);

          })

        );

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

        this.setGateway(result.gateway);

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
  // POLLING
  // ==========================

  private setGateway(status: GatewayStatus | null): void {
    this.gateway.set(status);
    this.statusFailed.set(status === null);
    this.now.set(Date.now());
  }

  private setupPolling(): void {
    interval(3000)
      .pipe(
        filter(() => !document.hidden),
        exhaustMap(() => {
          if (this.logTab() === 'mqtt' && !this.mqttPaused()) this.loadMqtt();
          return this.gateService.getGatewayStatus().pipe(timeout(10000), catchError(() => of(null)));
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(status => this.setGateway(status));
  }

  openMqtt(): void {
    this.logTab.set('mqtt');
    this.loadMqtt();
  }

  private loadMqtt(): void {
    this.gateService.getMqttLog()
      .pipe(timeout(10000), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: messages => {
          this.mqttError.set('');
          this.mqttLoaded.set(true);
          if (!this.mqttPaused()) this.mqttMessages.set(messages);
        },
        error: () => this.mqttError.set('Không tải được bản tin MQTT.')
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

  getEventTone(eventType: string): string {
    return Object.entries(EVENT_GROUPS).find(([, types]) => types.includes(eventType))?.[0] ?? '';
  }

  describeEvent(event: GateEvent): string {
    const person = event.actor_id ? event.actor_name : event.source === 'DEVICE' ? 'Tự động tại cổng' : 'Hệ thống';
    return [
      event.detail,
      event.card_uid && `Thẻ ${event.card_uid}`,
      event.gate && (event.gate === 'IN' ? 'Cổng vào' : 'Cổng ra'),
      person
    ].filter(Boolean).join(' · ');
  }

  hasDistance(slot: ParkingSlot): boolean {
    return slot.distance_measured !== false && Number.isFinite(slot.distance_cm);
  }

  barPosition(distance: number | null | undefined): number {
    return Math.min(Math.max(distance ?? 0, 0), BAR_MAX_CM) / BAR_MAX_CM * 100;
  }

  /** Hôm nay chỉ cần giờ; ngày khác kèm ngày */
  formatTime(value: string): string {
    const date = parseApiDate(value);
    if (!date) return '—';
    const today = toVnDateKey(date) === toVnDateKey(new Date());
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false,
      ...(today ? { second: '2-digit' } : { day: '2-digit', month: '2-digit' })
    }).format(date);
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
