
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

import { ConfirmService } from '../../shared/confirm.service';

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

import {
  BookingResponse
} from '../../models/parking.models';

import { AuthService } from '../../services/auth.service';
import { BookingService } from '../../services/booking.service';
import { WebsocketService } from '../../services/websocket.service';
import { formatVnDate, parseApiDate } from '../../shared/date.util';

@Component({
  selector: 'app-confirmation',

  standalone: true,

  imports: [
    CommonModule,
    RouterLink
  ],


  template: `
    <div class="shell">

      <main class="page">

        <!-- PAGE HEADER -->

        

        <div class="page-header">
          <h1>{{ bookingId() ? 'Vé BK-' + bookingId() : 'Vé đặt chỗ' }}</h1>
          <button
            type="button"
            class="refresh"
            aria-label="Làm mới"
            title="Làm mới"
            [disabled]="loading() || cancelling() || !bookingId()"
            (click)="loadBooking()"
          >
            <i class="pi pi-refresh" [class.pi-spin]="loading()"></i>
          </button>
        </div>

        

        <!-- REALTIME STATUS -->

        

        <!-- CONNECTION WARNING -->

        

        <!-- LOAD ERROR -->

        @if (loadError()) {
          <div class="confirmation-error" role="alert">{{ loadError() }} Hãy bấm làm mới.</div>
        }

        <!-- ACTION MESSAGE -->

        @if (message()) {

          <div
            class="confirmation-message"
            [class.message-error]="isError()"
          >

            {{ message() }}

          </div>

        }

        <!-- LOADING -->

        @if (loading() && !booking()) {
          <p class="lead">Đang tải...</p>
        }

        @if (booking(); as currentBooking) {

          <!-- STEPPER -->

          

          <div class="qr-layout">

            <aside class="panel qr-panel">

              

              <h2>

                {{
                  showQr()
                    ? 'Đưa mã này cho bảo vệ'
                    : 'Trạng thái'
                }}

              </h2>

              @if (showQr()) {

                <img
                  class="qr-image"
                  [src]="currentBooking.qr_code_base64"
                  alt="Mã QR đặt chỗ"
                />

                

                <div class="qr-countdown" [class.danger]="remainingSeconds() <= 60">{{ countdownText() }}</div>

                <p class="lead">

                  Thời gian giữ chỗ còn lại

                </p>

              } @else {

                <div class="qr-placeholder">

                  <i
                    class="pi"
                    [ngClass]="
                      getStatusIcon(currentBooking.status)
                    "
                  ></i>

                  <strong>

                    {{
                      expired()
                        ? 'Đã hết thời gian sử dụng QR'
                        : getStatusText(currentBooking.status)
                    }}

                  </strong>

                  

                </div>

              }

              

              

              <!-- CHECK-IN PROGRESS -->

              

            </aside>

            <section class="panel">

              

              

              

              <div class="summary-row">

                <span>Vị trí</span>

                <strong>

                  {{
                    currentBooking.slot_code ||
                    ('Chỗ ' + currentBooking.slot_id)
                  }}

                </strong>

              </div>

              <div class="summary-row">

                <span>Biển số</span>

                <strong>

                  {{
                    currentBooking.license_plate ||
                    'Chưa cung cấp'
                  }}

                </strong>

              </div>

              

              <div class="summary-row">

                <span>Trạng thái</span>

                <strong
                  class="booking-status"
                  [ngClass]="
                    getStatusClass(currentBooking.status)
                  "
                >

                  {{ getStatusText(currentBooking.status) }}

                </strong>

              </div>

              

              <div class="summary-row">

                <span>Giữ đến</span>

                <strong>

                  {{ formatDate(currentBooking.expires_at) }}

                </strong>

              </div>

              <!-- PARKING SESSION -->

              @if (currentBooking.session_status) {

                <div class="summary-row">

                  <span>Lượt gửi xe</span>

                  <strong>

                    {{
                      getSessionStatusText(
                        currentBooking.session_status
                      )
                    }}

                  </strong>

                </div>

              }

              @if (currentBooking.time_in) {

                <div class="summary-row">

                  <span>Giờ vào</span>

                  <strong>

                    {{ formatDate(currentBooking.time_in) }}

                  </strong>

                </div>

              }

              @if (currentBooking.time_out) {

                <div class="summary-row">

                  <span>Giờ ra</span>

                  <strong>

                    {{ formatDate(currentBooking.time_out) }}

                  </strong>

                </div>

              }

              @if (currentBooking.total_fee != null) {

                <div class="summary-row">

                  <span>Phí gửi xe</span>

                  <strong>

                    {{ formatCurrency(currentBooking.total_fee) }}

                  </strong>

                </div>

              }

              <!-- COUNTDOWN -->

              

              <!-- STATUS INFORMATION -->

              <div class="notice">

                <i class="pi pi-info-circle"></i>

                <span>{{ statusMessage() }}</span>

              </div>

              <!-- ACTIONS -->

              <div class="checkin-progress">

                <div class="progress-item completed">

                  <span class="progress-icon">

                    <i class="pi pi-check"></i>

                  </span>

                  <div>

                    <strong>Đã đặt chỗ</strong>

                  </div>

                </div>

                <div
                  class="progress-item"
                  [class.completed]="
                    currentBooking.status === 'VERIFIED' ||
                    currentBooking.status === 'CHECKED_IN'
                  "
                >

                  <span class="progress-icon">

                    <i class="pi pi-qrcode"></i>

                  </span>

                  <div>

                    <strong>Bảo vệ quét QR</strong>

                  </div>

                </div>

                <div
                  class="progress-item"
                  [class.completed]="
                    currentBooking.status === 'CHECKED_IN'
                  "
                >

                  <span class="progress-icon">

                    <i class="pi pi-car"></i>

                  </span>

                  <div>

                    <strong>Xe vào bãi</strong>

                  </div>

                </div>

                <div
                  class="progress-item"
                  [class.completed]="
                    currentBooking.session_status === 'EXITED'
                  "
                >

                  <span class="progress-icon">

                    <i class="pi pi-sign-out"></i>

                  </span>

                  <div>

                    <strong>Xe ra, thanh toán</strong>

                  </div>

                </div>

              </div>

              <div class="booking-actions">

                @if (currentBooking.status === 'PENDING') {

                  <button
                    class="app-button outlined danger"
                    type="button"
                    [disabled]="!canCancel()"
                    (click)="cancelBooking()"
                  >

                    <i
                      class="pi"
                      [ngClass]="
                        cancelling()
                          ? 'pi-spinner pi-spin'
                          : 'pi-times'
                      "
                    ></i>

                    {{
                      cancelling()
                        ? 'Đang hủy...'
                        : 'Hủy đặt chỗ'
                    }}

                  </button>

                }

                @if (canCreateNewBooking()) {

                  <button
                    class="app-button"
                    type="button"
                    [disabled]="cancelling()"
                    (click)="newBooking()"
                  >
                    Đặt chỗ mới
                  </button>

                }

                

                

              </div>

            </section>

          </div>

        } @else if (!loading()) {

          <!-- EMPTY STATE -->

          <section class="panel empty-state">

            <i
              class="pi pi-calendar-times"
              style="font-size:48px;color:var(--brand)"
            ></i>

            <h2 style="margin-top:18px">

              Chưa có thông tin đặt chỗ

            </h2>

            <p class="lead">
              {{
                bookingId()
                  ? 'Không thể hiển thị thông tin đặt chỗ.'
                  : 'Vui lòng chọn đặt chỗ từ lịch sử hoặc đăng ký mới.'
              }}

            </p>

            <div class="booking-actions">

              <button
                class="app-button"
                type="button"
                (click)="newBooking()"
              >
                Đặt chỗ
              </button>

              <button
                class="app-button outlined"
                type="button"
                routerLink="/history"
              >
                Xem lịch sử
              </button>

            </div>

          </section>

        }

      </main>

    </div>
  `,

  styles: [`

    .confirmation-error,
    .confirmation-message {
      padding: 14px 16px;
      margin: 14px 0;
      border-radius: 8px;
      font-size: 14px;
      line-height: 1.6;
    }

    .confirmation-error,
    .confirmation-message.message-error {
      color: #b91c1c;
      background: #fef2f2;
      border: 1px solid #fecaca;
    }

    .confirmation-message {
      color: #15803d;
      background: #f0fdf4;
      border: 1px solid #bbf7d0;
    }

    .booking-status {
      padding: 6px 10px;
      border-radius: 6px;
      font-size: 14px;
    }

    .status-pending {
      color: #b45309;
      background: #fffbeb;
    }

    .status-verified {
      color: #1d4ed8;
      background: #eff6ff;
    }

    .status-checked-in {
      color: #15803d;
      background: #f0fdf4;
    }

    .status-expired {
      color: #b91c1c;
      background: #fef2f2;
    }

    .status-cancelled {
      color: #64748b;
      background: #f1f5f9;
    }

    .booking-actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
      margin-top: 22px;
    }

    .qr-image {
      display: block;
      width: 220px;
      max-width: 100%;
      height: auto;
      margin: 22px auto;
      object-fit: contain;
    }

    .qr-countdown {
      margin: 12px 0;
      font-size: 30px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }

    .qr-placeholder {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 14px;
      min-height: 220px;
      padding: 20px;
      margin: 20px 0;
      border: 1px dashed #cbd5e1;
      border-radius: 12px;
      background: #f8fafc;
      color: #64748b;
      text-align: center;
    }

    .qr-placeholder > i {
      font-size: 60px;
    }

    .checkin-progress {
      margin-top: 28px;
      padding-top: 22px;
      border-top: 1px solid #e2e8f0;
      text-align: left;
    }

    .progress-item {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 20px;
      color: #64748b;
    }

    .progress-icon {
      display: grid;
      place-items: center;
      flex-shrink: 0;
      width: 38px;
      height: 38px;
      border-radius: 50%;
      background: #f1f5f9;
    }

    .progress-item strong {
      display: block;
      font-size: 14px;
    }

    .progress-item.completed {
      color: #15803d;
    }

    .progress-item.completed .progress-icon {
      background: #dcfce7;
    }

    .empty-state .booking-actions {
      justify-content: center;
    }

    @media (max-width: 600px) {

      .booking-actions {
        align-items: stretch;
      }

      .booking-actions button {
        flex: 1;
      }

    }

    .page-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; }
    h1 { margin: 0; }
    .refresh { width: 44px; height: 44px; border: 1px solid #cbd5e1; background: #fff; color: var(--ink); cursor: pointer; }
    .qr-layout { grid-template-columns: 360px minmax(0, 1fr); }
    .qr-image { width: 260px; }
    .qr-countdown { font-size: 40px; color: var(--brand); margin-bottom: 4px; }
    .qr-countdown.danger { color: #b91c1c; }
    .checkin-progress { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
    .progress-item { flex-direction: column; text-align: center; gap: 8px; margin: 0; color: #64748b; }

    @media (max-width: 850px) {
      .qr-layout { grid-template-columns: 1fr; }
    }
  `]

})
export class ConfirmationComponent implements OnInit {

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  private readonly destroyRef = inject(DestroyRef);

  private readonly router = inject(Router);

  private readonly route = inject(ActivatedRoute);

  private readonly auth = inject(AuthService);

  private readonly bookingService = inject(BookingService);

  private readonly confirmationService = inject(ConfirmService);

  readonly websocketService = inject(WebsocketService);

  private readonly connectionStatus$ =
    toObservable(this.websocketService.status);

  // ==========================
  // REFRESH MANAGEMENT
  // ==========================

  private readonly refreshSubject =
    new Subject<void>();

  private refreshPending = false;

  private countdownDeadline = 0;

  private expiryRefreshRequested = false;

  // ==========================
  // STATE
  // ==========================

  readonly bookingId =
    signal<number | null>(null);

  readonly booking =
    signal<BookingResponse | null>(null);

  readonly loading = signal(false);

  readonly cancelling = signal(false);

  readonly bookingReady = signal(false);

  readonly cancellationUncertain = signal(false);

  readonly remainingSeconds = signal(0);

  readonly loadError = signal('');

  readonly message = signal('');

  readonly isError = signal(false);

  // ==========================
  // COMPUTED STATE
  // ==========================

  readonly expired = computed(() =>

    this.booking()?.status === 'PENDING' &&

    this.remainingSeconds() <= 0

  );

  readonly showQr = computed(() => {

    const booking = this.booking();

    return !!(

      booking &&

      this.bookingReady() &&

      booking.status === 'PENDING' &&

      !this.expired() &&

      !this.cancelling() &&

      !this.cancellationUncertain() &&

      !this.loadError() &&

      booking.qr_code_base64

    );

  });

  readonly canCancel = computed(() =>

    this.bookingReady() &&

    this.booking()?.status === 'PENDING' &&

    !this.expired() &&

    !this.loading() &&

    !this.cancelling() &&

    !this.cancellationUncertain() &&

    !this.loadError()

  );

  readonly canCreateNewBooking = computed(() => {

    const booking = this.booking();

    if (

      !booking ||

      !this.bookingReady() ||

      this.cancelling() ||

      this.cancellationUncertain()

    ) {

      return false;

    }

    return (

      booking.status === 'CANCELLED' ||

      booking.status === 'EXPIRED' ||

      booking.session_status === 'EXITED'

    );

  });

  readonly countdownText = computed(() => {

    const total = this.remainingSeconds();

    const minutes = Math.floor(total / 60);

    const seconds = total % 60;

    return (

      String(minutes).padStart(2, '0') +

      ':' +

      String(seconds).padStart(2, '0')

    );

  });

  readonly statusMessage = computed(() => {

    const booking = this.booking();

    if (!booking) {

      return 'Chưa có thông tin đặt chỗ.';

    }

    if (this.cancellationUncertain()) {

      return (

        'Chưa xác định được kết quả hủy đặt chỗ. ' +

        'Vui lòng kiểm tra lại với hệ thống.'

      );

    }

    if (this.expired()) {

      return (

        'Đã hết thời gian giữ chỗ.'

      );

    }

    switch (booking.status) {

      case 'PENDING':

        return (

          'Đưa mã QR cho bảo vệ trước khi hết giờ giữ chỗ.'

        );

      case 'VERIFIED':

        return (

          'Mã QR đã được xác minh. ' +

          'Vui lòng sử dụng thẻ RFID được cấp ' +

          'để check-in tại cổng vào.'

        );

      case 'CHECKED_IN':

        switch (booking.session_status) {

          case 'PAYMENT_PENDING':

            return (

              'Xe đang chờ thanh toán phí gửi xe.'

            );

          case 'PAID':

            return (

              'Đã ghi nhận thanh toán. ' +

              'Vui lòng thực hiện hướng dẫn ra bãi.'

            );

          case 'EXITED':

            return 'Phiên gửi xe đã hoàn thành.';

          default:

            return (

              'Bạn đã check-in thành công. ' +

              'Phiên gửi xe đang được hệ thống quản lý.'

            );

        }

      case 'EXPIRED':

        return (

          'Đặt chỗ đã hết hạn. ' +

          'Bạn có thể đăng ký đặt chỗ mới.'

        );

      case 'CANCELLED':

        return 'Đặt chỗ đã được hủy.';

      default:

        return 'Thông tin đang được hệ thống xử lý.';

    }

  });

  // ==========================
  // INITIALIZATION
  // ==========================

  ngOnInit(): void {

    if (!this.checkCustomerAccess()) {

      return;

    }

    this.readBookingId();

    if (!this.bookingId()) {

      return;

    }

    this.setupRefreshPipeline();

    this.setupRealtimeListeners();

    this.setupCountdown();

    this.setupFallbackRefresh();

    this.loadBooking();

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
  // READ BOOKING ID
  // ==========================

  private readBookingId(): void {

    const rawId =

      this.route.snapshot.queryParamMap.get('bookingId');

    if (rawId !== null) {

      const id = Number(rawId);

      if (Number.isSafeInteger(id) && id > 0) {

        this.bookingId.set(id);

      } else {

        this.loadError.set('Mã đặt chỗ không hợp lệ.');

      }

      return;

    }

    // Tương thích với BookingComponent cũ.

    const stateBooking =

      history.state?.booking as BookingResponse | undefined;

    const id = stateBooking?.id;

    if (

      typeof id === 'number' &&

      Number.isSafeInteger(id) &&

      id > 0

    ) {

      this.bookingId.set(id);

    }

    // Chỉ sử dụng ID từ Router State.
    // Không sử dụng trạng thái hoặc QR cũ
    // làm dữ liệu chính thức.

  }

  // ==========================
  // REFRESH PIPELINE
  // ==========================

  private setupRefreshPipeline(): void {

    this.refreshSubject
      .pipe(

        auditTime(1000),

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        this.loadBooking();

      });

  }

  private requestRefresh(): void {

    if (

      this.destroyRef.destroyed ||

      !this.bookingId()

    ) {

      return;

    }

    this.bookingReady.set(false);

    if (this.loading() || this.cancelling()) {

      this.refreshPending = true;

      return;

    }

    this.refreshSubject.next();

  }

  private flushPendingRefresh(): void {

    if (

      this.refreshPending &&

      !this.loading() &&

      !this.cancelling() &&

      !this.destroyRef.destroyed

    ) {

      this.refreshPending = false;

      this.requestRefresh();

    }

  }

  // ==========================
  // LOAD BOOKING FROM BACKEND
  // ==========================

  loadBooking(): void {

    const id = this.bookingId();

    if (!id || this.destroyRef.destroyed) {

      return;

    }

    if (this.loading() || this.cancelling()) {

      this.refreshPending = true;

      return;

    }

    this.refreshPending = false;

    this.loading.set(true);

    this.loadError.set('');

    this.bookingService.getBookingDetails(id)
      .pipe(

        timeout(15000),

        takeUntilDestroyed(this.destroyRef),

        finalize(() => {

          this.loading.set(false);

          this.flushPendingRefresh();

        })

      )
      .subscribe({

        next: booking => {

          if (booking.id !== id) {

            this.bookingReady.set(false);

            this.loadError.set(

              'Thông tin đặt chỗ trả về không hợp lệ.'

            );

            return;

          }

          this.applyBooking(booking);

          this.bookingReady.set(

            !this.refreshPending

          );

          if (

            this.cancellationUncertain() &&

            booking.status !== 'PENDING'

          ) {

            this.cancellationUncertain.set(false);

            this.showMessage(

              'Đã đồng bộ lại trạng thái đặt chỗ.',

              false

            );

          }

        },

        error: err => {

          this.bookingReady.set(false);

          if (

            err?.status === 401 ||

            err?.status === 403 ||

            err?.status === 404

          ) {

            // Không tiếp tục hiển thị dữ liệu nhạy cảm
            // khi quyền truy cập không còn hợp lệ.

            this.booking.set(null);

            this.remainingSeconds.set(0);

            this.countdownDeadline = 0;

          }

          this.loadError.set(

            this.getErrorMessage(

              err,

              'Không thể tải thông tin đặt chỗ.'

            )

          );

        }

      });

  }

  // ==========================
  // APPLY BOOKING RESPONSE
  // ==========================

  private applyBooking(
    booking: BookingResponse
  ): void {

    this.booking.set(booking);

    if (booking.status !== 'PENDING') {

      this.countdownDeadline = 0;

      this.remainingSeconds.set(0);

      this.expiryRefreshRequested = false;

      return;

    }

    const remaining =

      Number.isFinite(booking.remaining_seconds)

        ? Math.max(

            0,

            Math.floor(booking.remaining_seconds)

          )

        : 0;

    const expiresAt =

      this.parseDate(booking.expires_at);

    const wallClockRemaining =

      Number.isFinite(expiresAt)

        ? Math.max(

            0,

            Math.ceil((expiresAt - Date.now()) / 1000)

          )

        : remaining;

    // Chọn thời gian nhỏ hơn để tránh
    // hiển thị QR quá thời hạn.

    const safeRemaining = Math.min(

      remaining,

      wallClockRemaining

    );

    this.countdownDeadline =

      performance.now() + safeRemaining * 1000;

    this.remainingSeconds.set(safeRemaining);

    if (safeRemaining > 0) {

      this.expiryRefreshRequested = false;

    }

  }

  // ==========================
  // COUNTDOWN
  // ==========================

  private setupCountdown(): void {

    interval(1000)
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        this.updateCountdown();

      });

  }

  private updateCountdown(): void {

    const booking = this.booking();

    if (!booking || booking.status !== 'PENDING') {

      return;

    }

    const remaining = Math.max(

      0,

      Math.ceil(

        (this.countdownDeadline - performance.now()) / 1000

      )

    );

    const expiresAt = this.parseDate(booking.expires_at);

    const absoluteRemaining =

      Number.isFinite(expiresAt)

        ? Math.max(

            0,

            Math.ceil((expiresAt - Date.now()) / 1000)

          )

        : remaining;

    this.remainingSeconds.set(

      Math.min(remaining, absoluteRemaining)

    );

    if (

      this.remainingSeconds() <= 0 &&

      !this.expiryRefreshRequested

    ) {

      this.expiryRefreshRequested = true;

      // Không tự đổi status thành EXPIRED.
      // Backend là nơi xác nhận trạng thái.

      this.requestRefresh();

    }

  }

  // ==========================
  // WEBSOCKET LISTENERS
  // ==========================

  private setupRealtimeListeners(): void {

    // Đặt chỗ hết hạn.

    this.websocketService
      .on('BOOKING_EXPIRED')
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(data => {

        if (data?.booking_id === this.bookingId()) {

          this.requestRefresh();

        }

      });

    // Đặt chỗ bị hủy.

    this.websocketService
      .on('BOOKING_CANCELLED')
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(data => {

        if (data?.booking_id === this.bookingId()) {

          this.requestRefresh();

        }

      });

    // Nhân viên xác minh QR.

    this.websocketService
      .on('BOOKING_VERIFIED')
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(data => {

        if (data?.booking_id === this.bookingId()) {

          this.requestRefresh();

        }

      });

    // Slot của booking thay đổi trạng thái.

    this.websocketService
      .on('SLOT_UPDATED')
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(data => {

        const booking = this.booking();

        if (!booking || data?.id !== booking.slot_id) {

          return;

        }

        const expectedStatus =

          booking.status === 'PENDING' ||

          booking.status === 'VERIFIED'

            ? 'RESERVED'

            : booking.status === 'CHECKED_IN' &&

              booking.session_status !== 'EXITED'

                ? 'OCCUPIED'

                : null;

        // Không gọi HTTP chỉ vì khoảng cách
        // cảm biến thay đổi.

        if (

          expectedStatus &&

          data.status !== expectedStatus

        ) {

          this.requestRefresh();

        }

      });

    // Các sự kiện liên quan đến phiên gửi xe.
    // Public WebSocket không có đủ dữ liệu
    // để xác định chính xác session của booking.

    this.websocketService.messages$
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(event => {

        const booking = this.booking();

        if (!booking) return;

        const active =

          booking.status === 'VERIFIED' ||

          (

            booking.status === 'CHECKED_IN' &&

            booking.session_status !== 'EXITED'

          );

        if (!active) return;

        if (

          event.event === 'GATE_EVENT' ||

          event.event === 'ENTRY_EXPIRED' ||

          event.event === 'VEHICLE_EXITED'

        ) {

          this.requestRefresh();

        }

      });

    // Đồng bộ sau khi WebSocket kết nối lại.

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

        if (this.loading() || this.cancelling()) {

          return;

        }

        const booking = this.booking();

        const active =

          booking?.status === 'PENDING' ||

          booking?.status === 'VERIFIED' ||

          (

            booking?.status === 'CHECKED_IN' &&

            booking?.session_status !== 'EXITED'

          );

        if (
          (this.websocketService.status() !== 'CONNECTED' && active) ||
          !this.bookingReady() ||
          this.cancellationUncertain()
        ) {

          this.requestRefresh();

        }

      });

  }

  // ==========================
  // CANCEL BOOKING
  // ==========================

  cancelBooking(): void {

    if (!this.checkCustomerAccess()) return;

    if (!this.canCancel()) return;

    const booking = this.booking();

    if (!booking) return;

    this.confirmationService.confirm({
      header: 'Xác nhận hủy đặt chỗ',
      message:
        `Bạn có chắc chắn muốn hủy đặt chỗ BK-${booking.id}? ` +
        'Vị trí đang giữ sẽ được giải phóng nếu máy chủ xác nhận hủy thành công.',
      acceptLabel: 'Hủy đặt chỗ',
      danger: true,
      rejectLabel: 'Đóng',
      accept: () => {
        this.executeCancelBooking(booking);
      }
    });

  }

  private executeCancelBooking(booking: BookingResponse): void {
    this.cancelling.set(true);

    this.bookingReady.set(false);

    this.message.set('');

    this.bookingService.cancelBooking(booking.id)
      .pipe(

        timeout(20000),

        takeUntilDestroyed(this.destroyRef),

        finalize(() => {

          this.cancelling.set(false);

          this.flushPendingRefresh();

        })

      )
      .subscribe({

        next: result => {

          if (

            result.id === booking.id &&

            result.status === 'CANCELLED'

          ) {

            this.applyBooking(result);

            this.cancellationUncertain.set(false);

            this.showMessage(

              'Đã hủy đặt chỗ thành công.',

              false

            );

          } else {

            this.cancellationUncertain.set(true);

            this.showMessage(

              'Cần kiểm tra lại kết quả hủy đặt chỗ.',

              true

            );

          }

          this.requestRefresh();

        },

        error: err => {

          const uncertain =

            err?.status === 0 ||

            err?.status === 408 ||

            err?.status >= 500 ||

            err?.name === 'TimeoutError';

          if (uncertain) {

            this.cancellationUncertain.set(true);

            this.showMessage(

              'Chưa xác định được kết quả hủy. ' +

              'Không gửi lại yêu cầu trước khi ' +

              'kiểm tra trạng thái đặt chỗ.',

              true

            );

          } else {

            this.showMessage(

              this.getErrorMessage(

                err,

                'Không thể hủy đặt chỗ.'

              ),

              true

            );

          }

          this.requestRefresh();

        }

      });

  }

  // ==========================
  // NAVIGATION
  // ==========================

  newBooking(): void {

    if (this.cancelling()) return;

    this.router.navigateByUrl('/booking');

  }

  logout(): void {

    if (this.cancelling()) return;

    this.auth.logout();

    this.router.navigateByUrl('/login');

  }

  // ==========================
  // DISPLAY HELPERS
  // ==========================

  getStatusText(status: string): string {

    const labels: Record<string, string> = {

      PENDING: 'Đang giữ chỗ',

      VERIFIED: 'Đã xác minh QR',

      CHECKED_IN: 'Đã check-in',

      EXPIRED: 'Đã hết hạn',

      CANCELLED: 'Đã hủy'

    };

    return labels[status] ?? status;

  }

  getStatusClass(status: string): string {

    const classes: Record<string, string> = {

      PENDING: 'status-pending',

      VERIFIED: 'status-verified',

      CHECKED_IN: 'status-checked-in',

      EXPIRED: 'status-expired',

      CANCELLED: 'status-cancelled'

    };

    return classes[status] ?? '';

  }

  getStatusIcon(status: string): string {

    const icons: Record<string, string> = {

      PENDING: 'pi-qrcode',

      VERIFIED: 'pi-id-card',

      CHECKED_IN: 'pi-check-circle',

      EXPIRED: 'pi-clock',

      CANCELLED: 'pi-times-circle'

    };

    return icons[status] ?? 'pi-info-circle';

  }

  getSessionStatusText(status: string): string {

    const labels: Record<string, string> = {

      AUTHORIZED: 'Đã cấp quyền vào bãi',

      PARKING: 'Đang gửi xe',

      PAYMENT_PENDING: 'Chờ thanh toán',

      PAID: 'Đã thanh toán',

      EXITED: 'Đã ra bãi',

      CANCELLED: 'Phiên gửi xe đã hủy'

    };

    return labels[status] ?? status;

  }

  formatCurrency(value: number): string {

    return new Intl.NumberFormat('vi-VN', {

      style: 'currency',

      currency: 'VND'

    }).format(value);

  }

  private parseDate(value?: string | null): number {
    const parsed = parseApiDate(value);
    return parsed ? parsed.getTime() : NaN;
  }

  formatDate(value?: string | null): string {
    return formatVnDate(value, true);
  }

  // ==========================
  // MESSAGE AND ERROR HANDLING
  // ==========================

  private showMessage(
    message: string,
    isError: boolean
  ): void {

    this.message.set(message);

    this.isError.set(isError);

  }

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

      return 'Không kết nối được máy chủ.';

    }

    if (httpErr?.name === 'TimeoutError') {

      return 'Máy chủ phản hồi quá lâu.';

    }

    if (httpErr?.status === 401) {

      return 'Phiên đăng nhập không hợp lệ.';

    }

    if (httpErr?.status === 403) {

      return 'Bạn không có quyền truy cập đặt chỗ này.';

    }

    if (httpErr?.status === 404) {

      return 'Không tìm thấy thông tin đặt chỗ.';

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

      return (

        'Trạng thái đặt chỗ đã thay đổi. ' +

        'Vui lòng kiểm tra thông tin mới nhất.'

      );

    }

    return fallback;

  }

}
