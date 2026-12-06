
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

import { ButtonModule } from 'primeng/button';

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

@Component({
  selector: 'app-confirmation',

  standalone: true,

  imports: [
    CommonModule,
    RouterLink,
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

          <a routerLink="/home">
            Trang chủ
          </a>

          <a routerLink="/booking">
            Đặt chỗ
          </a>

          <button
            pButton
            type="button"
            severity="secondary"
            [outlined]="true"
            [disabled]="cancelling()"
            (click)="logout()"
          >
            Đăng xuất
          </button>

        </nav>

      </header>

      <main class="page">

        <!-- PAGE HEADER -->

        <div class="eyebrow">
          THÔNG TIN ĐẶT CHỖ
        </div>

        <h1>

          {{
            booking()?.status === 'PENDING' &&
            !expired()
              ? 'Đặt chỗ thành công!'
              : 'Thông tin đặt chỗ'
          }}

        </h1>

        <p class="lead">

          Theo dõi thông tin đặt chỗ và
          trạng thái check-in của bạn.

        </p>

        <!-- REALTIME STATUS -->

        <div class="confirmation-realtime">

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

              Đồng bộ:
              {{ formatDate(lastUpdated()) }}

            </span>

          }

          <button
            pButton
            type="button"
            severity="secondary"
            [outlined]="true"
            [disabled]="
              loading() ||
              cancelling() ||
              !bookingId()
            "
            (click)="loadBooking()"
          >

            <i
              class="pi pi-refresh"
              [class.pi-spin]="loading()"
            ></i>

            Làm mới

          </button>

        </div>

        <!-- CONNECTION WARNING -->

        @if (
          websocketService.status() !== 'CONNECTED'
        ) {

          <div class="confirmation-warning">

            <i class="pi pi-info-circle"></i>

            Realtime chưa kết nối.
            Hệ thống sẽ đồng bộ qua HTTP.

          </div>

        }

        <!-- LOAD ERROR -->

        @if (loadError()) {

          <div class="confirmation-error">

            <strong>
              Không thể đồng bộ thông tin đặt chỗ
            </strong>

            <p>{{ loadError() }}</p>

            <span>

              Vui lòng làm mới dữ liệu
              để kiểm tra trạng thái hiện tại.

            </span>

          </div>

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

        @if (loading()) {

          <div class="confirmation-loading">

            <i class="pi pi-spin pi-spinner"></i>

            Đang cập nhật thông tin đặt chỗ...

          </div>

        }

        @if (booking(); as currentBooking) {

          <!-- STEPPER -->

          <div class="stepper">

            <div class="step done">

              <span class="step-num">
                <i class="pi pi-check"></i>
              </span>

              <span>Chọn thông tin</span>

            </div>

            <div class="step-line"></div>

            <div class="step done">

              <span class="step-num">
                <i class="pi pi-check"></i>
              </span>

              <span>Xác nhận</span>

            </div>

            <div class="step-line"></div>

            <div class="step active">

              <span class="step-num">3</span>

              <span>Mã QR</span>

            </div>

          </div>

          <div class="qr-layout">

            <!-- BOOKING INFORMATION -->

            <section class="panel">

              <div class="booking-heading">

                <span class="brand-mark">

                  <i class="pi pi-calendar"></i>

                </span>

                <div>

                  <h2>Thông tin đặt chỗ</h2>

                  <span class="lead">

                    Thông tin từ hệ thống.

                  </span>

                </div>

              </div>

              <div class="summary-row">

                <span>Mã đặt chỗ</span>

                <strong>
                  BK-{{ currentBooking.id }}
                </strong>

              </div>

              <div class="summary-row">

                <span>Bãi xe</span>

                <strong>Smart Parking IoT</strong>

              </div>

              <div class="summary-row">

                <span>Vị trí</span>

                <strong>

                  {{
                    currentBooking.slot_code ||
                    ('Slot ' + currentBooking.slot_id)
                  }}

                </strong>

              </div>

              <div class="summary-row">

                <span>Biển số xe</span>

                <strong>

                  {{
                    currentBooking.license_plate ||
                    'Chưa cung cấp'
                  }}

                </strong>

              </div>

              <div class="summary-row">

                <span>Số điện thoại</span>

                <strong>

                  {{ currentBooking.phone_number }}

                </strong>

              </div>

              <div class="summary-row">

                <span>Trạng thái đặt chỗ</span>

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

                <span>Thời gian đặt</span>

                <strong>

                  {{ formatDate(currentBooking.created_at) }}

                </strong>

              </div>

              <div class="summary-row">

                <span>Hạn sử dụng QR</span>

                <strong>

                  {{ formatDate(currentBooking.expires_at) }}

                </strong>

              </div>

              <!-- PARKING SESSION -->

              @if (currentBooking.session_status) {

                <div class="summary-row">

                  <span>Trạng thái gửi xe</span>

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

                  <span>Thời gian vào</span>

                  <strong>

                    {{ formatDate(currentBooking.time_in) }}

                  </strong>

                </div>

              }

              @if (currentBooking.time_out) {

                <div class="summary-row">

                  <span>Thời gian ra</span>

                  <strong>

                    {{ formatDate(currentBooking.time_out) }}

                  </strong>

                </div>

              }

              @if (currentBooking.total_fee != null) {

                <div class="summary-row">

                  <span>Phí gửi xe ghi nhận</span>

                  <strong>

                    {{ formatCurrency(currentBooking.total_fee) }}

                  </strong>

                </div>

              }

              <!-- COUNTDOWN -->

              @if (currentBooking.status === 'PENDING') {

                <div
                  class="countdown-box"
                  [class.countdown-danger]="
                    remainingSeconds() <= 60
                  "
                >

                  <span>

                    <i class="pi pi-clock"></i>

                    Thời gian sử dụng QR còn lại

                  </span>

                  <strong>{{ countdownText() }}</strong>

                  @if (expired()) {

                    <small>

                      Đang kiểm tra trạng thái hết hạn
                      với Backend.

                    </small>

                  }

                </div>

              }

              <!-- STATUS INFORMATION -->

              <div class="notice">

                <i class="pi pi-info-circle"></i>

                <span>{{ statusMessage() }}</span>

              </div>

              <!-- ACTIONS -->

              <div class="booking-actions">

                @if (currentBooking.status === 'PENDING') {

                  <button
                    pButton
                    type="button"
                    severity="danger"
                    [outlined]="true"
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
                    pButton
                    type="button"
                    icon="pi pi-plus"
                    [disabled]="cancelling()"
                    (click)="newBooking()"
                  >
                    Đặt chỗ mới
                  </button>

                }

                <button
                  pButton
                  type="button"
                  icon="pi pi-history"
                  severity="secondary"
                  [outlined]="true"
                  routerLink="/history"
                >
                  Lịch sử
                </button>

                <button
                  pButton
                  type="button"
                  icon="pi pi-home"
                  severity="secondary"
                  [outlined]="true"
                  routerLink="/home"
                >
                  Về trang chủ
                </button>

              </div>

            </section>

            <!-- QR PANEL -->

            <aside class="panel qr-panel">

              <div class="eyebrow">
                MÃ CHECK-IN
              </div>

              <h2>

                {{
                  showQr()
                    ? 'Quét mã tại cổng'
                    : 'Trạng thái check-in'
                }}

              </h2>

              @if (showQr()) {

                <img
                  class="qr-image"
                  [src]="currentBooking.qr_code_base64"
                  alt="Mã QR đặt chỗ"
                />

                <div class="qr-valid">

                  <i class="pi pi-check-circle"></i>

                  Mã QR đang khả dụng

                </div>

                <div class="qr-countdown">

                  {{ countdownText() }}

                </div>

                <p class="lead">

                  Xuất trình mã QR cho nhân viên
                  để xác minh và nhận thẻ RFID.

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

                  <small>

                    {{
                      currentBooking.status === 'PENDING'
                        ? 'Mã QR hiện không khả dụng.'
                        : 'Mã QR không còn cần thiết.'
                    }}

                  </small>

                </div>

              }

              <div class="booking-code">

                BK-{{ currentBooking.id }}

              </div>

              @if (showQr()) {

                <p
                  class="lead"
                  style="font-size:12px;margin-top:14px"
                >

                  Không chia sẻ mã QR với người khác.

                </p>

              }

              <!-- CHECK-IN PROGRESS -->

              <div class="checkin-progress">

                <h3>Tiến trình gửi xe</h3>

                <div class="progress-item completed">

                  <span class="progress-icon">

                    <i class="pi pi-check"></i>

                  </span>

                  <div>

                    <strong>Đăng ký đặt chỗ</strong>

                    <small>Đã tạo thông tin đặt chỗ</small>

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

                    <strong>Xác minh QR</strong>

                    <small>Nhân viên xác minh và cấp RFID</small>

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

                    <strong>Check-in</strong>

                    <small>Quẹt RFID tại cổng vào</small>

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

                    <strong>Hoàn thành gửi xe</strong>

                    <small>Thanh toán và xác nhận ra bãi</small>

                  </div>

                </div>

              </div>

            </aside>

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
                pButton
                type="button"
                icon="pi pi-calendar"
                (click)="newBooking()"
              >
                Đăng ký đặt chỗ
              </button>

              <button
                pButton
                type="button"
                severity="secondary"
                [outlined]="true"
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

    .confirmation-realtime {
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

    .confirmation-realtime button {
      margin-left: auto;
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

    .confirmation-warning,
    .confirmation-error,
    .confirmation-message,
    .confirmation-loading {
      padding: 14px 16px;
      margin: 14px 0;
      border-radius: 8px;
      font-size: 13px;
      line-height: 1.6;
    }

    .confirmation-warning {
      color: #92400e;
      background: #fffbeb;
      border: 1px solid #fde68a;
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

    .confirmation-loading {
      color: #475569;
      background: #f1f5f9;
    }

    .booking-heading {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 24px;
    }

    .booking-heading h2 {
      margin-bottom: 4px;
    }

    .booking-status {
      padding: 6px 10px;
      border-radius: 6px;
      font-size: 12px;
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

    .countdown-box {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
      padding: 22px;
      margin: 22px 0;
      border: 1px solid #bbf7d0;
      border-radius: 10px;
      background: #f0fdf4;
      color: #15803d;
    }

    .countdown-box span {
      font-size: 13px;
    }

    .countdown-box strong {
      font-size: 38px;
      font-variant-numeric: tabular-nums;
    }

    .countdown-box small {
      text-align: center;
      font-size: 12px;
    }

    .countdown-box.countdown-danger {
      color: #b91c1c;
      background: #fef2f2;
      border-color: #fecaca;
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

    .qr-valid {
      color: #15803d;
      font-size: 13px;
      font-weight: 600;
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

    .checkin-progress h3 {
      margin-bottom: 22px;
      font-size: 16px;
    }

    .progress-item {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 20px;
      color: #94a3b8;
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
      font-size: 13px;
    }

    .progress-item small {
      display: block;
      margin-top: 4px;
      font-size: 11px;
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

      .confirmation-realtime button {
        margin-left: 0;
      }

      .booking-actions {
        align-items: stretch;
      }

      .booking-actions button {
        flex: 1;
      }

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

  readonly lastUpdated =
    signal<string | null>(null);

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

        'Đồng hồ giữ chỗ đã kết thúc. ' +

        'Đang chờ xác nhận trạng thái từ Backend.'

      );

    }

    switch (booking.status) {

      case 'PENDING':

        return (

          'Vui lòng xuất trình mã QR cho nhân viên ' +

          'trước khi hết thời hạn giữ chỗ.'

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

          this.lastUpdated.set(

            new Date().toISOString()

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

          active ||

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

    const confirmed = window.confirm(

      'Bạn có chắc chắn muốn hủy đặt chỗ BK-' +

      booking.id +

      '? Vị trí đang giữ sẽ được giải phóng ' +

      'nếu Backend xác nhận hủy thành công.'

    );

    if (!confirmed) return;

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
    err: any,
    fallback: string
  ): string {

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

      return 'Bạn không có quyền truy cập đặt chỗ này.';

    }

    if (err?.status === 404) {

      return 'Không tìm thấy thông tin đặt chỗ.';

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

    if (err?.status === 409) {

      return (

        'Trạng thái đặt chỗ đã thay đổi. ' +

        'Vui lòng kiểm tra thông tin mới nhất.'

      );

    }

    return fallback;

  }

}
