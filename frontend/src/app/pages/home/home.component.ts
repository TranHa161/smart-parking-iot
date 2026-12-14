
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
  Router
} from '@angular/router';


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

import { ConfigService } from '../../services/config.service';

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
    CommonModule
  ],

  template: `
    <div class="shell">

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

              Giữ chỗ trước, đến nơi đưa mã QR là vào.

            </p>

            @if (configService.config(); as cfg) {
              <div class="pricing-pill" role="note">
                <i class="pi pi-tag"></i>
                <span>
                  {{ configService.formatHourlyRate(cfg.hourly_rate) }}/giờ,
                  giữ chỗ {{ cfg.booking_expiration_minutes }} phút
                </span>
              </div>
            }

            <div style="margin-top:26px">

              <button
                class="app-button"
                type="button"
                [disabled]="!canBook()"
                (click)="goBooking()"
              >
                Đặt chỗ ngay
              </button>

            </div>

          </div>

          <div class="hero-art">

            <div class="circle"></div>

            <i class="pi pi-car big-icon"></i>

          </div>

        </section>

        <!-- PARKING HEADER -->

        

        <!-- REALTIME STATUS -->

        

        <!-- WARNING -->

        

        <!-- ERROR -->

        @if (errorMessage()) {
          <div class="parking-error" role="alert">
            <span>{{ errorMessage() }} Số chỗ bên dưới có thể đã cũ.</span>
            <button type="button" class="retry" [disabled]="loading()" (click)="loadSlots()">Tải lại</button>
          </div>
        }

        <!-- LOADING -->

        

        <!-- STATISTICS -->

        

        <!-- PARKING OVERVIEW -->

        

        <!-- SLOT GRID -->

        <section class="slot-section">

          <div class="section-head">
            <h2>Chọn chỗ đỗ</h2>
            @if (slotsLoaded()) {
              <strong class="availability-label" [class.full]="availableSlots() === 0">
                Còn {{ availableSlots() }}/{{ totalSlots() }} chỗ
              </strong>
            }
          </div>

          @if (!slotsLoaded() && loading()) {
            <p class="lead">Đang tải...</p>
          }

          @if (
            slotsLoaded() &&
            slots().length === 0
          ) {

            <div class="empty-slots">

              <i class="pi pi-inbox"></i>

              <p>Bãi chưa có chỗ đỗ nào.</p>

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

            Bãi đã hết chỗ, vui lòng quay lại sau.

          </div>

        }

      </main>

    </div>
  `,

  styles: [`

    .pricing-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      margin-top: 16px;
      padding: 8px 14px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.14);
      border: 1px solid rgba(255, 255, 255, 0.25);
      color: #ecfdf5;
      font-size: 14px;
      font-weight: 500;
    }

    .parking-warning,
    .parking-error,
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

    .availability-label {
      padding: 8px 12px;
      border-radius: 6px;
      background: #f0fdf4;
      color: #15803d;
      font-size: 14px;
      font-weight: 600;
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
      font-size: 14px;
      font-weight: 500;
    }

    .empty-slots {
      padding: 40px;
      text-align: center;
      color: #64748b;
    }

    .empty-slots i {
      font-size: 30px;
    }

    @media (max-width: 480px) {

      .slot-grid {
        grid-template-columns: repeat(2, 1fr);
      }

    }

    .section-head { align-items: center; }
    .section-head h2 { margin: 0; }
    .availability-label { font-size: 16px; }
    .availability-label.full { background: #fef2f2; color: #b91c1c; }
    .parking-error { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .retry { min-height: 40px; padding: 0 14px; border: 1px solid #fecaca; background: #fff; color: inherit; font-weight: 600; cursor: pointer; }
    .slot-code { font-size: 22px; }
    .slot-card { min-height: 140px; }
  `]

})
export class HomeComponent implements OnInit {

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  private readonly destroyRef = inject(DestroyRef);

  private readonly router = inject(Router);

  private readonly auth = inject(AuthService);

  readonly configService = inject(ConfigService);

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

    this.configService.loadConfig()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe();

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
      const returnUrl =
        slotId !== undefined ? `/booking?slotId=${slotId}` : '/booking';
      this.router.navigate(['/login'], { queryParams: { returnUrl } });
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

      return 'Phiên đăng nhập không hợp lệ.';

    }

    if (httpErr?.status === 403) {

      return 'Không có quyền truy cập dữ liệu.';

    }

    const detail = httpErr?.error?.detail;

    if (typeof detail === 'string') {

      return detail;

    }

    return 'Không thể tải danh sách chỗ đỗ.';

  }

}
