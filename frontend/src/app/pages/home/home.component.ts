
import {
  Component,
  OnInit,
  DestroyRef,
  inject,
  signal,
  computed
} from '@angular/core';

import { CommonModule } from '@angular/common';

import {
  Router,
  RouterLink,
  RouterLinkActive
} from '@angular/router';

import { ButtonModule } from 'primeng/button';

import {
  Subject,
  auditTime,
  finalize,
  interval,
  timeout
} from 'rxjs';

import {
  takeUntilDestroyed,
  toObservable
} from '@angular/core/rxjs-interop';

import { AuthService } from '../../services/auth.service';

import { SlotService } from '../../services/slot.service';

import {
  WebsocketService
} from '../../services/websocket.service';

import {
  ParkingSlot,
  SlotStatus
} from '../../models/parking.models';

import {
  SlotUpdatedData
} from '../../models/websocket.models';

@Component({
  selector: 'app-home',

  standalone: true,

  imports: [
    CommonModule,
    RouterLink,
    RouterLinkActive,
    ButtonModule
  ],

  template: `
    <div class="shell">

      <!-- TOPBAR -->

      <header class="topbar">

        <a class="brand" routerLink="/home">

          <span class="brand-mark">
            <i class="pi pi-car"></i>
          </span>

          ParkSmart

        </a>

        <nav class="nav">

          <a
            routerLink="/home"
            routerLinkActive="active"
            [routerLinkActiveOptions]="{ exact: true }"
          >
            Trang chủ
          </a>

          <a
            routerLink="/booking"
            routerLinkActive="active"
          >
            Đặt slot
          </a>

          @if (isLoggedIn()) {

            <button
              pButton
              type="button"
              severity="secondary"
              [outlined]="true"
              (click)="logout()"
            >
              Đăng xuất
            </button>

          } @else {

            <button
              pButton
              type="button"
              (click)="goLogin()"
            >
              Đăng nhập
            </button>

          }

        </nav>

      </header>

      <main class="page">

        <!-- HERO -->

        <section class="hero">

          <div>

            <div class="eyebrow">
              BÃI ĐỖ XE THÔNG MINH
            </div>

            <h1>
              Tìm chỗ đỗ xe.<br>
              Đặt trước thật dễ dàng.
            </h1>

            <p class="lead">

              Theo dõi tình trạng chỗ đỗ theo
              thời gian thực và đặt chỗ trước
              khi đến bãi xe.

              Xuất trình mã QR để check-in
              nhanh chóng.

            </p>

            <div style="margin-top:26px">

              <button
                pButton
                type="button"
                icon="pi pi-arrow-right"
                iconPos="right"
                [disabled]="!canBook()"
                (click)="goBooking()"
              >
                Đặt chỗ ngay!
              </button>

            </div>

          </div>

          <div class="hero-art">

            <div class="circle"></div>

            <i class="pi pi-car big-icon"></i>

          </div>

        </section>

        <!-- PARKING HEADER -->

        <div class="section-head parking-heading">

          <div>

            <div class="eyebrow">
              THÔNG TIN BÃI XE
            </div>

            <h2>Tình trạng bãi xe</h2>

            <p class="lead">

              Theo dõi và lựa chọn chỗ đỗ
              đang khả dụng.

            </p>

          </div>

          <button
            pButton
            type="button"
            severity="secondary"
            [outlined]="true"
            [disabled]="loading()"
            (click)="loadSlots()"
          >

            <i
              class="pi pi-refresh"
              [class.pi-spin]="loading()"
            ></i>

            Làm mới

          </button>

        </div>

        <!-- REALTIME STATUS -->

        <div class="parking-realtime">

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

              Đồng bộ HTTP:
              {{ formatDate(lastUpdated()) }}

            </span>

          }

          @if (lastRealtimeUpdate()) {

            <span>

              Realtime:
              {{ formatDate(lastRealtimeUpdate()) }}

            </span>

          }

        </div>

        <!-- WARNING -->

        @if (
          websocketService.status() !== 'CONNECTED'
        ) {

          <div class="parking-warning">

            <i class="pi pi-info-circle"></i>

            Kết nối Realtime chưa sẵn sàng.
            Hệ thống sẽ thử cập nhật qua HTTP.

          </div>

        }

        <!-- ERROR -->

        @if (errorMessage()) {

          <div class="parking-error">

            <strong>
              Không thể đồng bộ dữ liệu bãi xe
            </strong>

            <p>{{ errorMessage() }}</p>

            <span>

              Dữ liệu đang hiển thị có thể thuộc
              lần cập nhật trước.

            </span>

          </div>

        }

        <!-- LOADING -->

        @if (loading()) {

          <div class="parking-loading">

            <i class="pi pi-spin pi-spinner"></i>

            Đang cập nhật tình trạng bãi xe...

          </div>

        }

        <!-- STATISTICS -->

        <section class="parking-statistics">

          <article class="stat-card">

            <div class="stat-label">

              <i class="pi pi-th-large"></i>

              Tổng số slot

            </div>

            <strong class="stat-number">

              {{ slotsLoaded() ? totalSlots() : '—' }}

            </strong>

          </article>

          <article class="stat-card available">

            <div class="stat-label">

              <i class="pi pi-check-circle"></i>

              Còn trống

            </div>

            <strong class="stat-number">

              {{ slotsLoaded() ? availableSlots() : '—' }}

            </strong>

          </article>

          <article class="stat-card reserved">

            <div class="stat-label">

              <i class="pi pi-clock"></i>

              Đã đặt

            </div>

            <strong class="stat-number">

              {{ slotsLoaded() ? reservedSlots() : '—' }}

            </strong>

          </article>

          <article class="stat-card occupied">

            <div class="stat-label">

              <i class="pi pi-car"></i>

              Có xe

            </div>

            <strong class="stat-number">

              {{ slotsLoaded() ? occupiedSlots() : '—' }}

            </strong>

          </article>

        </section>

        <!-- PARKING OVERVIEW -->

        @if (slotsLoaded()) {

          <section class="parking-overview">

            <div class="overview-heading">

              <div>

                <h3>Smart Parking IoT</h3>

                <p class="lead">

                  Bãi xe được giám sát bằng
                  hệ thống cảm biến IoT.

                </p>

              </div>

              <div class="availability-label">

                {{ availableSlots() }}/{{ totalSlots() }}

                chỗ trống

              </div>

            </div>

            <div class="capacity-bar">

              <div
                class="capacity-available"
                [style.width.%]="availableRate()"
              ></div>

              <div
                class="capacity-reserved"
                [style.width.%]="reservedRate()"
              ></div>

              <div
                class="capacity-occupied"
                [style.width.%]="occupiedRate()"
              ></div>

            </div>

            <div class="slot-legend">

              <span>

                <i class="legend-dot available"></i>

                Còn trống

              </span>

              <span>

                <i class="legend-dot reserved"></i>

                Đã đặt

              </span>

              <span>

                <i class="legend-dot occupied"></i>

                Có xe

              </span>

            </div>

            <div class="overview-footer">

              <span>

                Tỷ lệ có xe:
                {{ occupiedRate().toFixed(0) }}%

              </span>

              <button
                pButton
                type="button"
                icon="pi pi-arrow-right"
                iconPos="right"
                [disabled]="!canBook()"
                (click)="goBooking()"
              >
                Đặt chỗ
              </button>

            </div>

          </section>

        }

        <!-- SLOT GRID -->

        <section class="slot-section">

          <div class="section-head">

            <div>

              <h2>Sơ đồ chỗ đỗ</h2>

              <p class="lead">

                Chọn một vị trí còn trống
                để tiếp tục đặt chỗ.

              </p>

            </div>

          </div>

          @if (
            slotsLoaded() &&
            slots().length === 0
          ) {

            <div class="empty-slots">

              <i class="pi pi-inbox"></i>

              <p>Chưa có slot trong hệ thống.</p>

            </div>

          }

          <div class="slot-grid">

            @for (slot of slots(); track slot.id) {

              <button
                type="button"
                class="slot-card"

                [class.available]="
                  slot.status === 'AVAILABLE'
                "

                [class.reserved]="
                  slot.status === 'RESERVED'
                "

                [class.occupied]="
                  slot.status === 'OCCUPIED'
                "

                [disabled]="
                  !canBook() ||
                  slot.status !== 'AVAILABLE'
                "

                (click)="goBooking(slot.id)"
              >

                <strong class="slot-code">

                  {{ slot.code }}

                </strong>

                <i
                  class="slot-icon pi"
                  [ngClass]="getSlotIcon(slot.status)"
                ></i>

                <span class="slot-status">

                  {{ getSlotStatusLabel(slot.status) }}

                </span>

                @if (slot.status === 'AVAILABLE') {

                  <span class="slot-action">

                    Chọn vị trí

                  </span>

                }

              </button>

            }

          </div>

        </section>

        @if (
          slotsLoaded() &&
          availableSlots() === 0 &&
          !loading()
        ) {

          <div class="parking-warning">

            Hiện tại không có chỗ đỗ khả dụng.
            Vui lòng quay lại sau.

          </div>

        }

      </main>

    </div>
  `,

  styles: [`

    .parking-heading {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 16px;
    }

    .parking-realtime {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px 20px;
      padding: 12px 15px;
      margin: 16px 0;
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
    }

    .parking-warning,
    .parking-error,
    .parking-loading {
      padding: 14px 16px;
      margin: 16px 0;
      border-radius: 8px;
      font-size: 13px;
      line-height: 1.6;
    }

    .parking-warning {
      background: #fffbeb;
      color: #92400e;
      border: 1px solid #fde68a;
    }

    .parking-error {
      background: #fef2f2;
      color: #b91c1c;
      border: 1px solid #fecaca;
    }

    .parking-error p {
      margin: 8px 0;
    }

    .parking-loading {
      background: #f1f5f9;
      color: #475569;
    }

    .parking-statistics {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 16px;
      margin: 20px 0;
    }

    .stat-card {
      padding: 20px;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      background: #fff;
    }

    .stat-label {
      display: flex;
      align-items: center;
      gap: 8px;
      color: #64748b;
      font-size: 13px;
    }

    .stat-number {
      display: block;
      margin-top: 12px;
      color: #334155;
      font-size: 32px;
    }

    .stat-card.available .stat-number {
      color: #16a34a;
    }

    .stat-card.reserved .stat-number {
      color: #d97706;
    }

    .stat-card.occupied .stat-number {
      color: #dc2626;
    }

    .parking-overview {
      padding: 24px;
      margin: 24px 0;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      background: #fff;
    }

    .overview-heading {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 16px;
    }

    .overview-heading h3 {
      margin: 0 0 8px;
    }

    .availability-label {
      padding: 8px 12px;
      border-radius: 6px;
      background: #f0fdf4;
      color: #15803d;
      font-size: 13px;
      font-weight: 600;
    }

    .capacity-bar {
      display: flex;
      height: 12px;
      margin: 24px 0 16px;
      overflow: hidden;
      border-radius: 20px;
      background: #e2e8f0;
    }

    .capacity-available {
      background: #22c55e;
    }

    .capacity-reserved {
      background: #f59e0b;
    }

    .capacity-occupied {
      background: #ef4444;
    }

    .capacity-bar > div {
      transition: width .3s ease;
    }

    .slot-legend {
      display: flex;
      flex-wrap: wrap;
      gap: 16px;
      font-size: 12px;
      color: #64748b;
    }

    .slot-legend span {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .legend-dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
    }

    .legend-dot.available {
      background: #22c55e;
    }

    .legend-dot.reserved {
      background: #f59e0b;
    }

    .legend-dot.occupied {
      background: #ef4444;
    }

    .overview-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
      margin-top: 24px;
      color: #64748b;
      font-size: 13px;
    }

    .slot-section {
      margin: 30px 0;
    }

    .slot-grid {
      display: grid;
      grid-template-columns: repeat(
        auto-fill,
        minmax(130px, 1fr)
      );
      gap: 14px;
      margin-top: 20px;
    }

    .slot-card {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      min-height: 160px;
      padding: 16px 10px;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      background: #fff;
      font-family: inherit;
      transition: transform .2s ease;
    }

    .slot-card.available {
      border-color: #86efac;
      background: #f0fdf4;
      color: #15803d;
      cursor: pointer;
    }

    .slot-card.reserved {
      border-color: #fcd34d;
      background: #fffbeb;
      color: #b45309;
    }

    .slot-card.occupied {
      border-color: #fca5a5;
      background: #fef2f2;
      color: #b91c1c;
    }

    .slot-card.available:not(:disabled):hover {
      transform: translateY(-3px);
      border-color: #16a34a;
    }

    .slot-card:disabled {
      cursor: not-allowed;
    }

    .slot-code {
      font-size: 16px;
    }

    .slot-icon {
      font-size: 30px;
    }

    .slot-status {
      font-size: 12px;
      font-weight: 500;
    }

    .slot-action {
      font-size: 11px;
      text-decoration: underline;
    }

    .empty-slots {
      padding: 40px;
      text-align: center;
      color: #64748b;
    }

    .empty-slots i {
      font-size: 30px;
    }

    @media (max-width: 900px) {

      .parking-statistics {
        grid-template-columns: repeat(2, 1fr);
      }

    }

    @media (max-width: 480px) {

      .stat-card {
        padding: 14px;
      }

      .slot-grid {
        grid-template-columns: repeat(2, 1fr);
      }

      .parking-overview {
        padding: 16px;
      }

    }

  `]

})
export class HomeComponent implements OnInit {

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  private readonly destroyRef = inject(DestroyRef);

  private readonly router = inject(Router);

  private readonly auth = inject(AuthService);

  private readonly slotService = inject(SlotService);

  readonly websocketService = inject(WebsocketService);

  private readonly connectionStatus$ =
    toObservable(this.websocketService.status);

  // ==========================
  // REFRESH MANAGEMENT
  // ==========================

  private readonly refreshSubject =
    new Subject<void>();

  private refreshPending = false;

  // ==========================
  // STATE
  // ==========================

  readonly slots = signal<ParkingSlot[]>([]);

  readonly loading = signal(false);

  readonly slotsLoaded = signal(false);

  readonly slotsReady = signal(false);

  readonly isLoggedIn = signal(false);

  readonly errorMessage = signal('');

  readonly lastUpdated =
    signal<string | null>(null);

  readonly lastRealtimeUpdate =
    signal<string | null>(null);

  // ==========================
  // COMPUTED STATISTICS
  // ==========================

  readonly totalSlots = computed(() =>

    this.slots().length

  );

  readonly availableSlots = computed(() =>

    this.slots().filter(

      slot => slot.status === 'AVAILABLE'

    ).length

  );

  readonly reservedSlots = computed(() =>

    this.slots().filter(

      slot => slot.status === 'RESERVED'

    ).length

  );

  readonly occupiedSlots = computed(() =>

    this.slots().filter(

      slot => slot.status === 'OCCUPIED'

    ).length

  );

  readonly availableRate = computed(() =>

    this.totalSlots() > 0

      ? this.availableSlots() /
        this.totalSlots() * 100

      : 0

  );

  readonly reservedRate = computed(() =>

    this.totalSlots() > 0

      ? this.reservedSlots() /
        this.totalSlots() * 100

      : 0

  );

  readonly occupiedRate = computed(() =>

    this.totalSlots() > 0

      ? this.occupiedSlots() /
        this.totalSlots() * 100

      : 0

  );

  readonly canBook = computed(() =>

    this.slotsReady() &&
    !this.loading() &&
    !this.errorMessage() &&
    this.availableSlots() > 0

  );

  // ==========================
  // INITIALIZATION
  // ==========================

  ngOnInit(): void {

    this.checkLoginStatus();

    this.setupRefreshPipeline();

    this.setupRealtimeListeners();

    this.setupFallbackRefresh();

    this.loadSlots();

  }

  // ==========================
  // AUTHENTICATION
  // ==========================

  checkLoginStatus(): void {

    const user = this.auth.getCurrentUser();

    this.isLoggedIn.set(

      this.auth.isLoggedIn() &&
      !!user &&
      user.is_active !== false

    );

  }

  goLogin(): void {

    this.router.navigateByUrl('/login');

  }

  logout(): void {

    this.auth.logout();

    this.isLoggedIn.set(false);

    this.router.navigateByUrl('/home');

  }

  // ==========================
  // NAVIGATION
  // ==========================

  goBooking(slotId?: number): void {

    if (!this.canBook()) return;

    if (slotId !== undefined) {

      const selectedSlot = this.slots().find(

        slot => slot.id === slotId

      );

      if (
        !selectedSlot ||
        selectedSlot.status !== 'AVAILABLE'
      ) {

        this.requestRefresh();

        return;

      }

    }

    this.checkLoginStatus();

    if (!this.isLoggedIn()) {

      this.goLogin();

      return;

    }

    if (!this.auth.hasRole('user')) {

      const user = this.auth.getCurrentUser();

      this.router.navigateByUrl(

        user?.role === 'admin'

          ? '/admin/dashboard'

          : '/admin/check-in'

      );

      return;

    }

    this.router.navigate(['/booking'], {

      queryParams:

        slotId !== undefined

          ? { slotId: slotId }

          : {}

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
  // REFRESH PIPELINE
  // ==========================

  private setupRefreshPipeline(): void {

    this.refreshSubject
      .pipe(

        auditTime(1500),

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        this.loadSlots();

      });

  }

  private requestRefresh(): void {

    if (this.destroyRef.destroyed) return;

    this.slotsReady.set(false);

    if (this.loading()) {

      this.refreshPending = true;

      return;

    }

    this.refreshSubject.next();

  }

  // ==========================
  // HTTP DATA
  // ==========================

  loadSlots(): void {

    if (this.destroyRef.destroyed) return;

    if (this.loading()) {

      this.refreshPending = true;

      return;

    }

    this.refreshPending = false;

    this.loading.set(true);

    this.slotsReady.set(false);

    this.errorMessage.set('');

    this.slotService.getSlots()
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

        next: data => {

          const sortedSlots = [...data].sort(

            (a, b) => a.code.localeCompare(

              b.code,

              undefined,

              { numeric: true }

            )

          );

          this.slots.set(sortedSlots);

          this.slotsLoaded.set(true);

          this.slotsReady.set(

            !this.refreshPending

          );

          this.lastUpdated.set(

            new Date().toISOString()

          );

        },

        error: err => {

          this.slotsReady.set(false);

          this.errorMessage.set(

            this.getErrorMessage(err)

          );

        }

      });

  }

  // ==========================
  // WEBSOCKET LISTENERS
  // ==========================

  private setupRealtimeListeners(): void {

    this.websocketService
      .on('SLOT_UPDATED')
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(data => {

        this.updateSlotRealtime(data);

      });

    this.connectionStatus$
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(status => {

        if (status === 'CONNECTED') {

          // Đồng bộ lại khi kết nối thành công,
          // kể cả reconnect thủ công.

          this.requestRefresh();

        } else {

          this.slotsReady.set(false);

        }

      });

  }

  // ==========================
  // UPDATE SINGLE SLOT
  // ==========================

  private updateSlotRealtime(
    data: SlotUpdatedData
  ): void {

    const validStatuses: SlotStatus[] = [

      'AVAILABLE',

      'RESERVED',

      'OCCUPIED'

    ];

    if (

      !data ||

      !Number.isInteger(data.id) ||

      typeof data.code !== 'string' ||

      !Number.isFinite(data.distance_cm) ||

      !validStatuses.includes(data.status)

    ) {

      this.requestRefresh();

      return;

    }

    this.lastRealtimeUpdate.set(

      new Date().toISOString()

    );

    if (this.loading()) {

      // Không ghi đè snapshot đang được tải.

      this.refreshPending = true;

      return;

    }

    if (!this.slotsReady()) {

      this.requestRefresh();

      return;

    }

    const existingSlot = this.slots().find(

      slot => slot.id === data.id

    );

    if (!existingSlot) {

      // Có thể Backend vừa tạo slot mới.

      this.requestRefresh();

      return;

    }

    this.slots.update(slots =>

      slots.map(slot =>

        slot.id === data.id

          ? {

              ...slot,

              code: data.code,

              status: data.status,

              distance_cm: data.distance_cm

            }

          : slot

      )

    );

  }

  // ==========================
  // FALLBACK REFRESH
  // ==========================

  private setupFallbackRefresh(): void {

    interval(30000)
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        if (

          !this.loading() &&

          (

            this.websocketService.status()
              !== 'CONNECTED' ||

            !this.slotsReady()

          )

        ) {

          this.requestRefresh();

        }

      });

  }

  // ==========================
  // DISPLAY HELPERS
  // ==========================

  getSlotStatusLabel(status: SlotStatus): string {

    const labels: Record<SlotStatus, string> = {

      AVAILABLE: 'Còn trống',

      RESERVED: 'Đã đặt',

      OCCUPIED: 'Có xe'

    };

    return labels[status] ?? status;

  }

  getSlotIcon(status: SlotStatus): string {

    const icons: Record<SlotStatus, string> = {

      AVAILABLE: 'pi-check-circle',

      RESERVED: 'pi-clock',

      OCCUPIED: 'pi-car'

    };

    return icons[status] ?? 'pi-question-circle';

  }

  formatDate(value?: string | null): string {

    if (!value) return '—';

    const normalized =

      /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)

        ? value

        : value + 'Z';

    const date = new Date(normalized);

    if (Number.isNaN(date.getTime())) {

      return '—';

    }

    return date.toLocaleString('vi-VN', {

      timeZone: 'Asia/Ho_Chi_Minh'

    });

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

      return 'Phiên đăng nhập không hợp lệ.';

    }

    if (err?.status === 403) {

      return 'Không có quyền truy cập dữ liệu.';

    }

    const detail = err?.error?.detail;

    if (typeof detail === 'string') {

      return detail;

    }

    return 'Không thể tải danh sách chỗ đỗ.';

  }

}
