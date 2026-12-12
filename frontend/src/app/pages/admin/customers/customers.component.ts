
import { Component, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { ConfirmationService } from 'primeng/api';

import {
  AuthService,
  User,
  CreateGuardRequest
} from '../../../services/auth.service';

import { UserRole } from '../../../models/parking.models';

@Component({
  selector: 'app-admin-customers',
  standalone: true,
  imports: [FormsModule, ConfirmDialogModule],
  providers: [ConfirmationService],

  template: `
    <div class="customers-page">

      <h1>Quản lý tài khoản</h1>

      <div class="stats-grid">
        <div class="stat-card">
          <span>Tổng tài khoản</span>
          <strong>{{ users().length }}</strong>
        </div>

        <div class="stat-card">
          <span>Khách hàng</span>
          <strong>{{ customerCount }}</strong>
        </div>

        <div class="stat-card">
          <span>Bảo vệ</span>
          <strong>{{ guardCount }}</strong>
        </div>
      </div>

      <div class="toolbar">

        <input
          type="text"
          class="search-input"
          placeholder="Tìm tên, SĐT, email..."
          [(ngModel)]="searchText"
        />

        <select
          class="role-select"
          [(ngModel)]="selectedRole"
        >
          <option value="">Tất cả vai trò</option>
          <option value="admin">Admin</option>
          <option value="guard">Bảo vệ</option>
          <option value="user">Khách hàng</option>
        </select>

        <button
          type="button"
          class="add-button"
          [disabled]="loading() || saving()"
          (click)="loadUsers()"
        >
          Làm mới
        </button>

        <button
          type="button"
          class="add-button"
          [disabled]="loading() || saving()"
          (click)="openAddForm()"
        >
          + Thêm bảo vệ
        </button>

      </div>

      @if (errorMessage()) {
        <p class="form-message" role="alert">{{ errorMessage() }}</p>
      }

      @if (successMessage()) {
        <p class="success-message" role="status">{{ successMessage() }}</p>
      }

      @if (loading()) {

        <p>Đang tải danh sách tài khoản...</p>

      } @else {

        <div class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Họ tên</th>
                <th>SĐT</th>
                <th>Email</th>
                <th>Vai trò</th>
                <th>Trạng thái</th>
                <th>Thao tác</th>
              </tr>
            </thead>

            <tbody>

              @for (user of filteredUsers; track user.id) {
                <tr>
                  <td>{{ user.name }}</td>
                  <td>{{ user.phone }}</td>
                  <td>{{ user.email }}</td>
                  <td>{{ getRoleLabel(user.role) }}</td>

                  <td>
                    <span
                      class="status"
                      [class.active]="user.is_active"
                      [class.locked]="!user.is_active"
                    >
                      {{ user.is_active ? 'Hoạt động' : 'Đã khóa' }}
                    </span>
                  </td>

                  <td>
                    @if (user.role !== 'admin') {

                      <div class="actions">

                        <button
                          type="button"
                          [disabled]="saving()"
                          (click)="toggleUserStatus(user)"
                        >
                          {{ user.is_active ? 'Khóa' : 'Mở khóa' }}
                        </button>

                        <button
                          type="button"
                          [disabled]="saving()"
                          (click)="openResetForm(user)"
                        >
                          Đặt lại MK
                        </button>

                        @if (user.is_active) {
                          <button
                            type="button"
                            class="danger-action"
                            [disabled]="saving()"
                            (click)="revokeUser(user)"
                          >
                            Thu hồi
                          </button>
                        }

                      </div>

                    } @else {
                      <span>—</span>
                    }
                  </td>

                </tr>

              } @empty {
                <tr>
                  <td colspan="6" class="empty-message">
                    Không tìm thấy tài khoản.
                  </td>
                </tr>
              }

            </tbody>
          </table>
        </div>
      }

      @if (showAddForm()) {

        <div class="modal-overlay" (click)="closeForms()">
          <div class="modal" (click)="$event.stopPropagation()">

            <div class="modal-header">
              <h2>Cấp tài khoản bảo vệ</h2>

              <button
                type="button"
                class="close-button"
                [disabled]="saving()"
                (click)="closeForms()"
              >×</button>
            </div>

            <form (ngSubmit)="addGuard()">

              <div class="form-field">
                <label>Họ tên</label>
                <input
                  name="name"
                  [(ngModel)]="newGuard.name"
                  maxlength="100"
                  required
                />
              </div>

              <div class="form-field">
                <label>Số điện thoại</label>
                <input
                  type="tel"
                  name="phone"
                  [(ngModel)]="newGuard.phone"
                  minlength="9"
                  maxlength="20"
                  required
                />
              </div>

              <div class="form-field">
                <label>Email</label>
                <input
                  type="email"
                  name="email"
                  [(ngModel)]="newGuard.email"
                  maxlength="120"
                  required
                />
              </div>

              <div class="form-field">
                <label>Mật khẩu ban đầu</label>
                <input
                  type="password"
                  name="password"
                  [(ngModel)]="newGuard.password"
                  minlength="6"
                  maxlength="128"
                  autocomplete="new-password"
                  required
                />
              </div>

              @if (formMessage()) {
                <p class="form-message">{{ formMessage() }}</p>
              }

              <div class="modal-actions">
                <button
                  type="button"
                  class="cancel-button"
                  [disabled]="saving()"
                  (click)="closeForms()"
                >
                  Hủy
                </button>

                <button
                  type="submit"
                  class="save-button"
                  [disabled]="saving()"
                >
                  {{ saving() ? 'Đang lưu...' : 'Tạo tài khoản' }}
                </button>
              </div>

            </form>
          </div>
        </div>
      }

      @if (resetTarget) {

        <div class="modal-overlay" (click)="closeForms()">
          <div class="modal" (click)="$event.stopPropagation()">

            <div class="modal-header">
              <h2>Đặt lại mật khẩu</h2>
            </div>

            <p>Tài khoản: {{ resetTarget.email }}</p>

            <form (ngSubmit)="resetPassword()">

              <div class="form-field">
                <label>Mật khẩu mới</label>
                <input
                  type="password"
                  name="newPassword"
                  [(ngModel)]="newPassword"
                  minlength="6"
                  maxlength="128"
                  autocomplete="new-password"
                  required
                />
              </div>

              <div class="form-field">
                <label>Xác nhận mật khẩu</label>
                <input
                  type="password"
                  name="confirmPassword"
                  [(ngModel)]="confirmPassword"
                  autocomplete="new-password"
                  required
                />
              </div>

              @if (formMessage()) {
                <p class="form-message">{{ formMessage() }}</p>
              }

              <div class="modal-actions">
                <button
                  type="button"
                  class="cancel-button"
                  [disabled]="saving()"
                  (click)="closeForms()"
                >
                  Hủy
                </button>

                <button
                  type="submit"
                  class="save-button"
                  [disabled]="saving()"
                >
                  {{ saving() ? 'Đang lưu...' : 'Xác nhận' }}
                </button>
              </div>

            </form>
          </div>
        </div>
      }

      <p-confirmdialog />

    </div>
  `,

  styles: [`
    :host {
      display: block;
      min-height: 100vh;
    }

    .customers-page {
      padding: 28px 24px 40px;
      color: #263445;
    }

    h1 {
      margin: 0 0 22px;
      font-size: 23px;
      font-weight: 700;
    }

    .toolbar {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-bottom: 18px;
    }

    .search-input {
      flex: 1;
      min-width: 0;
      height: 43px;
      padding: 0 12px;
      border: 1px solid #d8dde2;
      border-radius: 6px;
      outline: none;
      font-size: 12px;
      background: #fff;
    }

    .search-input:focus {
      border-color: #647b91;
    }

    .add-button {
      height: 43px;
      padding: 0 17px;
      border: none;
      border-radius: 6px;
      background: #354555;
      color: #fff;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
      cursor: pointer;
    }

    .add-button:hover,
    .save-button:hover {
      background: #263445;
    }

    .table-wrapper {
      width: 100%;
      overflow-x: auto;
    }

    table {
      width: 100%;
      min-width: 650px;
      border-collapse: collapse;
      background: #fff;
      font-size: 12px;
    }

    th {
      padding: 14px 10px;
      border-bottom: 1px solid #dce1e5;
      text-align: left;
      font-weight: 600;
      color: #344150;
    }

    td {
      padding: 15px 10px;
      border-bottom: 1px solid #e9ecef;
      color: #424b55;
    }

    .status {
      font-size: 12px;
    }

    .status.active {
      color: #28734f;
    }

    .status.locked {
      color: #b34b4b;
    }

    .action-cell {
      color: #596572;
      cursor: default;
      font-weight: 700;
    }

    .empty-message {
      padding: 30px;
      text-align: center;
      color: #89929b;
    }

    .modal-overlay {
      position: fixed;
      inset: 0;
      z-index: 1000;
      display: grid;
      place-items: center;
      padding: 20px;
      background: rgba(0, 0, 0, .35);
    }

    .modal {
      width: min(440px, 100%);
      padding: 24px;
      border-radius: 10px;
      background: #fff;
      box-shadow: 0 15px 45px rgba(0, 0, 0, .15);
    }

    .modal-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 22px;
    }

    .modal-header h2 {
      margin: 0;
      font-size: 18px;
    }

    .close-button {
      border: none;
      background: transparent;
      font-size: 25px;
      color: #777;
      cursor: pointer;
    }

    .form-field {
      display: flex;
      flex-direction: column;
      gap: 7px;
      margin-bottom: 16px;
    }

    .form-field label {
      font-size: 12px;
      font-weight: 600;
    }

    .form-field input {
      height: 42px;
      padding: 0 11px;
      border: 1px solid #d8dde2;
      border-radius: 6px;
      outline: none;
      font-size: 13px;
    }

    .form-field input:focus {
      border-color: #647b91;
    }

    .form-message {
      color: #b42318;
      font-size: 12px;
    }

    .modal-actions {
      display: flex;
      justify-content: flex-end;
      gap: 9px;
      margin-top: 22px;
    }

    .cancel-button,
    .save-button {
      min-height: 40px;
      padding: 0 15px;
      border-radius: 6px;
      font-size: 12px;
      cursor: pointer;
    }

    .cancel-button {
      border: 1px solid #d8dde2;
      background: #fff;
      color: #424b55;
    }

    .save-button {
      border: none;
      background: #354555;
      color: #fff;
    }

    @media (max-width: 600px) {
      .customers-page {
        padding: 20px 14px;
      }

      h1 {
        font-size: 20px;
      }

      .toolbar {
        align-items: stretch;
        flex-direction: column;
      }

      .add-button {
        width: 100%;
      }
    }
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 12px;
      margin-bottom: 24px;
    }

    .stat-card {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 18px;
      background: #fff;
      border: 1px solid #e1e5e9;
      border-radius: 8px;
    }

    .stat-card span {
      color: #64748b;
      font-size: 12px;
    }

    .stat-card strong {
      font-size: 26px;
    }

    .role-select {
      height: 43px;
      padding: 0 12px;
      border: 1px solid #d8dde2;
      border-radius: 6px;
      background: #fff;
      color: #354555;
      font-size: 12px;
    }

    .actions {
      display: flex;
      gap: 12px;
      white-space: nowrap;
    }

    .actions button {
      border: none;
      background: transparent;
      color: #354555;
      cursor: pointer;
      font-size: 12px;
    }

    .actions .danger-action {
      color: #b42318;
    }

    .success-message {
      color: #15803d;
      font-size: 13px;
    }

    button:disabled {
      opacity: .6;
      cursor: not-allowed;
    }

    @media (max-width: 600px) {
      .stats-grid {
        grid-template-columns: 1fr;
      }
    }
  `]
})

export class CustomersComponent implements OnInit {

  // ==========================
  // STATE
  // ==========================

  users = signal<User[]>([]);

  loading = signal(false);
  saving = signal(false);
  showAddForm = signal(false);

  errorMessage = signal('');
  successMessage = signal('');
  formMessage = signal('');

  searchText = '';
  selectedRole: UserRole | '' = '';

  resetTarget: User | null = null;

  newPassword = '';
  confirmPassword = '';

  newGuard: CreateGuardRequest = this.emptyGuard();

  constructor(
    private authService: AuthService,
    private confirmationService: ConfirmationService
  ) {}

  ngOnInit(): void {
    this.loadUsers();
  }

  // ==========================
  // LOAD USERS
  // ==========================

  loadUsers(): void {

    this.loading.set(true);
    this.errorMessage.set('');

    this.authService.getUsers().subscribe({

      next: users => {
        this.users.set(users);
        this.loading.set(false);
      },

      error: err => {
        this.loading.set(false);

        this.errorMessage.set(
          this.getErrorMessage(
            err,
            'Không thể tải danh sách tài khoản.'
          )
        );
      }

    });
  }

  // ==========================
  // FILTER & STATISTICS
  // ==========================

  get filteredUsers(): User[] {

    const keyword = this.searchText.trim().toLowerCase();

    return this.users().filter(user => {

      const matchesRole =
        !this.selectedRole ||
        user.role === this.selectedRole;

      const matchesKeyword =
        !keyword ||
        user.name.toLowerCase().includes(keyword) ||
        user.phone.toLowerCase().includes(keyword) ||
        user.email.toLowerCase().includes(keyword);

      return matchesRole && matchesKeyword;
    });
  }

  get customerCount(): number {
    return this.users().filter(
      user => user.role === 'user'
    ).length;
  }

  get guardCount(): number {
    return this.users().filter(
      user => user.role === 'guard'
    ).length;
  }

  getRoleLabel(role: UserRole): string {
    switch (role) {
      case 'admin':
        return 'Admin';

      case 'guard':
        return 'Bảo vệ';

      case 'user':
        return 'Khách hàng';

      default:
        return role;
    }
  }

  // ==========================
  // CREATE GUARD
  // ==========================

  private emptyGuard(): CreateGuardRequest {
    return {
      name: '',
      phone: '',
      email: '',
      password: '',
      role: 'guard'
    };
  }

  openAddForm(): void {

    this.newGuard = this.emptyGuard();
    this.formMessage.set('');
    this.showAddForm.set(true);
  }

  addGuard(): void {

    if (this.saving()) return;

    const payload: CreateGuardRequest = {
      name: this.newGuard.name.trim(),
      phone: this.newGuard.phone.trim(),
      email: this.newGuard.email.trim().toLowerCase(),
      password: this.newGuard.password,
      role: 'guard'
    };

    this.formMessage.set('');
    this.successMessage.set('');

    if (!payload.name || !payload.email || !payload.phone) {
      this.formMessage.set('Vui lòng nhập đầy đủ thông tin.');
      return;
    }

    if (payload.phone.length < 9) {
      this.formMessage.set('Số điện thoại không hợp lệ.');
      return;
    }

    if (payload.password.length < 6) {
      this.formMessage.set('Mật khẩu phải có ít nhất 6 ký tự.');
      return;
    }

    this.saving.set(true);

    this.authService.createGuard(payload).subscribe({

      next: () => {
        this.saving.set(false);
        this.closeForms();

        this.successMessage.set(
          'Tạo tài khoản bảo vệ thành công.'
        );

        this.loadUsers();
      },

      error: err => {
        this.saving.set(false);

        this.formMessage.set(
          this.getErrorMessage(
            err,
            'Không thể tạo tài khoản.'
          )
        );
      }

    });
  }

  // ==========================
  // LOCK / UNLOCK
  // ==========================

  toggleUserStatus(user: User): void {

    if (this.saving() || user.role === 'admin') return;

    const newStatus = !user.is_active;

    const action = newStatus ? 'mở khóa' : 'khóa';

    this.confirmationService.confirm({
      header: `Xác nhận ${action} tài khoản`,
      message: `Bạn có muốn ${action} tài khoản ${user.email}?`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: newStatus ? 'Mở khóa' : 'Khóa tài khoản',
      rejectLabel: 'Hủy',
      accept: () => {
        this.executeToggleUserStatus(user, newStatus);
      }
    });
  }

  private executeToggleUserStatus(user: User, newStatus: boolean): void {
    this.saving.set(true);
    this.errorMessage.set('');
    this.successMessage.set('');

    this.authService.updateUserStatus(
      user.id,
      newStatus
    ).subscribe({

      next: updatedUser => {

        this.users.update(users =>
          users.map(item =>
            item.id === updatedUser.id
              ? updatedUser
              : item
          )
        );

        this.saving.set(false);

        this.successMessage.set(
          newStatus
            ? 'Mở khóa tài khoản thành công.'
            : 'Khóa tài khoản thành công.'
        );
      },

      error: err => {
        this.saving.set(false);

        this.errorMessage.set(
          this.getErrorMessage(
            err,
            'Không thể cập nhật tài khoản.'
          )
        );
      }

    });
  }

  // ==========================
  // RESET PASSWORD
  // ==========================

  openResetForm(user: User): void {

    if (user.role === 'admin') return;

    this.resetTarget = user;
    this.newPassword = '';
    this.confirmPassword = '';
    this.formMessage.set('');
  }

  resetPassword(): void {

    if (!this.resetTarget || this.saving()) return;

    this.formMessage.set('');
    this.successMessage.set('');

    if (this.newPassword.length < 6) {
      this.formMessage.set('Mật khẩu phải có ít nhất 6 ký tự.');
      return;
    }

    if (this.newPassword !== this.confirmPassword) {
      this.formMessage.set('Mật khẩu xác nhận không khớp.');
      return;
    }

    this.saving.set(true);

    this.authService.resetUserPassword(
      this.resetTarget.id,
      this.newPassword
    ).subscribe({

      next: () => {
        this.saving.set(false);
        this.closeForms();

        this.successMessage.set(
          'Đặt lại mật khẩu thành công.'
        );
      },

      error: err => {
        this.saving.set(false);

        this.formMessage.set(
          this.getErrorMessage(
            err,
            'Không thể đặt lại mật khẩu.'
          )
        );
      }

    });
  }

  // ==========================
  // REVOKE ACCOUNT
  // ==========================

  revokeUser(user: User): void {

    if (this.saving() || user.role === 'admin') return;

    this.confirmationService.confirm({
      header: 'Xác nhận thu hồi quyền truy cập',
      message: `Thu hồi quyền truy cập của ${user.email}? Tài khoản sẽ không thể đăng nhập lại.`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Thu hồi',
      rejectLabel: 'Hủy',
      accept: () => {
        this.executeRevokeUser(user);
      }
    });
  }

  private executeRevokeUser(user: User): void {
    this.saving.set(true);
    this.errorMessage.set('');
    this.successMessage.set('');

    this.authService.deleteUser(user.id).subscribe({

      next: () => {
        this.saving.set(false);

        this.successMessage.set(
          'Đã thu hồi quyền truy cập tài khoản.'
        );

        this.loadUsers();
      },

      error: err => {
        this.saving.set(false);

        this.errorMessage.set(
          this.getErrorMessage(
            err,
            'Không thể thu hồi tài khoản.'
          )
        );
      }

    });
  }

  // ==========================
  // HELPERS
  // ==========================

  closeForms(): void {

    if (this.saving()) return;

    this.showAddForm.set(false);
    this.resetTarget = null;

    this.newGuard = this.emptyGuard();

    this.newPassword = '';
    this.confirmPassword = '';

    this.formMessage.set('');
  }

  private getErrorMessage(
    err: unknown,
    fallback: string
  ): string {
    const httpErr = err as {
      status?: number;
      error?: { detail?: unknown };
    };

    if (httpErr?.status === 0) {
      return 'Không thể kết nối đến Backend.';
    }

    if (httpErr?.status === 401) {
      return 'Phiên đăng nhập đã hết hạn.';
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

    return fallback;
  }
}
