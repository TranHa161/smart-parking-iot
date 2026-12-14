import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth.service';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <div class="auth-wrap">
      <aside class="auth-art">
        <a class="brand" routerLink="/home"><span class="brand-mark"><i class="pi pi-car"></i></span> ParkSmart</a>
        <div class="art-copy">
          <h1>Một chỗ đỗ.<br>Một hành trình nhẹ nhàng.</h1>
          <p>Tạo tài khoản để giữ chỗ trước khi đến.</p>
          
        </div>
        <small>Giải pháp bãi đỗ xe thông minh</small>
      </aside>
      <main class="auth-side">
        <form class="auth-card" (ngSubmit)="submit()">
          <h1 style="font-size:32px">Đăng ký</h1>
          <div class="form-field">
            <label for="name">Họ và tên</label>
            <input class="app-input" id="name" name="name" [(ngModel)]="name" placeholder="Nhập họ và tên" autocomplete="name" required>
          </div>
          <div class="form-field">
            <label for="email">Email</label>
            <input class="app-input" id="email" name="email" type="email" [(ngModel)]="email" placeholder="ban@example.com" autocomplete="email" required>
          </div>
          <div class="form-field">
            <label for="phone">Số điện thoại</label>
            <input class="app-input" id="phone" name="phone" [(ngModel)]="phone" placeholder="09xx xxx xxx" autocomplete="tel" required>
          </div>
          <div class="form-field">
            <label for="password">Mật khẩu</label>
            <div class="password-field">
              <input class="app-input" [type]="showPassword ? 'text' : 'password'" id="password" name="password" [(ngModel)]="password" placeholder="Ít nhất 6 ký tự" autocomplete="new-password" required>
              <button type="button" [attr.aria-label]="showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'" (click)="showPassword = !showPassword">
                <i class="pi" [class.pi-eye]="!showPassword" [class.pi-eye-slash]="showPassword"></i>
              </button>
            </div>
          </div>
          <div class="form-field">
            <label for="confirmPassword">Xác nhận mật khẩu</label>
            <div class="password-field">
              <input class="app-input" [type]="showPassword ? 'text' : 'password'" id="confirmPassword" name="confirmPassword" [(ngModel)]="confirmPassword" placeholder="Nhập lại mật khẩu" autocomplete="new-password" required>
              <button type="button" [attr.aria-label]="showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'" (click)="showPassword = !showPassword">
                <i class="pi" [class.pi-eye]="!showPassword" [class.pi-eye-slash]="showPassword"></i>
              </button>
            </div>
          </div>
          <button type="submit" class="app-button full-button" [disabled]="loading || !name.trim() || !email.trim() || !phone.trim() || password.length < 6 || !confirmPassword">
            Tạo tài khoản <i [class]="loading ? 'pi pi-spinner pi-spin' : 'pi pi-user-plus'"></i>
          </button>
          <p class="error-text" *ngIf="error" role="alert">{{ error }}</p>
          <p class="auth-bottom">Đã có tài khoản? <a routerLink="/login" [queryParams]="returnUrl ? { returnUrl } : {}"><b>Đăng nhập</b></a></p>
        </form>
      </main>
    </div>
  `
})
export class RegisterComponent {
  name = '';
  email = '';
  phone = '';
  password = '';
  confirmPassword = '';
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
  }

  private isSafeRelativeUrl(url: string): boolean {
    return url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/admin');
  }

  submit(): void {
    if (this.loading) return;

    this.error = '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.email.trim())) {
      this.error = 'Vui lòng nhập email hợp lệ.';
      return;
    }
    if (!/^[0-9+\s()-]{9,15}$/.test(this.phone.trim())) {
      this.error = 'Vui lòng nhập số điện thoại hợp lệ.';
      return;
    }
    if (this.password.length < 6) {
      this.error = 'Mật khẩu cần có ít nhất 6 ký tự.';
      return;
    }
    if (this.password !== this.confirmPassword) {
      this.error = 'Mật khẩu xác nhận không khớp.';
      return;
    }

    this.loading = true;
    this.auth.register(
      this.name.trim(),
      this.email.trim(),
      this.phone.trim(),
      this.password
    ).subscribe({
      next: response => {
        this.loading = false;
        // Backend trả sẵn access_token + user -> tự đăng nhập và đi thẳng tới returnUrl hoặc /booking
        if (response?.access_token && response?.user) {
          this.router.navigateByUrl(this.returnUrl || '/booking');
        } else {
          this.router.navigate(['/login'], {
            queryParams: this.returnUrl ? { returnUrl: this.returnUrl } : {}
          });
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
        this.error = typeof detail === 'string' ? detail : 'Đăng ký thất bại.';
      }
    });
  }
}
