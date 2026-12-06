
import { Component } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../../services/auth.service';

@Component({
  selector: 'app-customer-account',
  standalone: true,
  template: `
    <div class="account-page">
      <h1>Tài khoản</h1>

      <section class="profile-card">
        <div class="avatar"></div>

        <div class="profile-info">
          <strong>{{ user?.name || 'Nguyễn Văn A' }}</strong>
          <span>{{ user?.email || 'nguyenvana@example.com' }}</span>
        </div>

        <button class="edit-button" type="button">
          Chỉnh sửa
        </button>
      </section>

      <section class="settings-list">
        <button type="button" class="setting-item">
          <span>Thông tin cá nhân</span>
          <i class="pi pi-angle-right"></i>
        </button>

        <button type="button" class="setting-item">
          <span>Đổi mật khẩu</span>
          <i class="pi pi-angle-right"></i>
        </button>

        <button type="button" class="setting-item">
          <span>Thông báo</span>
          <i class="pi pi-angle-right"></i>
        </button>

        <button type="button" class="setting-item">
          <span>Hỗ trợ</span>
          <i class="pi pi-angle-right"></i>
        </button>
      </section>

      <button
        type="button"
        class="logout-button"
        (click)="logout()"
      >
        Đăng xuất
      </button>
    </div>
  `,
  styles: [`
    :host {
      display: block;
      min-height: 100vh;
    }

    .account-page {
      width: 100%;
      padding: 28px 30px;
      color: #252d36;
    }

    h1 {
      font-size: 23px;
      font-weight: 700;
      margin: 0 0 24px;
    }

    .profile-card {
      min-height: 88px;
      display: flex;
      align-items: center;
      gap: 15px;
      padding: 14px 15px;
      border: 1px solid #dedede;
      border-radius: 7px;
      margin-bottom: 20px;
    }

    .avatar {
      width: 54px;
      height: 54px;
      flex-shrink: 0;
      border-radius: 50%;
      background: #d9dde2;
    }

    .profile-info {
      display: flex;
      flex-direction: column;
      gap: 5px;
      flex: 1;
      min-width: 0;
    }

    .profile-info strong {
      font-size: 15px;
      font-weight: 700;
    }

    .profile-info span {
      font-size: 12px;
      color: #777;
      overflow-wrap: anywhere;
    }

    .edit-button {
      padding: 10px 16px;
      border: 1px solid #c8c8c8;
      border-radius: 6px;
      background: #fff;
      color: #252d36;
      font-size: 12px;
      cursor: pointer;
      white-space: nowrap;
    }

    .edit-button:hover {
      background: #f5f5f5;
    }

    .settings-list {
      width: 100%;
      margin-top: 20px;
    }

    .setting-item {
      width: 100%;
      min-height: 47px;
      padding: 12px 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      border: none;
      border-bottom: 1px solid #e8e8e8;
      background: transparent;
      color: #333;
      text-align: left;
      font-size: 13px;
      cursor: pointer;
    }

    .setting-item i {
      font-size: 12px;
      color: #777;
    }

    .setting-item:hover {
      background: #fafafa;
    }

    .logout-button {
      width: 100%;
      min-height: 54px;
      margin-top: 18px;
      padding: 12px 15px;
      border: 1px solid #dedede;
      border-radius: 7px;
      background: #fff;
      color: #333;
      text-align: left;
      font-size: 13px;
      cursor: pointer;
    }

    .logout-button:hover {
      background: #f5f5f5;
    }

    @media (max-width: 600px) {
      .account-page {
        padding: 22px 16px;
      }

      h1 {
        font-size: 20px;
      }

      .profile-card {
        gap: 10px;
        padding: 12px;
      }

      .avatar {
        width: 44px;
        height: 44px;
      }

      .edit-button {
        padding: 8px 10px;
      }
    }
  `]
})
export class AccountComponent {
  user: { name: string; email: string; phone: string } | null;

  constructor(
    private authService: AuthService,
    private router: Router
  ) {
    this.user = this.authService.getCurrentUser();
  }

  logout(): void {
    this.authService.logout();
    this.router.navigate(['/login']);
  }
}
