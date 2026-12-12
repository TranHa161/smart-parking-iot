import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { finalize, timeout } from 'rxjs';

import { AuthService, User } from '../../../services/auth.service';
import { WebsocketService } from '../../../services/websocket.service';

@Component({
  selector: 'app-customer-account',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="account-page">
      <h1>Tài khoản của tôi</h1>

      @if (loadingProfile()) {
        <p class="loading-text">Đang tải thông tin tài khoản...</p>
      } @else if (user(); as currentUser) {
        <section class="profile-card">
          <div class="avatar" aria-hidden="true">{{ avatarLetter }}</div>

          <div class="profile-info">
            <strong>{{ currentUser.name }}</strong>
            <span>{{ currentUser.email }}</span>
            <small class="role-badge">{{ getRoleLabel(currentUser.role) }}</small>
          </div>
        </section>

        <!-- Form sửa hồ sơ -->
        <section class="card-section">
          <h2>Thông tin cá nhân</h2>

          <form (ngSubmit)="saveProfile()" class="account-form">
            <div class="field">
              <label for="profile-email">Email</label>
              <input
                id="profile-email"
                type="email"
                [value]="currentUser.email"
                disabled
              />
            </div>

            <div class="field">
              <label for="profile-name">Họ và tên *</label>
              <input
                id="profile-name"
                name="name"
                type="text"
                [(ngModel)]="profileName"
                maxlength="100"
                [disabled]="savingProfile()"
                required
              />
            </div>

            <div class="field">
              <label for="profile-phone">Số điện thoại *</label>
              <input
                id="profile-phone"
                name="phone"
                type="tel"
                [(ngModel)]="profilePhone"
                minlength="9"
                maxlength="20"
                [disabled]="savingProfile()"
                required
              />
            </div>

            @if (profileMessage()) {
              <p
                class="feedback"
                [class.error]="profileIsError()"
                [attr.role]="profileIsError() ? 'alert' : 'status'"
              >
                {{ profileMessage() }}
              </p>
            }

            <button
              type="submit"
              class="primary-btn"
              [disabled]="savingProfile() || !profileName.trim() || !profilePhone.trim()"
            >
              {{ savingProfile() ? 'Đang lưu...' : 'Lưu thông tin' }}
            </button>
          </form>
        </section>

        <!-- Form đổi mật khẩu -->
        <section class="card-section">
          <h2>Đổi mật khẩu</h2>

          <form (ngSubmit)="submitChangePassword()" class="account-form">
            <div class="field">
              <label for="old-password">Mật khẩu hiện tại *</label>
              <input
                id="old-password"
                name="oldPassword"
                type="password"
                [(ngModel)]="oldPassword"
                autocomplete="current-password"
                [disabled]="changingPassword()"
                required
              />
            </div>

            <div class="field">
              <label for="new-password">Mật khẩu mới *</label>
              <input
                id="new-password"
                name="newPassword"
                type="password"
                [(ngModel)]="newPassword"
                minlength="6"
                maxlength="128"
                autocomplete="new-password"
                placeholder="Ít nhất 6 ký tự"
                [disabled]="changingPassword()"
                required
              />
            </div>

            <div class="field">
              <label for="confirm-password">Xác nhận mật khẩu mới *</label>
              <input
                id="confirm-password"
                name="confirmPassword"
                type="password"
                [(ngModel)]="confirmPassword"
                autocomplete="new-password"
                [disabled]="changingPassword()"
                required
              />
            </div>

            @if (passwordMessage()) {
              <p
                class="feedback"
                [class.error]="passwordIsError()"
                [attr.role]="passwordIsError() ? 'alert' : 'status'"
              >
                {{ passwordMessage() }}
              </p>
            }

            <button
              type="submit"
              class="primary-btn"
              [disabled]="
                changingPassword() ||
                !oldPassword ||
                newPassword.length < 6 ||
                !confirmPassword
              "
            >
              {{ changingPassword() ? 'Đang cập nhật...' : 'Đổi mật khẩu' }}
            </button>
          </form>
        </section>

        <button
          type="button"
          class="logout-button"
          (click)="logout()"
        >
          <i class="pi pi-sign-out"></i>
          Đăng xuất
        </button>
      } @else {
        <p class="feedback error" role="alert">
          Không thể tải thông tin tài khoản. Vui lòng đăng nhập lại.
        </p>
      }
    </div>
  `,
  styles: [`
    :host {
      display: block;
      min-height: 100vh;
    }

    .account-page {
      max-width: 720px;
      width: 100%;
      padding: 28px 30px 48px;
      color: #252d36;
    }

    h1 {
      font-size: 23px;
      font-weight: 700;
      margin: 0 0 24px;
    }

    h2 {
      font-size: 16px;
      font-weight: 700;
      margin: 0 0 16px;
    }

    .loading-text {
      color: #64748b;
      font-size: 13px;
    }

    .profile-card {
      display: flex;
      align-items: center;
      gap: 16px;
      padding: 18px;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      background: #fff;
      margin-bottom: 20px;
    }

    .avatar {
      width: 54px;
      height: 54px;
      flex-shrink: 0;
      border-radius: 50%;
      background: #0f766e;
      color: #fff;
      font-size: 22px;
      font-weight: 700;
      display: grid;
      place-items: center;
    }

    .profile-info {
      display: flex;
      flex-direction: column;
      gap: 4px;
      flex: 1;
      min-width: 0;
    }

    .profile-info strong {
      font-size: 16px;
      font-weight: 700;
    }

    .profile-info span {
      font-size: 13px;
      color: #64748b;
      overflow-wrap: anywhere;
    }

    .role-badge {
      display: inline-block;
      align-self: flex-start;
      margin-top: 2px;
      padding: 3px 9px;
      border-radius: 999px;
      background: #e7f6f3;
      color: #0f766e;
      font-size: 11px;
      font-weight: 600;
    }

    .card-section {
      padding: 20px;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      background: #fff;
      margin-bottom: 18px;
    }

    .account-form {
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .field {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .field label {
      font-size: 12px;
      font-weight: 600;
      color: #475569;
    }

    .field input {
      height: 42px;
      padding: 0 12px;
      border: 1px solid #cbd5e1;
      border-radius: 7px;
      font-size: 13px;
      background: #fff;
      color: #1e293b;
    }

    .field input:disabled {
      background: #f1f5f9;
      color: #64748b;
    }

    .primary-btn {
      align-self: flex-start;
      min-height: 40px;
      padding: 0 18px;
      border: none;
      border-radius: 7px;
      background: #0f766e;
      color: #fff;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }

    .primary-btn:disabled {
      opacity: .5;
      cursor: not-allowed;
    }

    .feedback {
      margin: 0;
      padding: 10px 12px;
      border-radius: 6px;
      background: #dcfce7;
      color: #15803d;
      font-size: 12px;
    }

    .feedback.error {
      background: #fee2e2;
      color: #b91c1c;
    }

    .logout-button {
      width: 100%;
      min-height: 48px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 12px 15px;
      border: 1px solid #fecaca;
      border-radius: 8px;
      background: #fff;
      color: #b91c1c;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }

    .logout-button:hover {
      background: #fef2f2;
    }

    @media (max-width: 600px) {
      .account-page {
        padding: 20px 14px 36px;
      }

      h1 {
        font-size: 20px;
      }

      .primary-btn {
        width: 100%;
      }
    }
  `]
})
export class AccountComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly authService = inject(AuthService);
  private readonly websocketService = inject(WebsocketService);
  private readonly router = inject(Router);

  readonly user = signal<User | null>(null);
  readonly loadingProfile = signal(true);
  readonly savingProfile = signal(false);
  readonly changingPassword = signal(false);

  readonly profileMessage = signal('');
  readonly profileIsError = signal(false);
  readonly passwordMessage = signal('');
  readonly passwordIsError = signal(false);

  profileName = '';
  profilePhone = '';

  oldPassword = '';
  newPassword = '';
  confirmPassword = '';

  ngOnInit(): void {
    const cached = this.authService.getCurrentUser();
    if (cached) {
      this.applyUser(cached);
    }

    this.authService
      .getMe()
      .pipe(
        timeout(15000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.loadingProfile.set(false))
      )
      .subscribe({
        next: freshUser => {
          this.applyUser(freshUser);
        },
        error: () => {
          // Nếu có cached user vẫn hiển thị; nếu không sẽ hiện thông báo lỗi.
        }
      });
  }

  private applyUser(u: User): void {
    this.user.set(u);
    this.profileName = u.name;
    this.profilePhone = u.phone;
  }

  get avatarLetter(): string {
    const name = this.user()?.name?.trim();
    return name ? name.charAt(0).toUpperCase() : 'U';
  }

  getRoleLabel(role: User['role']): string {
    switch (role) {
      case 'admin':
        return 'Quản trị viên';
      case 'guard':
        return 'Nhân viên bảo vệ';
      default:
        return 'Khách hàng';
    }
  }

  saveProfile(): void {
    if (this.savingProfile()) return;

    const name = this.profileName.trim();
    const phone = this.profilePhone.trim();

    this.profileMessage.set('');
    this.profileIsError.set(false);

    if (!name) {
      this.profileMessage.set('Vui lòng nhập họ và tên.');
      this.profileIsError.set(true);
      return;
    }

    if (!/^[0-9+\s()-]{9,20}$/.test(phone)) {
      this.profileMessage.set('Số điện thoại không hợp lệ (9–20 ký tự số).');
      this.profileIsError.set(true);
      return;
    }

    this.savingProfile.set(true);
    this.authService
      .updateProfile({ name, phone })
      .pipe(
        timeout(15000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.savingProfile.set(false))
      )
      .subscribe({
        next: updated => {
          this.applyUser(updated);
          this.profileMessage.set('Đã cập nhật thông tin cá nhân.');
          this.profileIsError.set(false);
        },
        error: (err: unknown) => {
          const httpErr = err as { status?: number; error?: { detail?: unknown } };
          if (httpErr?.status === 404) {
            this.profileMessage.set('Chức năng cập nhật hồ sơ đang được cập nhật.');
          } else {
            const detail = httpErr?.error?.detail;
            this.profileMessage.set(
              typeof detail === 'string'
                ? detail
                : 'Không thể cập nhật thông tin cá nhân.'
            );
          }
          this.profileIsError.set(true);
        }
      });
  }

  submitChangePassword(): void {
    if (this.changingPassword()) return;

    this.passwordMessage.set('');
    this.passwordIsError.set(false);

    if (!this.oldPassword) {
      this.passwordMessage.set('Vui lòng nhập mật khẩu hiện tại.');
      this.passwordIsError.set(true);
      return;
    }
    if (this.newPassword.length < 6) {
      this.passwordMessage.set('Mật khẩu mới cần ít nhất 6 ký tự.');
      this.passwordIsError.set(true);
      return;
    }
    if (this.newPassword !== this.confirmPassword) {
      this.passwordMessage.set('Mật khẩu xác nhận không khớp.');
      this.passwordIsError.set(true);
      return;
    }

    this.changingPassword.set(true);
    this.authService
      .changePassword(this.oldPassword, this.newPassword)
      .pipe(
        timeout(15000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.changingPassword.set(false))
      )
      .subscribe({
        next: () => {
          this.oldPassword = '';
          this.newPassword = '';
          this.confirmPassword = '';
          this.passwordMessage.set('Đổi mật khẩu thành công.');
          this.passwordIsError.set(false);
        },
        error: (err: unknown) => {
          const httpErr = err as { error?: { detail?: unknown } };
          const detail = httpErr?.error?.detail;
          this.passwordMessage.set(
            typeof detail === 'string' ? detail : 'Không thể đổi mật khẩu.'
          );
          this.passwordIsError.set(true);
        }
      });
  }

  logout(): void {
    this.websocketService.disconnect();
    this.authService.logout();
    this.router.navigateByUrl('/login', { replaceUrl: true });
  }
}
