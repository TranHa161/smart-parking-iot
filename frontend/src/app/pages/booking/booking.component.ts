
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
  ActivatedRoute
} from '@angular/router';

import { FormsModule } from '@angular/forms';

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

import {
  BookingResponse,
  ParkingSlot,
  SlotStatus
} from '../../models/parking.models';

import {
  SlotUpdatedData
} from '../../models/websocket.models';

import { SlotService } from '../../services/slot.service';

import { BookingService } from '../../services/booking.service';

import { AuthService } from '../../services/auth.service';

import { ConfigService } from '../../services/config.service';

import {
  WebsocketService
} from '../../services/websocket.service';

import { formatVnDate } from '../../shared/date.util';

@Component({
  selector: 'app-booking',

  standalone: true,

  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    ButtonModule
  ],

  template: `
    <div class="shell">

      <main class="page">

        <div class="eyebrow">
          ĐẶT CHỖ TRƯỚC
        </div>

        <h1>Đăng ký slot gửi xe</h1>

        <p class="lead">

          Chọn vị trí đỗ xe còn trống
          và nhập biển số xe của bạn.

        </p>

        <!-- STEPPER -->

        <div class="stepper">

          <div class="step active">

            <span class="step-num">1</span>

            <span>Chọn thông tin</span>

          </div>

          <div class="step-line"></div>

          <div
            class="step"
            [class.active]="submitting()"
          >

            <span class="step-num">2</span>

            <span>Xác nhận</span>

          </div>

          <div class="step-line"></div>

          <div class="step">

            <span class="step-num">3</span>

            <span>Mã QR</span>

          </div>

        </div>

        <!-- REALTIME STATUS -->

        <div class="booking-realtime">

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

          <button
            pButton
            type="button"
            severity="secondary"
            [outlined]="true"
            [disabled]="loadingSlots() || submitting()"
            (click)="loadSlots()"
          >

            <i
              class="pi pi-refresh"
              [class.pi-spin]="loadingSlots()"
            ></i>

            Làm mới

          </button>

        </div>

        @if (
          websocketService.status() !== 'CONNECTED'
        ) {

          <div class="booking-warning">

            <i class="pi pi-info-circle"></i>

            Realtime chưa kết nối.
            Hệ thống sẽ cập nhật danh sách
            slot qua HTTP.

          </div>

        }

        @if (loadError()) {

          <div class="booking-error">

            <strong>
              Không thể đồng bộ danh sách slot
            </strong>

            <p>{{ loadError() }}</p>

            <span>

              Vui lòng làm mới dữ liệu
              trước khi đặt chỗ.

            </span>

          </div>

        }

        @if (activeBooking(); as current) {
          <section class="panel active-booking-card" role="status">
            <div class="eyebrow">VÉ ĐANG HOẠT ĐỘNG</div>
            <h2>Bạn đang có vé #BK-{{ current.id }}</h2>
            <p class="lead">
              Mỗi tài khoản chỉ có thể giữ một chỗ hoặc gửi một xe tại cùng một thời điểm.
            </p>

            <div class="active-booking-meta">
              <div>
                <span>Vị trí</span>
                <strong>{{ current.slot_code || ('Slot #' + current.slot_id) }}</strong>
              </div>
              <div>
                <span>Trạng thái</span>
                <strong>{{ getActiveStatusLabel(current) }}</strong>
              </div>
              <div>
                <span>Hạn QR / Tạo lúc</span>
                <strong>{{ formatDate(current.status === 'PENDING' ? current.expires_at : current.created_at) }}</strong>
              </div>
            </div>

            <div class="active-booking-actions">
              <button
                pButton
                type="button"
                icon="pi pi-qrcode"
                (click)="openActiveBooking(current)"
              >
                Xem vé / Mã QR
              </button>
              <a class="history-link-btn" routerLink="/history">
                Xem lịch sử đặt chỗ
              </a>
            </div>
          </section>
        } @else {

        <!-- BOOKING LAYOUT -->

        <div class="booking-layout">

          <!-- BOOKING FORM -->

          <section class="panel">

            <h2>Thông tin đặt chỗ</h2>

            <p
              class="lead"
              style="margin-bottom: 24px"
            >

              Chọn một slot đang khả dụng
              trong hệ thống.

            </p>

            <!-- SLOT STATISTICS -->

            <div class="booking-statistics">

              <div class="booking-stat available">

                <span>Còn trống</span>

                <strong>
                  {{ slotsLoaded() ? availableCount() : '—' }}
                </strong>

              </div>

              <div class="booking-stat reserved">

                <span>Đã đặt</span>

                <strong>
                  {{ slotsLoaded() ? reservedCount() : '—' }}
                </strong>

              </div>

              <div class="booking-stat occupied">

                <span>Có xe</span>

                <strong>
                  {{ slotsLoaded() ? occupiedCount() : '—' }}
                </strong>

              </div>

            </div>

            <!-- SLOT SELECTION -->

            <div class="form-field">

              <label>Chọn slot *</label>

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

                <span>
                  <i class="legend-dot selected"></i>
                  Đang chọn
                </span>

              </div>

              @if (loadingSlots()) {

                <p class="lead">

                  <i class="pi pi-spin pi-spinner"></i>

                  Đang cập nhật danh sách slot...

                </p>

              }

              <div class="slot-grid">

                @for (slot of slots(); track slot.id) {

                  <button
                    type="button"
                    class="slot-button"

                    [class.available]="
                      slot.status === 'AVAILABLE'
                    "

                    [class.reserved]="
                      slot.status === 'RESERVED'
                    "

                    [class.occupied]="
                      slot.status === 'OCCUPIED'
                    "

                    [class.selected]="
                      selectedSlotId() === slot.id
                    "

                    [disabled]="
                      !slotsReady() ||
                      loadingSlots() ||
                      submitting() ||
                      slot.status !== 'AVAILABLE'
                    "

                    (click)="selectSlot(slot)"
                  >

                    <i
                      class="pi"
                      [ngClass]="getSlotIcon(slot.status)"
                    ></i>

                    <strong>{{ slot.code }}</strong>

                    <small>

                      {{ getSlotStatusLabel(slot.status) }}

                    </small>

                    @if (
                      selectedSlotId() === slot.id
                    ) {

                      <i class="pi pi-check-circle"></i>

                    }

                  </button>

                }

              </div>

              @if (
                slotsLoaded() &&
                slots().length === 0
              ) {

                <p class="lead">

                  Hiện không có slot nào
                  trong hệ thống.

                </p>

              }

              @if (
                slotsLoaded() &&
                availableCount() === 0 &&
                !loadingSlots()
              ) {

                <div class="booking-warning">

                  Bãi xe hiện không có
                  chỗ đỗ khả dụng.

                </div>

              }

            </div>

            <!-- LICENSE PLATE -->

            <div class="form-field">

              <label for="plate">

                Biển số xe (không bắt buộc)

              </label>

              <input
                class="native-input"
                id="plate"
                [(ngModel)]="plate"
                maxlength="20"
                [disabled]="submitting()"
                placeholder="Ví dụ: 30A-123.45"
              />

            </div>

            <!-- BOOKING MESSAGE -->

            @if (selectionMessage()) {

              <div class="booking-warning">

                <i class="pi pi-info-circle"></i>

                {{ selectionMessage() }}

              </div>

            }

            @if (error()) {

              <p class="error-text" role="alert">

                {{ error() }}

              </p>

            }

            <!-- UNCERTAIN BOOKING -->

            @if (bookingUncertain()) {

              <div class="booking-warning">

                <strong>

                  Chưa xác định được kết quả đặt chỗ.

                </strong>

                <p>

                  Vui lòng kiểm tra lịch sử đặt chỗ
                  trước khi gửi yêu cầu mới.

                </p>

                <a routerLink="/history">

                  Kiểm tra lịch sử đặt chỗ

                </a>

              </div>

            }

            <!-- CONFIRM BUTTON -->

            <button
              pButton
              type="button"
              icon="pi pi-arrow-right"
              iconPos="right"
              [disabled]="!canConfirm()"
              (click)="confirm()"
            >

              {{
                submitting()
                  ? 'Đang xử lý...'
                  : 'Xác nhận đặt chỗ'
              }}

            </button>

          </section>

          <!-- BOOKING SUMMARY -->

          <aside class="panel">

            <h2>Tóm tắt đặt chỗ</h2>

            <p
              class="lead"
              style="margin-bottom: 18px"
            >

              Kiểm tra thông tin trước
              khi xác nhận.

            </p>

            <div class="summary-row">

              <span>Bãi xe</span>

              <strong>Smart Parking IoT</strong>

            </div>

            <div class="summary-row">

              <span>Slot</span>

              <strong>

                {{ selectedSlot()?.code || 'Chưa chọn' }}

              </strong>

            </div>

            <div class="summary-row">

              <span>Trạng thái</span>

              <strong
                [class.available-text]="
                  selectedSlot()?.status === 'AVAILABLE'
                "
              >

                {{
                  selectedSlot()
                    ? getSlotStatusLabel(
                        selectedSlot()!.status
                      )
                    : 'Chưa chọn'
                }}

              </strong>

            </div>

            <div class="summary-row">

              <span>Biển số xe</span>

              <strong>

                {{ plate.trim() || 'Chưa nhập' }}

              </strong>

            </div>

            @if (configService.config(); as cfg) {
              <div class="summary-row">
                <span>Phí gửi xe</span>
                <strong>{{ configService.formatHourlyRate(cfg.hourly_rate) }}/giờ</strong>
              </div>

              <div class="summary-row">
                <span>Thời hạn giữ chỗ</span>
                <strong>{{ cfg.booking_expiration_minutes }} phút</strong>
              </div>
            }

            <div class="notice">

              <i class="pi pi-info-circle"></i>

              <span>
                @if (configService.config(); as cfg) {
                  Giá gửi xe {{ configService.formatHourlyRate(cfg.hourly_rate) }}/giờ, làm tròn lên theo giờ.
                  Sau khi đặt chỗ thành công, mã QR có hiệu lực trong {{ cfg.booking_expiration_minutes }} phút.
                } @else {
                  Sau khi đặt chỗ thành công, hệ thống sẽ cấp mã QR.
                  Bạn cần xuất trình mã QR tại cổng trong thời hạn được quy định.
                }
              </span>

            </div>

            <div class="booking-warning">

              <i class="pi pi-clock"></i>

              Việc chọn slot chưa giữ chỗ.

              Vị trí chỉ được giữ khi Backend
              xác nhận đặt chỗ thành công.

            </div>

          </aside>

        </div>
        }

      </main>

    </div>
  `,

  styles: [`

    .booking-realtime {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px 20px;
      padding: 12px 15px;
      margin: 20px 0;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      background: #f8fafc;
      color: #64748b;
      font-size: 12px;
    }

    .booking-realtime button {
      margin-left: auto;
    }

    .active-booking-card {
      margin-top: 12px;
      border-color: #99f6e4;
      background: #f0fdfa;
    }

    .active-booking-meta {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 14px;
      margin: 20px 0;
      padding: 16px;
      border-radius: 10px;
      background: #ffffff;
      border: 1px solid #ccfbf1;
    }

    .active-booking-meta span {
      display: block;
      font-size: 12px;
      color: #64748b;
      margin-bottom: 4px;
    }

    .active-booking-meta strong {
      font-size: 14px;
      color: #172b3a;
    }

    .active-booking-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
    }

    .history-link-btn {
      padding: 10px 16px;
      border-radius: 10px;
      border: 1px solid #cbd5e1;
      background: #fff;
      color: #334155;
      font-weight: 600;
      font-size: 13px;
    }

    @media (max-width: 640px) {
      .active-booking-meta {
        grid-template-columns: 1fr;
      }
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

    .booking-warning,
    .booking-error {
      padding: 12px 14px;
      margin: 14px 0;
      border-radius: 7px;
      font-size: 12px;
      line-height: 1.7;
    }

    .booking-warning {
      background: #fffbeb;
      border: 1px solid #fde68a;
      color: #92400e;
    }

    .booking-error {
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #b91c1c;
    }

    .booking-warning p,
    .booking-error p {
      margin: 8px 0;
    }

    .booking-statistics {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      margin-bottom: 24px;
    }

    .booking-stat {
      padding: 14px;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      text-align: center;
    }

    .booking-stat span {
      display: block;
      font-size: 12px;
    }

    .booking-stat strong {
      display: block;
      margin-top: 8px;
      font-size: 25px;
    }

    .booking-stat.available {
      color: #15803d;
      background: #f0fdf4;
      border-color: #bbf7d0;
    }

    .booking-stat.reserved {
      color: #b45309;
      background: #fffbeb;
      border-color: #fde68a;
    }

    .booking-stat.occupied {
      color: #b91c1c;
      background: #fef2f2;
      border-color: #fecaca;
    }

    .slot-legend {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      margin: 14px 0;
      font-size: 11px;
      color: #64748b;
    }

    .slot-legend span {
      display: flex;
      align-items: center;
      gap: 5px;
    }

    .legend-dot {
      width: 8px;
      height: 8px;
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

    .legend-dot.selected {
      background: #2563eb;
    }

    .slot-grid {
      display: grid;
      grid-template-columns: repeat(
        auto-fill,
        minmax(95px, 1fr)
      );
      gap: 12px;
    }

    .slot-button {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      min-height: 100px;
      padding: 12px 8px;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      font-family: inherit;
    }

    .slot-button > i {
      font-size: 20px;
    }

    .slot-button small {
      font-size: 10px;
    }

    .slot-button.available {
      color: #15803d;
      background: #f0fdf4;
      border-color: #86efac;
      cursor: pointer;
    }

    .slot-button.reserved {
      color: #b45309;
      background: #fffbeb;
      border-color: #fcd34d;
    }

    .slot-button.occupied {
      color: #b91c1c;
      background: #fef2f2;
      border-color: #fca5a5;
    }

    .slot-button.selected {
      color: #1d4ed8;
      background: #eff6ff;
      border: 2px solid #2563eb;
    }

    .slot-button:disabled {
      cursor: not-allowed;
      opacity: .75;
    }

    .available-text {
      color: #15803d;
    }

    @media (max-width: 600px) {

      .booking-realtime {
        align-items: flex-start;
      }

      .booking-realtime button {
        margin-left: 0;
      }

      .booking-stat {
        padding: 10px;
      }

      .slot-grid {
        grid-template-columns: repeat(3, 1fr);
      }

    }

  `]

})
export class BookingComponent implements OnInit {

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  private readonly destroyRef = inject(DestroyRef);

  private readonly router = inject(Router);

  private readonly route = inject(ActivatedRoute);

  private readonly bookingService = inject(BookingService);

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

  private initialSlotId: number | null = null;

  // ==========================
  // STATE
  // ==========================

  readonly slots = signal<ParkingSlot[]>([]);

  readonly selectedSlotId =
    signal<number | null>(null);

  readonly loadingSlots = signal(false);

  readonly slotsLoaded = signal(false);

  readonly slotsReady = signal(false);

  readonly submitting = signal(false);

  readonly error = signal('');

  readonly loadError = signal('');

  readonly selectionMessage = signal('');

  readonly bookingUncertain = signal(false);

  readonly activeBooking = signal<BookingResponse | null>(null);

  readonly lastUpdated =
    signal<string | null>(null);

  readonly lastRealtimeUpdate =
    signal<string | null>(null);

  plate = '';

  // ==========================
  // COMPUTED DATA
  // ==========================

  readonly selectedSlot = computed(() =>

    this.slots().find(

      slot => slot.id === this.selectedSlotId()

    ) ?? null

  );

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

  readonly canConfirm = computed(() => {

    const slot = this.selectedSlot();

    return (

      this.slotsReady() &&

      !this.loadingSlots() &&

      !this.submitting() &&

      !this.loadError() &&

      !this.bookingUncertain() &&

      slot !== null &&

      slot.status === 'AVAILABLE'

    );

  });

  // ==========================
  // INITIALIZATION
  // ==========================

  ngOnInit(): void {

    if (!this.checkCustomerAccess()) {

      return;

    }

    this.configService.loadConfig()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe();

    this.checkActiveBooking();

    this.readInitialSlot();

    this.setupRefreshPipeline();

    this.setupRealtimeListeners();

    this.setupFallbackRefresh();

    this.loadSlots();

  }

  private checkActiveBooking(): void {
    this.bookingService
      .getMyBookings()
      .pipe(timeout(15000), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: bookings => {
          const active = bookings.find(item => {
            if (item.status === 'CANCELLED' || item.status === 'EXPIRED') {
              return false;
            }
            if (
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
          });
          this.activeBooking.set(active ?? null);
        },
        error: () => {
          // Nếu lỗi tải /bookings/me, vẫn giữ form cho khách dùng.
        }
      });
  }

  openActiveBooking(booking: BookingResponse): void {
    this.router.navigate(['/booking/confirmation'], {
      queryParams: { bookingId: booking.id },
      state: { booking }
    });
  }

  getActiveStatusLabel(booking: BookingResponse): string {
    if (booking.session_status === 'PARKING') return 'Đang gửi xe';
    if (booking.session_status === 'PAYMENT_PENDING') return 'Chờ thanh toán';
    if (booking.status === 'VERIFIED') return 'Đã cấp thẻ RFID';
    if (booking.status === 'CHECKED_IN') return 'Đã vào bãi';
    return 'Đang giữ chỗ (chờ quét QR)';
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
  // READ SLOT FROM HOME
  // ==========================

  private readInitialSlot(): void {

    const rawSlotId =

      this.route.snapshot.queryParamMap.get('slotId');

    if (rawSlotId === null) return;

    const slotId = Number(rawSlotId);

    if (

      !Number.isSafeInteger(slotId) ||

      slotId <= 0

    ) {

      this.selectionMessage.set(

        'Mã slot không hợp lệ. ' +

        'Vui lòng chọn vị trí khác.'

      );

      return;

    }

    this.initialSlotId = slotId;

  }

  private applyInitialSlot(): void {

    if (this.initialSlotId === null) return;

    const slotId = this.initialSlotId;

    // Chỉ tự động chọn một lần.

    this.initialSlotId = null;

    const slot = this.slots().find(

      item => item.id === slotId

    );

    if (slot?.status === 'AVAILABLE') {

      this.selectedSlotId.set(slot.id);

      return;

    }

    this.selectionMessage.set(

      'Vị trí đã chọn từ trang chủ ' +

      'không còn khả dụng. ' +

      'Vui lòng chọn slot khác.'

    );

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

    if (this.loadingSlots() || this.submitting()) {

      this.refreshPending = true;

      return;

    }

    this.refreshSubject.next();

  }

  private flushPendingRefresh(): void {

    if (

      this.refreshPending &&

      !this.loadingSlots() &&

      !this.submitting() &&

      !this.destroyRef.destroyed

    ) {

      this.refreshPending = false;

      this.requestRefresh();

    }

  }

  // ==========================
  // LOAD SLOTS FROM API
  // ==========================

  loadSlots(): void {

    if (this.destroyRef.destroyed) return;

    if (this.loadingSlots() || this.submitting()) {

      this.refreshPending = true;

      return;

    }

    this.refreshPending = false;

    this.loadingSlots.set(true);

    this.slotsReady.set(false);

    this.loadError.set('');

    this.slotService.getSlots()
      .pipe(

        timeout(15000),

        takeUntilDestroyed(this.destroyRef),

        finalize(() => {

          this.loadingSlots.set(false);

          this.flushPendingRefresh();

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

          this.applyInitialSlot();

          this.validateSelectedSlot();

          this.slotsReady.set(

            !this.refreshPending

          );

          this.lastUpdated.set(

            new Date().toISOString()

          );

        },

        error: err => {

          this.slotsReady.set(false);

          this.loadError.set(

            this.getErrorMessage(

              err,

              'Không thể tải danh sách slot.'

            )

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

    const existingSlot = this.slots().find(

      slot => slot.id === data.id

    );

    // Booking không cần cập nhật khoảng cách
    // nếu trạng thái và mã slot không thay đổi.

    if (

      existingSlot &&

      existingSlot.status === data.status &&

      existingSlot.code === data.code &&

      this.slotsReady() &&

      !this.loadingSlots() &&

      !this.submitting()

    ) {

      return;

    }

    if (this.loadingSlots() || this.submitting()) {

      this.refreshPending = true;

      return;

    }

    if (!existingSlot || !this.slotsReady()) {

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

    this.validateSelectedSlot();

  }

  // ==========================
  // VALIDATE SELECTED SLOT
  // ==========================

  private validateSelectedSlot(): void {

    if (this.submitting()) return;

    const selectedId = this.selectedSlotId();

    if (selectedId === null) return;

    const slot = this.selectedSlot();

    if (!slot || slot.status !== 'AVAILABLE') {

      this.selectedSlotId.set(null);

      this.selectionMessage.set(

        'Slot bạn đang chọn không còn khả dụng. ' +

        'Vui lòng chọn một vị trí khác.'

      );

    }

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

          !this.loadingSlots() &&

          !this.submitting() &&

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
  // SELECT SLOT
  // ==========================

  selectSlot(slot: ParkingSlot): void {

    if (

      !this.slotsReady() ||

      this.loadingSlots() ||

      this.submitting()

    ) {

      return;

    }

    const currentSlot = this.slots().find(

      item => item.id === slot.id

    );

    if (

      !currentSlot ||

      currentSlot.status !== 'AVAILABLE'

    ) {

      this.selectionMessage.set(

        'Slot này hiện không còn khả dụng.'

      );

      this.requestRefresh();

      return;

    }

    this.selectedSlotId.set(currentSlot.id);

    this.selectionMessage.set('');

    this.error.set('');

  }

  // ==========================
  // CONFIRM BOOKING
  // ==========================

  confirm(): void {

    if (this.submitting()) return;

    if (!this.checkCustomerAccess()) return;

    if (!this.canConfirm()) {

      this.error.set(

        'Vui lòng chọn một slot còn trống ' +

        'và kiểm tra trạng thái đồng bộ.'

      );

      return;

    }

    const slot = this.selectedSlot();

    if (!slot || slot.status !== 'AVAILABLE') {

      this.requestRefresh();

      return;

    }

    const licensePlate = this.plate.trim().toUpperCase();

    if (licensePlate.length > 20) {

      this.error.set(

        'Biển số xe không được vượt quá 20 ký tự.'

      );

      return;

    }

    if (
      licensePlate &&
      !/^[0-9]{2}[A-Z]{1,2}[0-9]?[\s.-]?[0-9]{3,5}(?:\.[0-9]{2})?$/.test(
        licensePlate
      )
    ) {
      this.error.set(
        'Biển số xe không đúng định dạng (ví dụ: 30A-123.45 hoặc 29B1-12345).'
      );
      return;
    }

    this.error.set('');

    this.selectionMessage.set('');

    this.submitting.set(true);

    this.slotsReady.set(false);

    this.bookingService.createBooking({

      slot_id: slot.id,

      license_plate: licensePlate || undefined

    })
    .pipe(

      timeout(20000),

      takeUntilDestroyed(this.destroyRef),

      finalize(() => {

        this.submitting.set(false);

        this.flushPendingRefresh();

      })

    )
    .subscribe({

      next: booking => {

        this.selectedSlotId.set(null);

        // Giữ Router State để tương thích
        // với ConfirmationComponent hiện tại.

        this.router.navigate(

          ['/booking/confirmation'],

          {

            queryParams: {

              bookingId: booking.id

            },

            state: {

              booking: booking

            }

          }

        ).then(navigated => {

          if (!navigated && !this.destroyRef.destroyed) {

            this.bookingUncertain.set(true);

            this.error.set(

              'Backend đã trả về thông tin đặt chỗ, ' +

              'nhưng không thể mở trang xác nhận. ' +

              'Vui lòng kiểm tra lịch sử.'

            );

            this.requestRefresh();

          }

        }).catch(() => {

          if (this.destroyRef.destroyed) return;

          this.bookingUncertain.set(true);

          this.error.set(

            'Không thể mở trang xác nhận. ' +

            'Vui lòng kiểm tra lịch sử đặt chỗ.'

          );

          this.requestRefresh();

        });

      },

      error: err => {

        const uncertain =

          err?.status === 0 ||

          err?.status === 408 ||

          err?.status >= 500 ||

          err?.name === 'TimeoutError';

        if (uncertain) {

          this.bookingUncertain.set(true);

          this.error.set(

            'Chưa xác định được kết quả đặt chỗ. ' +

            'Yêu cầu có thể đã được Backend xử lý. ' +

            'Không gửi lại trước khi kiểm tra lịch sử.'

          );

        } else {

          this.error.set(

            this.getErrorMessage(

              err,

              'Đặt chỗ thất bại.'

            )

          );

        }

        this.requestRefresh();

      }

    });

  }

  // ==========================
  // LOGOUT
  // ==========================

  logout(): void {

    if (this.submitting()) return;

    this.auth.logout();

    this.router.navigateByUrl('/login');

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
    return formatVnDate(value, true);
  }

  // ==========================
  // ERROR HANDLING
  // ==========================

  private getErrorMessage(
    err: unknown,
    fallback: string
  ): string {
    const httpErr = err as {
      status?: number;
      name?: string;
      error?: { detail?: unknown };
    };

    if (httpErr?.status === 0) {

      return 'Không thể kết nối Backend.';

    }

    if (httpErr?.name === 'TimeoutError') {

      return 'Backend phản hồi quá thời gian chờ.';

    }

    if (httpErr?.status === 401) {

      return 'Phiên đăng nhập không hợp lệ.';

    }

    if (httpErr?.status === 403) {

      return 'Bạn không có quyền thực hiện thao tác này.';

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

    if (httpErr?.status === 409) {

      return 'Không thể đặt chỗ do xung đột trạng thái. ' +

        'Vui lòng kiểm tra slot và lịch sử đặt chỗ.';

    }

    return fallback;

  }

}
