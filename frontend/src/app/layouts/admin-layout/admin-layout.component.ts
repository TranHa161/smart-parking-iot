
import {
  Component,
  OnInit,
  OnDestroy,
  signal
} from '@angular/core';

import {
  Router,
  RouterOutlet,
  RouterLink,
  RouterLinkActive
} from '@angular/router';

import {
  AuthService,
  User
} from '../../services/auth.service';

import {
  WebsocketService
} from '../../services/websocket.service';

import {
  UserRole
} from '../../models/parking.models';

// ==========================
// MENU MODEL
// ==========================

interface MenuItem {
  label: string;
  icon: string;
  route: string;
  roles: UserRole[];
}

@Component({
  selector: 'app-admin-layout',
  standalone: true,

  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive
  ],

  template: `
    <div class="admin-layout">

      <!-- SIDEBAR -->

      <aside class="admin-sidebar">

        <!-- BRAND -->

        <div class="sidebar-brand">

          <div class="brand-icon">P</div>

          <div>

            <div class="brand-name">
              ParkSmart
            </div>

            <div class="brand-subtitle">
              {{ isAdmin ? 'ADMINISTRATION' : 'OPERATIONS' }}
            </div>

          </div>

        </div>

        <div class="sidebar-section">
          QUẢN LÝ
        </div>

        <!-- NAVIGATION -->

        <nav class="sidebar-nav">

          @for (item of visibleMenu; track item.route) {

            <a
              [routerLink]="item.route"
              routerLinkActive="active"
            >

              <i [class]="item.icon"></i>

              <span>{{ item.label }}</span>

            </a>

          }

        </nav>

        <!-- CURRENT USER -->

        <div class="sidebar-footer">

          <div class="admin-avatar">
            {{ avatar }}
          </div>

          <div class="admin-info">

            <strong>
              {{ currentUser()?.name || 'Nhân viên' }}
            </strong>

            <span>{{ roleLabel }}</span>

          </div>

          <button
            type="button"
            class="logout-button"
            title="Đăng xuất"
            aria-label="Đăng xuất"
            (click)="logout()"
          >

            <i class="pi pi-sign-out"></i>

          </button>

        </div>

      </aside>

      <!-- MAIN CONTENT -->

      <main class="admin-main">

        <!-- TOPBAR -->

        <header class="admin-topbar">

          <div class="breadcrumb">

            ParkSmart /
            {{ isAdmin ? 'Administration' : 'Operations' }}

          </div>

          <div class="topbar-right">

            <!-- WEBSOCKET STATUS -->

            <div class="realtime-status">

              <span
                class="realtime-dot"
                [class.connected]="
                  websocketService.status() === 'CONNECTED'
                "
                [class.reconnecting]="
                  websocketService.status() === 'CONNECTING' ||
                  websocketService.status() === 'RECONNECTING'
                "
                [class.offline]="
                  websocketService.status() === 'DISCONNECTED' ||
                  websocketService.status() === 'UNAUTHORIZED'
                "
              ></span>

              @switch (websocketService.status()) {

                @case ('CONNECTED') {
                  <span>Realtime</span>
                }

                @case ('CONNECTING') {
                  <span>Đang kết nối</span>
                }

                @case ('RECONNECTING') {
                  <span>Đang kết nối lại</span>
                }

                @case ('UNAUTHORIZED') {
                  <span>Phiên không hợp lệ</span>
                }

                @default {
                  <span>Mất kết nối</span>
                }

              }

              @if (
                websocketService.status() === 'DISCONNECTED'
              ) {

                <button
                  type="button"
                  class="reconnect-button"
                  title="Kết nối lại"
                  aria-label="Kết nối lại WebSocket"
                  (click)="reconnect()"
                >

                  <i class="pi pi-refresh"></i>

                </button>

              }

            </div>

            <!-- NOTIFICATION -->

            <i class="pi pi-bell"></i>

            <!-- USER NAME -->

            <span class="topbar-user">
              {{ currentUser()?.name || roleLabel }}
            </span>

          </div>

        </header>

        <!-- CHILD ROUTES -->

        <section class="admin-content">

          <router-outlet />

        </section>

      </main>

    </div>
  `,

  styleUrl: './admin-layout.component.css'
})
export class AdminLayoutComponent
  implements OnInit, OnDestroy {

  // ==========================
  // STATE
  // ==========================

  readonly currentUser =
    signal<User | null>(null);

  // ==========================
  // MENU CONFIGURATION
  // ==========================

  readonly menuItems: MenuItem[] = [

    {
      label: 'Tổng quan',
      icon: 'pi pi-chart-bar',
      route: '/admin/dashboard',
      roles: ['admin']
    },

    {
      label: 'Check-in',
      icon: 'pi pi-qrcode',
      route: '/admin/check-in',
      roles: ['admin', 'guard']
    },

    {
      label: 'Quản lý tài khoản',
      icon: 'pi pi-users',
      route: '/admin/customers',
      roles: ['admin']
    },

    {
      label: 'Quản lý bãi xe',
      icon: 'pi pi-map-marker',
      route: '/admin/parking-lots',
      roles: ['admin']
    },

    {
      label: 'Quản lý đặt chỗ',
      icon: 'pi pi-calendar',
      route: '/admin/bookings',
      roles: ['admin']
    },

    {
      label: 'Lượt gửi xe',
      icon: 'pi pi-car',
      route: '/admin/parking-sessions',
      roles: ['admin', 'guard']
    },

    {
      label: 'Thanh toán & Doanh thu',
      icon: 'pi pi-wallet',
      route: '/admin/payments',
      roles: ['admin', 'guard']
    },

    {
      label: 'Giám sát IoT',
      icon: 'pi pi-microchip',
      route: '/admin/iot',
      roles: ['admin', 'guard']
    },

    {
      label: 'Tài khoản',
      icon: 'pi pi-user',
      route: '/admin/account',
      roles: ['admin', 'guard']
    }

  ];

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  constructor(
    private authService: AuthService,
    private router: Router,
    public websocketService: WebsocketService
  ) {}

  // ==========================
  // LIFECYCLE
  // ==========================

  ngOnInit(): void {

    const user = this.authService.getCurrentUser();

    if (
      !user ||
      !user.is_active ||
      !this.authService.getToken() ||
      !['admin', 'guard'].includes(user.role)
    ) {

      this.websocketService.disconnect();

      this.router.navigateByUrl('/login', {
        replaceUrl: true
      });

      return;
    }

    this.currentUser.set(user);

    this.websocketService.connectStaff();
  }

  ngOnDestroy(): void {

    this.websocketService.disconnect();

  }

  // ==========================
  // AUTHORIZATION
  // ==========================

  get isAdmin(): boolean {

    return this.currentUser()?.role === 'admin';

  }

  get visibleMenu(): MenuItem[] {

    const user = this.currentUser();

    if (!user || !user.is_active) {
      return [];
    }

    return this.menuItems
      .filter(item =>
        item.roles.includes(user.role)
      )
      .map(item => {

        if (
          user.role === 'guard' &&
          item.route === '/admin/payments'
        ) {

          return {
            ...item,
            label: 'Thanh toán'
          };

        }

        return item;
      });
  }

  // ==========================
  // DISPLAY HELPERS
  // ==========================

  get roleLabel(): string {

    switch (this.currentUser()?.role) {

      case 'admin':
        return 'Quản trị viên';

      case 'guard':
        return 'Nhân viên bảo vệ';

      case 'user':
        return 'Khách hàng';

      default:
        return 'Chưa xác định';
    }
  }

  get avatar(): string {

    const name =
      this.currentUser()?.name.trim();

    return name
      ? name.charAt(0).toUpperCase()
      : '?';
  }

  // ==========================
  // WEBSOCKET
  // ==========================

  reconnect(): void {

    this.websocketService.connectStaff();

  }

  // ==========================
  // LOGOUT
  // ==========================

  logout(): void {

    this.websocketService.disconnect();

    this.authService.logout();

    this.currentUser.set(null);

    this.router.navigateByUrl('/login', {
      replaceUrl: true
    });
  }
}
