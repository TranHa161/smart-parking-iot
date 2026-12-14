import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';

import {
  ParkingSlot,
  SlotStatus,
  SlotCreateRequest
} from '../../../models/parking.models';

import { SlotService } from '../../../services/slot.service';
import { ConfigService } from '../../../services/config.service';
import { WebsocketService } from '../../../services/websocket.service';
import { formatVnDate } from '../../../shared/date.util';
import { LotTabsComponent } from '../lot-tabs.component';

@Component({
  selector: 'app-admin-parking-lots',
  standalone: true,
  imports: [FormsModule, LotTabsComponent],
  template: `
    <div class="parking-page">
      <h1>Bãi xe & thiết bị</h1>
      <app-lot-tabs />

      <!-- Thống kê -->
      <div class="stats-grid">
        <div class="stat-card">
          <span>Tổng số chỗ</span>
          <strong>{{ slots().length }}</strong>
        </div>

        <div class="stat-card">
          <span>Còn trống</span>
          <strong class="available">
            {{ availableCount }}
          </strong>
        </div>

        <div class="stat-card">
          <span>Đã đặt</span>
          <strong class="reserved">
            {{ reservedCount }}
          </strong>
        </div>

        <div class="stat-card">
          <span>Đang có xe</span>
          <strong class="occupied">
            {{ occupiedCount }}
          </strong>
        </div>
      </div>

      <!-- Tìm kiếm và thao tác -->
      <div class="toolbar">
        <input
          class="search-input"
          type="text"
          placeholder="Tìm mã chỗ, cảm biến..."
          [(ngModel)]="searchText"
        />

        <button
          class="cancel-button"
          type="button"
          [disabled]="loading() || saving()"
          (click)="loadSlots()"
        >
          Làm mới
        </button>

        <button
          class="add-button"
          type="button"
          [disabled]="loading() || saving()"
          (click)="openAddForm()"
        >
          + Thêm chỗ
        </button>
      </div>

      @if (errorMessage()) {
        <p class="error-message" role="alert">
          {{ errorMessage() }}
        </p>
      }

      @if (successMessage()) {
        <p class="success-message" role="status">
          {{ successMessage() }}
        </p>
      }

      

      @if (loading()) {
        <p>Đang tải dữ liệu...</p>
      } @else {
        <div class="table-wrapper">
          <table class="stack-table">
            <thead>
              <tr>
                <th>Vị trí</th>
                <th>Trạng thái</th>
                <th>Cảm biến</th>
                <th>Chân mạch</th>
                <th>Khoảng cách</th>
                <th>Cập nhật</th>
                <th>Thao tác</th>
              </tr>
            </thead>

            <tbody>
              @for (slot of filteredSlots; track slot.id) {
                <tr>
                  <td data-label="Vị trí"><strong>{{ slot.code }}</strong></td>
                  <td data-label="Trạng thái">
                    <span
                      class="status"
                      [class.available]="slot.status === 'AVAILABLE'"
                      [class.reserved]="slot.status === 'RESERVED'"
                      [class.occupied]="slot.status === 'OCCUPIED'"
                    >
                      {{ getStatusLabel(slot.status) }}
                    </span>
                  </td>
                  <td data-label="Cảm biến">{{ slot.sensor_id || 'Chưa gán' }}</td>
                  <td data-label="Chân mạch">{{ slot.hw_index ?? '—' }}</td>

                  

                  <td data-label="Khoảng cách">
                    @if (slot.distance_measured === false) {
                      —
                    } @else {
                      {{ slot.distance_cm }} cm
                    }
                  </td>
                  <td data-label="Cập nhật">{{ formatDate(slot.updated_at) }}</td>

                  <td data-label="Thao tác">
                    <div class="actions">
                      <button
                        type="button"
                        [disabled]="saving()"
                        (click)="openEditForm(slot)"
                      >
                        Đổi trạng thái
                      </button>
                    </div>
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="7" class="empty-message">
                    Không tìm thấy vị trí đỗ xe.
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }

      <!-- Modal -->
      @if (showForm()) {
        <div class="modal-overlay" (click)="closeForm()">
          <div class="modal" (click)="$event.stopPropagation()">

            <div class="modal-header">
              <h2>
                {{ editingSlot ? 'Đổi trạng thái chỗ' : 'Thêm chỗ' }}
              </h2>

              <button
                type="button"
                class="close-button"
                [disabled]="saving()"
                (click)="closeForm()"
              >
                ×
              </button>
            </div>

            <form (ngSubmit)="saveSlot()">

              @if (editingSlot) {
                <div class="form-field">
                  <label>Mã chỗ</label>
                  <input [value]="editingSlot.code" disabled />
                </div>

                <div class="form-field">
                  <label>Trạng thái mới</label>

                  <select
                    name="status"
                    [(ngModel)]="selectedStatus"
                    [disabled]="saving()"
                    required
                  >
                    <option value="AVAILABLE">Còn trống</option>
                    <option value="RESERVED">Đã đặt</option>
                    <option value="OCCUPIED">Đang có xe</option>
                  </select>
                </div>

                <p class="warning-message">
                  Chỉ sửa khi cảm biến báo sai.
                </p>

              } @else {

                <div class="form-field">
                  <label for="slot-code">Mã chỗ *</label>
                  <input
                    id="slot-code"
                    name="code"
                    [(ngModel)]="formData.code"
                    placeholder="Ví dụ: A01"
                    [disabled]="saving()"
                    required
                  />
                </div>

                <div class="form-field">
                  <label for="slot-hw-index">
                    Chân mạch *
                  </label>
                  <select
                    id="slot-hw-index"
                    name="hw_index"
                    [(ngModel)]="formData.hw_index"
                    [disabled]="saving()"
                    required
                  >
                    @for (idx of hardwareIndexOptions; track idx) {
                      <option [ngValue]="idx">
                        Cảm biến số {{ idx }}
                      </option>
                    }
                  </select>
                </div>

                <div class="form-field">
                  <label for="slot-sensor">Mã cảm biến</label>
                  <input
                    id="slot-sensor"
                    name="sensor_id"
                    [(ngModel)]="formData.sensor_id"
                    [disabled]="saving()"
                    placeholder="Nhập mã cảm biến"
                  />
                </div>

              }

              @if (formMessage()) {
                <p class="error-message">
                  {{ formMessage() }}
                </p>
              }

              <div class="modal-actions">
                <button
                  type="button"
                  class="cancel-button"
                  [disabled]="saving()"
                  (click)="closeForm()"
                >
                  Hủy
                </button>

                <button
                  type="submit"
                  class="save-button"
                  [disabled]="saving()"
                >
                  {{ saving() ? 'Đang lưu...' : 'Lưu' }}
                </button>
              </div>

            </form>
          </div>
        </div>
      }
    </div>
  `,

  styles: [`
    :host {
      display: block;
      min-height: 100vh;
    }

    .parking-page {
      color: #263445;
    }

    h1 {
      margin: 0 0 22px;
      font-size: 23px;
      font-weight: 700;
    }

    h2 {
      margin: 0 0 15px;
      font-size: 14px;
      font-weight: 700;
    }

    .toolbar {
      display: flex;
      gap: 10px;
      margin-bottom: 20px;
    }

    .search-input {
      flex: 1;
      min-width: 0;
      height: 44px;
      padding: 0 12px;
      border: 1px solid #d8dde2;
      border-radius: 6px;
      outline: none;
      font-size: 14px;
    }

    .search-input:focus {
      border-color: #647b91;
    }

    button {
      font: inherit;
      cursor: pointer;
    }

    .add-button {
      height: 44px;
      padding: 0 17px;
      border: none;
      border-radius: 6px;
      background: var(--brand);
      color: #fff;
      font-size: 14px;
      font-weight: 600;
      white-space: nowrap;
    }

    .table-wrapper {
      width: 100%;
      overflow-x: auto;
    }

    table {
      width: 100%;
      min-width: 700px;
      border-collapse: collapse;
      background: #fff;
      font-size: 14px;
    }

    th {
      padding: 14px 10px;
      border-bottom: 1px solid #dce1e5;
      text-align: left;
      font-weight: 600;
      white-space: nowrap;
    }

    td {
      padding: 15px 10px;
      border-bottom: 1px solid #e9ecef;
    }

    .status {
      color: #28734f;
      font-size: 14px;
    }

    .status.full {
      color: #b34b4b;
    }

    .actions {
      display: flex;
      align-items: center;
      gap: 5px;
      white-space: nowrap;
    }

    .actions button {
      padding: 0;
      border: none;
      background: transparent;
      color: #354555;
      font-size: 14px;
    }

    .actions .delete-action {
      color: #b34b4b;
    }

    .empty-message {
      padding: 30px;
      text-align: center;
      color: #64748b;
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
      width: min(460px, 100%);
      max-height: 90vh;
      overflow-y: auto;
      padding: 24px;
      border-radius: 10px;
      background: #fff;
      box-shadow: 0 15px 45px rgba(0, 0, 0, .15);
    }

    .modal-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 22px;
    }

    .modal-header h2 {
      margin: 0;
      font-size: 18px;
    }

    .close-button {
      border: none;
      background: transparent;
      color: #777;
      font-size: 25px;
    }

    .form-field {
      display: flex;
      flex-direction: column;
      gap: 7px;
      margin-bottom: 15px;
    }

    .form-field label {
      font-size: 14px;
      font-weight: 600;
    }

    .form-field input {
      width: 100%;
      height: 44px;
      padding: 0 11px;
      border: 1px solid #d8dde2;
      border-radius: 6px;
      outline: none;
      font-size: 14px;
    }

    .form-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }

    .error-message {
      color: #b42318;
      font-size: 14px;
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
      font-size: 14px;
    }

    .cancel-button {
      border: 1px solid #d8dde2;
      background: #fff;
      color: #424b55;
    }

    .save-button {
      border: none;
      background: var(--brand);
      color: #fff;
    }

    @media (max-width: 600px) {

      h1 {
        font-size: 20px;
      }

      .toolbar {
        flex-direction: column;
      }

      .search-input { flex: none; }

      .add-button {
        width: 100%;
      }
    }

    .stats-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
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
      font-size: 14px;
      color: #64748b;
    }

    .stat-card strong {
      font-size: 26px;
    }

    .available {
      color: #15803d !important;
    }

    .reserved {
      color: #b45309 !important;
    }

    .occupied {
      color: #b91c1c !important;
    }

    .form-field select {
      width: 100%;
      height: 44px;
      padding: 0 11px;
      border: 1px solid #d8dde2;
      border-radius: 6px;
      background: #fff;
      font-size: 14px;
    }

    .success-message {
      color: #15803d;
      font-size: 14px;
    }

    .warning-message {
      color: #b45309;
      font-size: 14px;
      line-height: 1.5;
    }

    .unmeasured-note {
      color: #64748b;
      font-size: 13px;
    }

    button:disabled {
      opacity: .6;
      cursor: not-allowed;
    }

    @media (max-width: 768px) {
      .stats-grid {
        grid-template-columns: repeat(2, 1fr);
      }
    }

    h1 { margin: 0 0 18px; font-size: 24px; }
    .toolbar .cancel-button, .toolbar .add-button { min-height: 44px; }
    .actions button { min-height: 36px; padding: 0 12px; border: 1px solid #d8dde2; border-radius: 6px; background: #fff; }
  `]
})

export class ParkingLotsComponent implements OnInit {

  // ==========================
  // STATE
  // ==========================

  slots = signal<ParkingSlot[]>([]);

  loading = signal(false);
  saving = signal(false);
  showForm = signal(false);

  errorMessage = signal('');
  successMessage = signal('');
  formMessage = signal('');

  searchText = '';

  editingSlot: ParkingSlot | null = null;

  selectedStatus: SlotStatus = 'AVAILABLE';

  formData: SlotCreateRequest = {
    code: '',
    hw_index: 1,
    sensor_id: ''
  };

  private destroyRef = inject(DestroyRef);

  constructor(
    private slotService: SlotService,
    private configService: ConfigService,
    private websocketService: WebsocketService
  ) {}

  get maxHardwareSlots(): number {
    return Math.max(1, this.configService.config()?.slot_count ?? 3);
  }

  get hardwareIndexOptions(): number[] {
    return Array.from(
      { length: this.maxHardwareSlots },
      (_, index) => index + 1
    );
  }

  // ==========================
  // LIFECYCLE
  // ==========================

  ngOnInit(): void {
    this.configService.loadConfig()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe();
    this.loadSlots();
    this.setupRealtimeListeners();
  }

  private setupRealtimeListeners(): void {
    this.websocketService
      .on('SLOT_UPDATED')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.slotService.getSlots().subscribe({
          next: (data) => this.slots.set(data)
        });
      });
  }

  // ==========================
  // GET SLOTS
  // ==========================

  loadSlots(): void {
    this.loading.set(true);
    this.errorMessage.set('');

    this.slotService.getSlots().subscribe({
      next: (data) => {
        this.slots.set(data);
        this.loading.set(false);
      },

      error: (err) => {
        this.errorMessage.set(
          this.getErrorMessage(err, 'Không thể tải danh sách chỗ.')
        );

        this.loading.set(false);
      }
    });
  }

  // ==========================
  // SEARCH
  // ==========================

  get filteredSlots(): ParkingSlot[] {
    const keyword = this.searchText.trim().toLowerCase();

    if (!keyword) {
      return this.slots();
    }

    return this.slots().filter(slot =>
      slot.code.toLowerCase().includes(keyword) ||
      (slot.sensor_id ?? '').toLowerCase().includes(keyword)
    );
  }

  // ==========================
  // STATISTICS
  // ==========================

  get availableCount(): number {
    return this.slots().filter(
      slot => slot.status === 'AVAILABLE'
    ).length;
  }

  get reservedCount(): number {
    return this.slots().filter(
      slot => slot.status === 'RESERVED'
    ).length;
  }

  get occupiedCount(): number {
    return this.slots().filter(
      slot => slot.status === 'OCCUPIED'
    ).length;
  }

  // ==========================
  // MODAL
  // ==========================

  openAddForm(): void {
    this.editingSlot = null;

    const usedIndexes = new Set(
      this.slots()
        .map(s => s.hw_index)
        .filter((v): v is number => typeof v === 'number')
    );
    const nextAvailableIndex =
      this.hardwareIndexOptions.find(idx => !usedIndexes.has(idx)) ?? 1;

    this.formData = {
      code: '',
      hw_index: nextAvailableIndex,
      sensor_id: ''
    };

    this.formMessage.set('');
    this.showForm.set(true);
  }

  openEditForm(slot: ParkingSlot): void {
    this.editingSlot = slot;
    this.selectedStatus = slot.status;

    this.formMessage.set('');
    this.showForm.set(true);
  }

  closeForm(): void {
    if (this.saving()) return;

    this.showForm.set(false);
    this.editingSlot = null;
    this.formMessage.set('');
  }

  // ==========================
  // SAVE
  // ==========================

  saveSlot(): void {
    if (this.saving()) return;

    this.formMessage.set('');
    this.successMessage.set('');

    if (this.editingSlot) {
      this.updateSlotStatus();
    } else {
      this.createSlot();
    }
  }

  // ==========================
  // CREATE SLOT
  // ==========================

  private createSlot(): void {
    const code = this.formData.code.trim();

    if (!code) {
      this.formMessage.set('Vui lòng nhập mã chỗ.');
      return;
    }

    const hwIndex = Number(this.formData.hw_index);
    if (!Number.isInteger(hwIndex) || hwIndex < 1 || hwIndex > this.maxHardwareSlots) {
      this.formMessage.set(
        `Chỉ số phần cứng phải nằm trong khoảng 1..${this.maxHardwareSlots}.`
      );
      return;
    }

    const payload: SlotCreateRequest = {
      code: code,
      hw_index: hwIndex,
      sensor_id: this.formData.sensor_id?.trim() || null
    };

    this.saving.set(true);

    this.slotService.createSlot(payload).subscribe({
      next: () => {
        this.saving.set(false);
        this.closeForm();

        this.successMessage.set('Thêm chỗ thành công.');

        this.loadSlots();
      },

      error: (err) => {
        this.saving.set(false);

        this.formMessage.set(
          this.getErrorMessage(err, 'Không thể tạo chỗ.')
        );
      }
    });
  }

  // ==========================
  // OVERRIDE STATUS
  // ==========================

  private updateSlotStatus(): void {
    if (!this.editingSlot) return;

    if (this.selectedStatus === this.editingSlot.status) {
      this.closeForm();
      return;
    }

    this.saving.set(true);

    this.slotService.overrideSlotStatus(
      this.editingSlot.id,
      this.selectedStatus
    ).subscribe({

      next: () => {
        this.saving.set(false);
        this.closeForm();

        this.successMessage.set(
          'Cập nhật trạng thái thành công.'
        );

        this.loadSlots();
      },

      error: (err) => {
        this.saving.set(false);

        this.formMessage.set(
          this.getErrorMessage(err, 'Không thể cập nhật trạng thái.')
        );
      }
    });
  }

  // ==========================
  // DISPLAY HELPERS
  // ==========================

  getStatusLabel(status: SlotStatus): string {
    switch (status) {
      case 'AVAILABLE':
        return 'Còn trống';

      case 'RESERVED':
        return 'Đã đặt';

      case 'OCCUPIED':
        return 'Đang có xe';

      default:
        return status;
    }
  }

  formatDate(value?: string | null): string {
    if (!value) return 'Chưa cập nhật';
    return formatVnDate(value);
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
      return 'Không kết nối được máy chủ.';
    }

    if (httpErr?.status === 401) {
      return 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.';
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
