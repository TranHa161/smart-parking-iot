import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { AuthService } from '../../services/auth.service';
import { UserRole } from '../../models/parking.models';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <div class="auth-wrap">
      <aside class="auth-art">
        <a class="brand" routerLink="/home"><span class="brand-mark"><i class="pi pi-car"></i></span> ParkSmart</a>
        <div class="art-copy">
          <h1>Đỗ xe dễ dàng.<br>Di chuyển thảnh thơi.</h1>
          <p>Giữ chỗ trước, đến nơi đưa mã QR là vào.</p>
          
        </div>
        <small>Giải pháp bãi đỗ xe thông minh</small>
      </aside>
      <main class="auth-side">
        <form class="auth-card" (ngSubmit)="submit()">
          <h1 style="font-size:32px">Đăng nhập</h1>

          <div class="form-field">
            <label for="email">Email</label>
            <input class="app-input" id="email" type="email" name="email" [(ngModel)]="email" placeholder="ban@example.com" autocomplete="email" required>
          </div>
          <div class="form-field">
            <label for="password">Mật khẩu</label>
            <div class="password-field">
              <input class="app-input" [type]="showPassword ? 'text' : 'password'" id="password" name="password" [(ngModel)]="password" placeholder="Nhập mật khẩu" autocomplete="current-password" required>
              <button type="button" [attr.aria-label]="showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'" (click)="showPassword = !showPassword">
                <i class="pi" [class.pi-eye]="!showPassword" [class.pi-eye-slash]="showPassword"></i>
              </button>
            </div>
          </div>
          
          <button type="submit" class="app-button full-button" [disabled]="loading || !email.trim() || !password">
            Đăng nhập <i [class]="loading ? 'pi pi-spinner pi-spin' : 'pi pi-arrow-right'"></i>
          </button>
          <p class="error-text" *ngIf="error" role="alert">{{ error }}</p>
          <div class="auth-bottom">Chưa có tài khoản? <a routerLink="/register" [queryParams]="returnUrl ? { returnUrl } : {}"><b>Tạo tài khoản</b></a></div>
        </form>
      </main>
    </div>
  `
})
export class LoginComponent {
  email = '';
  password = '';
  error = '';
  loading = false;
  showPassword = false;
  returnUrl = '';

  constructor(
    private auth: AuthService,
    private router: Router,
    private route: ActivatedRoute
  ) {
    const raw = this.route.snapshot.queryParamMap.get('returnUrl') || '';
    this.returnUrl = this.isSafeRelativeUrl(raw) ? raw : '';
    if (this.route.snapshot.queryParamMap.has('expired')) {
      this.error = 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
    }
  }

  private isSafeRelativeUrl(url: string): boolean {
    return url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/login');
  }

  private canUseReturnUrl(role: UserRole, url: string): boolean {
    if (!url) return false;
    if (role === 'user') {
      return !url.startsWith('/admin');
    }
    if (role === 'guard') {
      return (
        url.startsWith('/admin/check-in') ||
        url.startsWith('/admin/parking-sessions') ||
        url.startsWith('/admin/payments') ||
        url.startsWith('/admin/account')
      );
    }
    if (role === 'admin') {
      return url.startsWith('/admin');
    }
    return false;
  }

  submit(): void {
    if (this.loading) return;

    this.error = '';

    if (!this.email.trim() || !this.password) {
      this.error = 'Vui lòng nhập email và mật khẩu.';
      return;
    }

    this.loading = true;

    this.auth.login(
      this.email.trim(),
      this.password
    ).subscribe({
      next: response => {
        this.loading = false;

        if (!response.user.is_active) {
          this.auth.logout();
          this.error = 'Tài khoản của bạn đã bị khóa.';
          return;
        }

        if (this.canUseReturnUrl(response.user.role, this.returnUrl)) {
          this.router.navigateByUrl(this.returnUrl);
          return;
        }

        switch (response.user.role) {
          case 'admin':
            this.router.navigateByUrl('/admin/dashboard');
            break;

          case 'guard':
            this.router.navigateByUrl('/admin/check-in');
            break;

          case 'user':
            this.router.navigateByUrl('/home');
            break;

          default:
            this.auth.logout();
            this.error = 'Vai trò tài khoản không hợp lệ.';
        }
      },

      error: (err: unknown) => {
        this.loading = false;
        const httpErr = err as { status?: number; error?: { detail?: unknown } };

        if (httpErr?.status === 0) {
          this.error = 'Không kết nối được máy chủ.';
          return;
        }

        const detail = httpErr?.error?.detail;
        this.error = typeof detail === 'string'
          ? detail
          : 'Đăng nhập thất bại. Vui lòng kiểm tra thông tin.';
      }
    });
  }
}
