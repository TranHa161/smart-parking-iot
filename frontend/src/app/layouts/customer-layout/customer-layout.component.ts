import {
  Component,
  OnInit,
  OnDestroy,
  inject
} from '@angular/core';

import {
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet
} from '@angular/router';

import { AuthService } from '../../services/auth.service';
import { WebsocketService } from '../../services/websocket.service';

@Component({
  selector: 'app-customer-layout',
  standalone: true,
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive
  ],
  template: `
    <div class="customer-layout">

      <aside class="customer-sidebar">

        <!-- BRAND -->

        <a class="sidebar-brand" routerLink="/home">

          <div class="brand-logo">P</div>

          <span>ParkSmart</span>

        </a>

        <!-- NAVIGATION -->

        <nav class="sidebar-nav" aria-label="Điều hướng khách hàng">

          <a
            routerLink="/home"
            routerLinkActive="active"
            [routerLinkActiveOptions]="{ exact: true }"
          >
            <i class="pi pi-home"></i>
            <span>Trang chủ</span>
          </a>

          <a
            routerLink="/booking"
            routerLinkActive="active"
          >
            <i class="pi pi-calendar"></i>
            <span>Đặt chỗ</span>
          </a>

          @if (isLoggedIn) {
            <a
              routerLink="/history"
              routerLinkActive="active"
            >
              <i class="pi pi-history"></i>
              <span>Lịch sử gửi xe</span>
            </a>

            <a
              routerLink="/account"
              routerLinkActive="active"
            >
              <i class="pi pi-user"></i>
              <span>Tài khoản</span>
            </a>
          }

        </nav>

        <!-- AUTH ACTION -->

        <div class="sidebar-auth">
          @if (isLoggedIn) {
            <div class="auth-user-pill">
              <i class="pi pi-user"></i>
              <span>{{ currentUserName }}</span>
            </div>
            <button
              type="button"
              class="auth-action-btn logout"
              aria-label="Đăng xuất"
              (click)="logout()"
            >
              <i class="pi pi-sign-out"></i>
              <span>Đăng xuất</span>
            </button>
          } @else {
            <a
              class="auth-action-btn login"
              routerLink="/login"
              aria-label="Đăng nhập"
            >
              <i class="pi pi-sign-in"></i>
              <span>Đăng nhập</span>
            </a>
          }
        </div>

        <!-- REALTIME STATUS -->

        <div class="customer-realtime">

          <div class="realtime-heading">

            <i class="pi pi-wifi"></i>

            <span>Kết nối hệ thống</span>

          </div>

          <div
            class="realtime-status"
            role="status"
          >

            <span
              class="realtime-dot"
              [class.connected]="
                websocketService.status() === 'CONNECTED'
              "
              [class.connecting]="
                websocketService.status() === 'CONNECTING' ||
                websocketService.status() === 'RECONNECTING'
              "
              [class.disconnected]="
                websocketService.status() === 'DISCONNECTED' ||
                websocketService.status() === 'UNAUTHORIZED'
              "
            ></span>

            <span>{{ realtimeLabel }}</span>

          </div>

          <p class="realtime-description">

            @switch (websocketService.status()) {

              @case ('CONNECTED') {
                Đang nhận thông tin bãi xe theo thời gian thực.
              }

              @case ('CONNECTING') {
                Đang thiết lập kết nối với hệ thống.
              }

              @case ('RECONNECTING') {
                Hệ thống đang thử kết nối lại.
              }

              @case ('UNAUTHORIZED') {
                Không thể thiết lập kết nối Realtime.
              }

              @default {
                Thông tin bãi xe có thể chưa được cập nhật.
              }

            }

          </p>

          @if (
            websocketService.status() === 'DISCONNECTED' ||
            websocketService.status() === 'UNAUTHORIZED'
          ) {

            <button
              type="button"
              class="reconnect-button"
              (click)="reconnect()"
            >

              <i class="pi pi-refresh"></i>

              Kết nối lại

            </button>

          }

        </div>

      </aside>

      <!-- MAIN CONTENT -->

      <main class="customer-main">

        @if (
          websocketService.status() !== 'CONNECTED'
        ) {

          <div
            class="realtime-warning"
            role="status"
          >

            <i class="pi pi-info-circle"></i>

            <span>
              Kết nối Realtime chưa sẵn sàng.
              Vui lòng kiểm tra tình trạng chỗ trống trước khi đặt chỗ.
            </span>

          </div>

        }

        <router-outlet />

      </main>

    </div>
  `,
  styleUrl: './customer-layout.component.css'
})
export class CustomerLayoutComponent implements OnInit, OnDestroy {

  readonly websocketService = inject(WebsocketService);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  ngOnInit(): void {
    this.websocketService.connectPublic();
  }

  get isLoggedIn(): boolean {
    const user = this.authService.getCurrentUser();
    return this.authService.isLoggedIn() && !!user && user.is_active !== false;
  }

  get currentUserName(): string {
    return this.authService.getCurrentUser()?.name || 'Khách hàng';
  }

  get realtimeLabel(): string {
    switch (this.websocketService.status()) {
      case 'CONNECTED':
        return 'Đã kết nối';
      case 'CONNECTING':
        return 'Đang kết nối';
      case 'RECONNECTING':
        return 'Đang kết nối lại';
      case 'UNAUTHORIZED':
        return 'Kết nối không hợp lệ';
      default:
        return 'Mất kết nối';
    }
  }

  reconnect(): void {
    this.websocketService.connectPublic();
  }

  logout(): void {
    this.authService.logout();
    this.router.navigateByUrl('/home');
  }

  ngOnDestroy(): void {
    this.websocketService.disconnect();
  }
}
