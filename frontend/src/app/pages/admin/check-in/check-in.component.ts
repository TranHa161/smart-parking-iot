
import {
  Component,
  OnInit,
  DestroyRef,
  inject,
  signal,
  computed
} from '@angular/core';

import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { ConfirmationService } from 'primeng/api';
import { QrScannerComponent } from './qr-scanner.component';

import {
  finalize,
  forkJoin,
  catchError,
  of,
  Subject,
  auditTime,
  filter,
  interval,
  timeout
} from 'rxjs';

import {
  takeUntilDestroyed
} from '@angular/core/rxjs-interop';

import { AuthService } from '../../../services/auth.service';
import { BookingService } from '../../../services/booking.service';
import { GateService } from '../../../services/gate.service';
import { SlotService } from '../../../services/slot.service';
import { WebsocketService } from '../../../services/websocket.service';

import {
  ParkingSlot,
  SessionStatus
} from '../../../models/parking.models';

import {
  GatewayStatus,
  GateDirection,
  RfidCard,
  ParkingSession
} from '../../../models/gate.models';

import { RfidScannedData } from '../../../models/websocket.models';
import { formatVnDate } from '../../../shared/date.util';

interface RfidActivityLog {
  time: string;
  cardUid: string;
  action: string;
  text: string;
}

@Component({
  selector: 'app-admin-check-in',
  standalone: true,
  imports: [FormsModule, ConfirmDialogModule, QrScannerComponent],
  providers: [ConfirmationService],

  template: `
    <div class="checkin-page">

      <header class="page-header">
        <h1>Check-in – Trạm bảo vệ</h1>

        <div class="guard-info">
          Nhân viên: {{ staffName }}
        </div>

        <button
          class="lookup-button refresh-button"
          [disabled]="loading() || saving()"
          (click)="loadData()"
        >
          <i class="pi pi-refresh"></i>
          Làm mới
        </button>
      </header>


      <div class="realtime-information">

        <div class="realtime-status">

          <span
            class="realtime-dot"
            [class.online]="
              websocketService.status() === 'CONNECTED'
            "
            [class.offline]="
              websocketService.status() === 'DISCONNECTED' ||
              websocketService.status() === 'UNAUTHORIZED'
            "
          ></span>

          <strong>{{ realtimeLabel }}</strong>

        </div>

        @if (lastUpdated()) {

          <span>
            Đồng bộ HTTP:
            {{ formatDate(lastUpdated()) }}
          </span>

        }

        @if (lastRealtimeUpdate()) {

          <span>
            Sự kiện gần nhất:
            {{ formatDate(lastRealtimeUpdate()) }}
          </span>

        }

      </div>

      @if (websocketService.status() !== 'CONNECTED') {

        <div class="realtime-warning realtime-banner" role="alert">
          <div>
            <i class="pi pi-exclamation-triangle"></i>
            <strong>Realtime chưa kết nối.</strong>
            Tính năng tự nhận thẻ RFID khi quẹt tại cổng IN đang tạm ngưng.
            Hãy kết nối lại hoặc chọn thẻ thủ công bên dưới.
          </div>
          <button
            type="button"
            class="reconnect-button"
            (click)="websocketService.reconnect()"
          >
            Kết nối lại
          </button>
        </div>

      }

      @if (issueBanner()) {
        <div class="issue-success-banner" role="status" aria-live="polite">
          <div>
            <i class="pi pi-check-circle"></i>
            <strong>{{ issueBanner() }}</strong>
          </div>
          <button
            type="button"
            class="dismiss-banner-btn"
            aria-label="Đóng thông báo cấp thẻ"
            (click)="issueBanner.set('')"
          >
            <i class="pi pi-times"></i>
          </button>
        </div>
      }


      <!-- Trạng thái IoT -->
      <div class="gateway-grid">

        <section class="panel">
          <h2>MQTT Broker</h2>

          <p class="connection-status"
            [class.online]="gateway()?.mqtt_connected"
          >
            {{
              !gateway()
                ? 'Chưa xác định'
                : gateway()?.mqtt_connected
                  ? 'Đã kết nối'
                  : 'Mất kết nối'
            }}
          </p>
        </section>

        <section class="panel">
          <h2>ESP32 Gateway</h2>

          <p class="connection-status"
            [class.online]="gateway()?.gateway_online"
          >
            {{
              !gateway()
                ? 'Chưa xác định'
                : gateway()?.gateway_online
                  ? 'Online'
                  : 'Offline'
            }}
          </p>
        </section>

      </div>

      @if (loading()) {
        <p>Đang tải dữ liệu...</p>
      }


      @if (loadError()) {

        <div class="realtime-error">

          <strong>Đồng bộ dữ liệu chưa hoàn tất</strong>

          <p>{{ loadError() }}</p>

          <span>
            Một số dữ liệu có thể là kết quả
            từ lần đồng bộ trước.
          </span>

        </div>

      }

      @if (!cardsReady() && !loading()) {

        <div class="realtime-warning">

          Chưa xác nhận được danh sách RFID.
          Hãy làm mới dữ liệu trước khi cấp thẻ.

        </div>

      }

      @if (!slotsReady() && !loading()) {

        <div class="realtime-warning">

          Chưa xác nhận được danh sách slot.
          Tạm thời không thể cấp thẻ vãng lai.

        </div>

      }


      @if (message()) {
        <p
          class="message feedback-message"
          [class.error]="isError()"
          [attr.role]="isError() ? 'alert' : 'status'"
          aria-live="polite"
        >
          {{ message() }}
        </p>
      }

      <!-- Trạng thái tự nhận thẻ từ đầu đọc RFID -->
      <div
        class="rfid-live-bar"
        [class.has-card]="!!lastScannedUid()"
        role="status"
        aria-live="polite"
      >
        <div class="rfid-live-left">
          <i class="pi pi-id-card"></i>
          @if (lastScannedUid(); as uid) {
            <span>
              Thẻ RFID vừa quẹt:
              <strong class="rfid-uid-chip">{{ uid }}</strong>
              — Đã tự động điền sẵn (không cần chọn tay).
            </span>
          } @else {
            <span>
              <strong>Chế độ tự nhận thẻ RFID đang bật:</strong>
              Quét QR xong rồi quẹt thẻ (hoặc bật "Chờ quẹt thẻ vãng lai") để tự cấp ngay,
              hoặc quẹt thẻ trước để tự điền sẵn UID.
            </span>
          }
        </div>
        @if (lastScannedUid()) {
          <button
            type="button"
            class="clear-uid-btn"
            aria-label="Xóa thẻ vừa quẹt"
            (click)="clearScannedCard()"
          >
            Đổi thẻ khác
          </button>
        }
      </div>

      <div class="checkin-layout">

        <!-- Khách đặt chỗ trước -->
        <section class="panel scanner-panel">

          <h2>Khách hàng đã đặt chỗ</h2>

          <app-qr-scanner (scanned)="qrToken = $event" />

          <div class="manual-section">

            <label for="qr-token">
              QR Token
            </label>

            <input
              id="qr-token"
              class="control-input"
              type="text"
              [(ngModel)]="qrToken"
              [disabled]="saving()"
              placeholder="Nhập hoặc quét mã QR, sau đó quẹt thẻ RFID..."
              autocomplete="off"
            />

          </div>

          <div class="manual-section">

            <label for="booking-card">
              Thẻ RFID (tự điền khi quẹt hoặc chọn thủ công)
            </label>

            <select
              id="booking-card"
              class="control-input"
              [class.auto-filled]="!!selectedBookingCard && selectedBookingCard === lastScannedUid()"
              [(ngModel)]="selectedBookingCard"
              [disabled]="saving()"
            >
              <option value="">Tự nhận khi quẹt thẻ / Chọn thủ công</option>

              @for (card of availableCards(); track card.id) {
                <option [value]="card.card_uid">
                  {{ card.card_uid }}
                </option>
              }

            </select>

          </div>

          <div class="booking-actions">

            <button
              class="confirm-button"
              [disabled]="
                !canIssueCard() ||
                !qrToken.trim() ||
                !selectedBookingCard
              "
              (click)="verifyBooking()"
            >
              <i
                class="pi"
                [class.pi-spin]="saving()"
                [class.pi-spinner]="saving()"
                [class.pi-check]="!saving()"
              ></i>

              {{
                saving()
                  ? 'Đang xử lý...'
                  : 'Xác thực QR & cấp thẻ'
              }}
            </button>


          </div>

          <p class="helper-text">
            Sau khi cấp thẻ, khách cần quẹt RFID
            tại cổng IN để vào bãi.
          </p>

        </section>

        <!-- Khách vãng lai -->
        <section class="panel booking-panel">

          <h2>Khách vãng lai</h2>

          <div
            class="walkin-mode-box"
            [class.active]="walkInWaitMode()"
          >
            <div class="walkin-mode-header">
              <i class="pi pi-wifi"></i>
              <strong>
                {{
                  walkInWaitMode()
                    ? 'Đang chờ quẹt thẻ vãng lai tại đầu đọc IN'
                    : 'Cấp thẻ nhanh bằng đầu đọc RFID'
                }}
              </strong>
            </div>

            <p class="walkin-mode-desc">
              {{
                walkInWaitMode()
                  ? 'Hãy quẹt 1 thẻ trắng/rảnh lên đầu đọc cổng IN. Hệ thống sẽ tự động đăng ký (nếu thẻ mới) và cấp ngay cho khách vãng lai.'
                  : 'Bật chế độ chờ quẹt thẻ để tự động cấp thẻ ngay khi bảo vệ quẹt thẻ lên đầu đọc cổng IN.'
              }}
            </p>

            <button
              type="button"
              class="walkin-toggle-btn"
              [class.active]="walkInWaitMode()"
              [disabled]="saving() || !slotsReady() || availableSlots().length === 0"
              (click)="toggleWalkInWaitMode()"
            >
              <i
                class="pi"
                [class.pi-stop-circle]="walkInWaitMode()"
                [class.pi-bolt]="!walkInWaitMode()"
              ></i>
              {{
                walkInWaitMode()
                  ? 'Hủy chờ quẹt thẻ vãng lai'
                  : 'Chờ quẹt thẻ vãng lai'
              }}
            </button>
          </div>

          <div class="manual-section">

            <label for="walkin-slot">
              Vị trí đỗ xe
            </label>

            <select
              id="walkin-slot"
              class="control-input"
              [(ngModel)]="selectedSlotId"
              [disabled]="saving()"
            >
              <option [ngValue]="null">
                Tự động chọn slot
              </option>

              @for (slot of availableSlots(); track slot.id) {
                <option [ngValue]="slot.id">
                  {{ slot.code }}
                </option>
              }

            </select>

          </div>

          <div class="manual-section">

            <label for="walkin-card">
              Thẻ RFID (tự điền khi quẹt hoặc chọn thủ công)
            </label>

            <select
              id="walkin-card"
              class="control-input"
              [class.auto-filled]="!!selectedWalkInCard && selectedWalkInCard === lastScannedUid()"
              [(ngModel)]="selectedWalkInCard"
              [disabled]="saving()"
            >
              <option value="">Tự nhận khi quẹt thẻ / Chọn thủ công</option>

              @for (card of availableCards(); track card.id) {
                <option [value]="card.card_uid">
                  {{ card.card_uid }}
                </option>
              }

            </select>

          </div>

          <div class="booking-actions">

            <button
              class="confirm-button"
              [disabled]="
                !canCreateWalkIn() ||
                !selectedWalkInCard
              "
              (click)="createWalkIn()"
            >
              <i class="pi pi-credit-card"></i>

              {{
                saving()
                  ? 'Đang xử lý...'
                  : 'Cấp thẻ vãng lai thủ công'
              }}
            </button>

          </div>

          <p class="helper-text">
            Backend sẽ kiểm tra và giữ slot trước khi khách quẹt thẻ lần kế tiếp tại cổng IN để mở barrier.
          </p>

        </section>

      </div>

      <!-- Mở cổng IN / OUT thủ công (Override Barrier) -->
      <section class="panel history-section override-panel">

        <div class="override-header">
          <div>
            <h2>Mở cổng IN / OUT thủ công (Khẩn cấp)</h2>
            <p class="helper-text" style="margin-top: 4px;">
              Dùng khi có xe ưu tiên, mất điện đầu đọc hoặc sự cố barrier. Mọi thao tác đều được ghi nhật ký đối soát.
            </p>
          </div>
        </div>

        <div class="override-form">

          <div class="override-field">
            <label for="override-gate">Chọn cổng</label>
            <select
              id="override-gate"
              class="control-input"
              [(ngModel)]="overrideGate"
              [disabled]="overriding()"
            >
              <option value="IN">Cổng VÀO (IN)</option>
              <option value="OUT">Cổng RA (OUT)</option>
            </select>
          </div>

          <div class="override-field override-reason">
            <label for="override-reason">Lý do mở cổng *</label>
            <input
              id="override-reason"
              type="text"
              class="control-input"
              [(ngModel)]="overrideReason"
              [disabled]="overriding()"
              maxlength="255"
              placeholder="VD: Xe ưu tiên / Hỏng đầu đọc RFID / Hỗ trợ khách ra..."
            />
          </div>

          <button
            type="button"
            class="override-button"
            [disabled]="overriding() || overrideReason.trim().length < 3"
            (click)="confirmOverrideBarrier()"
          >
            <i class="pi pi-unlock"></i>
            {{
              overriding()
                ? 'Đang gửi lệnh...'
                : 'Mở cổng ' + overrideGate
            }}
          </button>

        </div>

        @if (overrideFeedback()) {
          <p
            class="message"
            [class.error]="overrideFeedbackError()"
            role="status"
          >
            {{ overrideFeedback() }}
          </p>
        }

      </section>

      @if (recentRfidLogs().length > 0) {
        <section class="panel history-section">
          <h2>Nhật ký quẹt thẻ gần đây tại cổng</h2>
          <ul class="rfid-log-list">
            @for (log of recentRfidLogs(); track log.time + log.cardUid) {
              <li>
                <span class="rfid-log-time">{{ formatDate(log.time) }}</span>
                <strong class="rfid-log-uid">{{ log.cardUid }}</strong>
                <span class="rfid-log-action">[{{ log.action }}]</span>
                <span>{{ log.text }}</span>
              </li>
            }
          </ul>
        </section>
      }

      <!-- Đăng ký thẻ -->
      <section class="panel history-section">

        <h2>Đăng ký thẻ RFID mới</h2>

        <div class="manual-input">

          <input
            type="text"
            [(ngModel)]="newCardUid"
            [disabled]="saving()"
            maxlength="50"
            placeholder="Nhập UID của thẻ RFID..."
          />

          <button
            class="lookup-button"
            [disabled]="
              saving() ||
              loading() ||
              !newCardUid.trim()
            "
            (click)="registerCard()"
          >
            Đăng ký thẻ
          </button>

        </div>

        <p class="helper-text">
          Số thẻ sẵn sàng: {{ availableCards().length }}
          / {{ cards().length }}
        </p>

      </section>

      <!-- Phiên gửi xe thực tế -->
      <section class="history-section">

        <h2>Phiên gửi xe gần đây</h2>

        <div class="table-wrapper">

          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>RFID</th>
                <th>Đặt chỗ</th>
                <th>Slot</th>
                <th>Trạng thái</th>
                <th>Thời gian vào</th>
              </tr>
            </thead>

            <tbody>

              @for (session of sessions(); track session.id) {

                <tr>
                  <td>#{{ session.id }}</td>

                  <td>{{ session.card_uid }}</td>

                  <td>
                    {{
                      session.booking_id
                        ? '#' + session.booking_id
                        : 'Vãng lai'
                    }}
                  </td>

                  <td>
                    {{ getSlotCode(session.slot_id) }}
                  </td>

                  <td>
                    <span
                      class="session-status"
                      [attr.data-status]="session.status"
                    >
                      {{ getStatusLabel(session.status) }}
                    </span>
                  </td>

                  <td>
                    {{ formatDate(session.time_in) }}
                  </td>
                </tr>

              } @empty {

                <tr>
                  <td colspan="6" class="empty-message">
                    Chưa có dữ liệu phiên gửi xe.
                  </td>
                </tr>

              }

            </tbody>
          </table>

        </div>

      </section>

      <p-confirmdialog />

    </div>
  `,
  styles: [`
    :host {
      display: block;
      min-height: 100vh;
    }

    .checkin-page {
      padding: 28px 24px 40px;
      color: #263445;
    }

    .page-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      margin-bottom: 22px;
    }

    h1 {
      margin: 0;
      font-size: 23px;
      font-weight: 700;
    }

    h2 {
      margin: 0;
      font-size: 14px;
      font-weight: 700;
    }

    .guard-info {
      color: #7b8490;
      font-size: 12px;
    }

    .checkin-layout {
      display: grid;
      grid-template-columns: minmax(260px, .85fr) minmax(380px, 1.4fr);
      gap: 18px;
      align-items: stretch;
    }

    .panel {
      background: #fff;
      border: 1px solid #e0e3e7;
      border-radius: 9px;
      padding: 18px;
    }

    .scanner-panel {
      display: flex;
      flex-direction: column;
    }

    .camera-placeholder {
      min-height: 225px;
      margin-top: 16px;
      border: 2px dashed #b9c1ca;
      border-radius: 8px;
      background: #f3f5f7;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      color: #7b8490;
      font-size: 13px;
    }

    .camera-placeholder i {
      font-size: 38px;
      color: #8b98a5;
    }

    .manual-section {
      margin-top: 17px;
    }

    .manual-section label {
      display: block;
      margin-bottom: 9px;
      font-size: 12px;
      color: #7b8490;
    }

    .manual-input {
      display: flex;
      gap: 8px;
    }

    .manual-input input {
      flex: 1;
      min-width: 0;
      height: 44px;
      padding: 0 12px;
      border: 1px solid #cbd1d8;
      border-radius: 7px;
      outline: none;
    }

    .manual-input input:focus {
      border-color: #647b91;
    }

    button {
      font: inherit;
      cursor: pointer;
    }

    .lookup-button {
      padding: 0 17px;
      border: none;
      border-radius: 7px;
      background: #354555;
      color: white;
      font-size: 12px;
      font-weight: 600;
    }

    .message {
      margin: 10px 0 0;
      color: #24734f;
      font-size: 12px;
    }

    .message.error {
      color: #b42318;
    }

    .booking-panel {
      display: flex;
      flex-direction: column;
    }

    .booking-heading {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
    }

    .status {
      padding: 7px 11px;
      border-radius: 20px;
      font-size: 11px;
      white-space: nowrap;
    }

    .status.valid {
      color: #24734f;
      background: #e4f5eb;
    }

    .status.waiting {
      color: #707984;
      background: #eef0f2;
    }

    .booking-details {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 22px 14px;
      margin-top: 23px;
    }

    .detail-item {
      display: flex;
      flex-direction: column;
      gap: 6px;
      min-width: 0;
    }

    .detail-item label {
      color: #84909b;
      font-size: 11px;
    }

    .detail-item strong {
      color: #344150;
      font-size: 12px;
      font-weight: 600;
      overflow-wrap: anywhere;
    }

    .no-booking {
      flex: 1;
      min-height: 190px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      color: #9aa2aa;
      font-size: 12px;
    }

    .no-booking i {
      font-size: 26px;
    }

    .booking-actions {
      display: flex;
      gap: 10px;
      margin-top: auto;
      padding-top: 24px;
    }

    .confirm-button,
    .reject-button {
      min-height: 44px;
      border-radius: 7px;
      font-size: 12px;
      font-weight: 600;
    }

    .confirm-button {
      flex: 1;
      border: none;
      background: #28734f;
      color: white;
    }

    .confirm-button i {
      margin-right: 6px;
    }

    .reject-button {
      min-width: 105px;
      border: 1px solid #b65b5b;
      background: white;
      color: #a54848;
    }

    button:disabled {
      opacity: .45;
      cursor: not-allowed;
    }

    .history-section {
      margin-top: 25px;
    }

    .history-section h2 {
      margin-bottom: 17px;
    }

    .table-wrapper {
      width: 100%;
      overflow-x: auto;
    }

    table {
      width: 100%;
      min-width: 650px;
      border-collapse: collapse;
      font-size: 12px;
      background: white;
    }

    th {
      padding: 13px 10px;
      border-bottom: 1px solid #dce1e5;
      text-align: left;
      color: #596572;
      font-weight: 600;
      white-space: nowrap;
    }

    td {
      padding: 14px 10px;
      border-bottom: 1px solid #edf0f2;
      white-space: nowrap;
    }

    .result {
      font-size: 11px;
    }

    .result.success {
      color: #28734f;
    }

    .result.failed {
      color: #b34b4b;
    }

    .empty-message {
      padding: 25px;
      text-align: center;
      color: #89929b;
    }

    @media (max-width: 900px) {
      .checkin-layout {
        grid-template-columns: 1fr;
      }

      .booking-details {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }

    @media (max-width: 600px) {
      .checkin-page {
        padding: 20px 14px;
      }

      .page-header {
        align-items: flex-start;
        flex-direction: column;
      }

      h1 {
        font-size: 20px;
      }

      .booking-details {
        grid-template-columns: 1fr 1fr;
      }

      .booking-actions {
        flex-direction: column;
      }

      .reject-button {
        min-height: 42px;
      }
    }

    .gateway-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 18px;
      margin-bottom: 20px;
    }

    .connection-status {
      color: #64748b;
      font-size: 13px;
      font-weight: 600;
    }

    .connection-status.online {
      color: #15803d;
    }

    .control-input {
      width: 100%;
      box-sizing: border-box;
      min-height: 44px;
      padding: 10px 12px;
      border: 1px solid #cbd1d8;
      border-radius: 7px;
      background: white;
      color: #344150;
      font: inherit;
    }

    .control-input:focus {
      outline: none;
      border-color: #647b91;
    }

    .refresh-button {
      min-height: 36px;
    }

    .helper-text {
      font-size: 12px;
      color: #64748b;
      line-height: 1.6;
      margin-top: 14px;
    }

    .feedback-message {
      padding: 14px;
      margin-bottom: 18px;
      border-radius: 8px;
      background: #e4f5eb;
    }

    .feedback-message.error {
      background: #fef2f2;
    }

    .history-section .manual-input {
      margin-top: 16px;
    }

    .session-status {
      display: inline-block;
      padding: 6px 10px;
      border-radius: 20px;
      font-size: 11px;
      background: #f1f5f9;
      color: #475569;
    }

    .session-status[data-status="AUTHORIZED"],
    .session-status[data-status="PAYMENT_PENDING"] {
      background: #fef3c7;
      color: #92400e;
    }

    .session-status[data-status="PARKING"] {
      background: #dbeafe;
      color: #1d4ed8;
    }

    .session-status[data-status="PAID"],
    .session-status[data-status="EXITED"] {
      background: #dcfce7;
      color: #15803d;
    }

    .session-status[data-status="CANCELLED"] {
      background: #fee2e2;
      color: #b91c1c;
    }

    @media (max-width: 600px) {
      .gateway-grid {
        grid-template-columns: 1fr;
      }
    }

    .realtime-information {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px 20px;
      padding: 12px 15px;
      margin-bottom: 18px;
      border: 1px solid #e2e8f0;
      border-radius: 7px;
      background: #f8fafc;
      color: #64748b;
      font-size: 12px;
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
      flex-shrink: 0;
      background: #94a3b8;
    }

    .realtime-dot.online {
      background: #25945c;
    }

    .realtime-dot.offline {
      background: #dc2626;
    }

    .realtime-warning {
      padding: 12px;
      margin-bottom: 18px;
      border: 1px solid #fde68a;
      border-radius: 7px;
      background: #fffbeb;
      color: #92400e;
      font-size: 12px;
      line-height: 1.6;
    }

    .realtime-error {
      padding: 14px;
      margin-bottom: 18px;
      border: 1px solid #fecaca;
      border-radius: 7px;
      background: #fef2f2;
      color: #b91c1c;
      font-size: 12px;
      line-height: 1.6;
      white-space: pre-line;
    }

    .realtime-error p {
      margin: 8px 0;
    }

    .realtime-error strong {
      display: block;
      margin-bottom: 6px;
    }

    .realtime-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }

    .reconnect-button {
      padding: 8px 14px;
      border: 1px solid #d97706;
      border-radius: 6px;
      background: white;
      color: #92400e;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
    }

    .issue-success-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 16px;
      margin-bottom: 18px;
      border: 1px solid #86efac;
      border-radius: 8px;
      background: #f0fdf4;
      color: #166534;
      font-size: 13px;
      line-height: 1.5;
    }

    .issue-success-banner i {
      margin-right: 8px;
    }

    .dismiss-banner-btn {
      border: none;
      background: transparent;
      color: #166534;
      padding: 4px 6px;
      border-radius: 4px;
    }

    .walkin-mode-box {
      margin-top: 16px;
      padding: 16px;
      border: 2px dashed #b9c1ca;
      border-radius: 8px;
      background: #f8fafc;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .walkin-mode-box.active {
      border-style: solid;
      border-color: #28734f;
      background: #ecfdf3;
    }

    .walkin-mode-header {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      color: #263445;
    }

    .walkin-mode-box.active .walkin-mode-header {
      color: #166534;
    }

    .walkin-mode-desc {
      margin: 0;
      font-size: 12px;
      color: #596572;
      line-height: 1.5;
    }

    .walkin-toggle-btn {
      align-self: flex-start;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-height: 40px;
      padding: 0 16px;
      border: none;
      border-radius: 7px;
      background: #354555;
      color: white;
      font-size: 12px;
      font-weight: 600;
    }

    .walkin-toggle-btn.active {
      background: #b42318;
    }

    .override-panel {
      border-color: #fed7aa;
      background: #fffdf9;
    }

    .override-form {
      display: grid;
      grid-template-columns: 180px 1fr auto;
      gap: 12px;
      align-items: end;
      margin-top: 14px;
    }

    .override-field label {
      display: block;
      margin-bottom: 6px;
      font-size: 12px;
      color: #596572;
    }

    .override-button {
      height: 44px;
      padding: 0 18px;
      border: none;
      border-radius: 7px;
      background: #c2410c;
      color: white;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .rfid-log-list {
      list-style: none;
      margin: 12px 0 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
      font-size: 12px;
    }

    .rfid-log-list li {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      padding: 8px 10px;
      border-radius: 6px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
    }

    .rfid-log-time {
      color: #64748b;
    }

    .rfid-log-uid {
      color: #263445;
    }

    .rfid-log-action {
      color: #2563eb;
      font-weight: 600;
    }

    .rfid-live-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      padding: 12px 16px;
      margin-bottom: 18px;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      background: #f8fafc;
      color: #334155;
      font-size: 13px;
      line-height: 1.5;
    }

    .rfid-live-bar.has-card {
      border-color: #34d399;
      background: #ecfdf5;
      color: #065f46;
    }

    .rfid-live-left {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .rfid-live-left i {
      font-size: 18px;
      flex-shrink: 0;
    }

    .rfid-uid-chip {
      display: inline-block;
      padding: 2px 8px;
      margin: 0 4px;
      border-radius: 5px;
      background: #065f46;
      color: #ffffff;
      font-family: monospace;
      font-size: 13px;
      letter-spacing: 0.5px;
    }

    .clear-uid-btn {
      padding: 6px 12px;
      border: 1px solid #6ee7b7;
      border-radius: 6px;
      background: #ffffff;
      color: #065f46;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
    }

    .control-input.auto-filled {
      border-color: #10b981;
      background: #f0fdf4;
      font-weight: 600;
      color: #065f46;
    }

    @media (max-width: 760px) {
      .override-form {
        grid-template-columns: 1fr;
      }
    }

  `]
})


export class CheckInComponent implements OnInit {

  // ==========================
  // LIFECYCLE
  // ==========================

  private readonly destroyRef = inject(DestroyRef);

  private readonly refreshSubject = new Subject<void>();

  private refreshPending = false;

  // ==========================
  // STATE
  // ==========================

  readonly cards = signal<RfidCard[]>([]);

  readonly slots = signal<ParkingSlot[]>([]);

  readonly sessions = signal<ParkingSession[]>([]);

  readonly gateway =
    signal<GatewayStatus | null>(null);

  readonly loading = signal(false);

  readonly saving = signal(false);

  readonly cardsReady = signal(false);

  readonly slotsReady = signal(false);

  readonly message = signal('');

  readonly loadError = signal('');

  readonly isError = signal(false);

  readonly lastUpdated =
    signal<string | null>(null);

  readonly lastRealtimeUpdate =
    signal<string | null>(null);

  readonly walkInWaitMode = signal(false);

  readonly lastScannedUid = signal('');

  readonly issueBanner = signal('');

  readonly recentRfidLogs = signal<RfidActivityLog[]>([]);

  readonly overriding = signal(false);

  readonly overrideFeedback = signal('');

  readonly overrideFeedbackError = signal(false);

  // ==========================
  // FORM DATA
  // ==========================

  qrToken = '';

  selectedBookingCard = '';

  selectedWalkInCard = '';

  selectedSlotId: number | null = null;

  newCardUid = '';

  staffName = '';

  overrideGate: GateDirection = 'IN';

  overrideReason = '';

  // ==========================
  // COMPUTED STATE
  // ==========================

  readonly availableCards = computed(() =>
    this.cards().filter(
      card => card.status === 'ACTIVE'
    )
  );

  readonly availableSlots = computed(() =>
    this.slots().filter(
      slot => slot.status === 'AVAILABLE'
    )
  );

  readonly canIssueCard = computed(() =>

    !this.loading() &&
    !this.saving() &&
    this.cardsReady()

  );

  readonly canCreateWalkIn = computed(() =>

    this.canIssueCard() &&
    this.slotsReady() &&
    this.availableSlots().length > 0

  );

  // ==========================
  // DEPENDENCY INJECTION
  // ==========================

  constructor(
    private auth: AuthService,
    private bookingService: BookingService,
    private gateService: GateService,
    private slotService: SlotService,
    private confirmationService: ConfirmationService,
    public websocketService: WebsocketService
  ) {}

  // ==========================
  // INITIALIZATION
  // ==========================

  ngOnInit(): void {

    this.staffName =
      this.auth.getCurrentUser()?.name
      || 'Nhân viên';

    this.setupRefreshPipeline();

    this.setupRealtimeListeners();

    this.setupFallbackRefresh();

    this.sendIssueMode(true);

    this.destroyRef.onDestroy(() => {
      this.sendIssueMode(false);
    });

    this.loadData();

  }

  private sendIssueMode(enabled: boolean): void {
    this.websocketService.send({
      type: 'ISSUE_MODE',
      enabled
    });
  }

  clearScannedCard(): void {
    const uid = this.lastScannedUid();
    this.lastScannedUid.set('');
    if (this.selectedBookingCard === uid) {
      this.selectedBookingCard = '';
    }
    if (this.selectedWalkInCard === uid) {
      this.selectedWalkInCard = '';
    }
  }

  toggleWalkInWaitMode(): void {
    const nextState = !this.walkInWaitMode();
    this.walkInWaitMode.set(nextState);
    if (nextState) {
      this.showMessage(
        'Đã bật chế độ chờ quẹt thẻ vãng lai. Quẹt thẻ tại đầu đọc cổng IN để tự cấp.'
      );
    } else {
      this.message.set('');
    }
  }

  // ==========================
  // REALTIME STATUS
  // ==========================

  get realtimeLabel(): string {

    switch (this.websocketService.status()) {

      case 'CONNECTED':
        return 'Realtime đang hoạt động';

      case 'CONNECTING':
        return 'Đang kết nối Realtime';

      case 'RECONNECTING':
        return 'Đang kết nối lại';

      case 'UNAUTHORIZED':
        return 'Phiên kết nối không hợp lệ';

      default:
        return 'Realtime mất kết nối';

    }
  }

  // ==========================
  // REFRESH PIPELINE
  // ==========================

  private setupRefreshPipeline(): void {

    this.refreshSubject
      .pipe(

        auditTime(1500),

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        this.loadData();

      });

  }

  private requestRefresh(): void {

    if (this.destroyRef.destroyed) return;

    if (this.loading() || this.saving()) {

      this.refreshPending = true;

      return;

    }

    this.refreshSubject.next();

  }

  private flushPendingRefresh(): void {

    if (
      this.refreshPending &&
      !this.loading() &&
      !this.saving() &&
      !this.destroyRef.destroyed
    ) {

      this.refreshPending = false;

      this.requestRefresh();

    }

  }

  // ==========================
  // WEBSOCKET LISTENERS
  // ==========================

  private setupRealtimeListeners(): void {

    const refreshEvents = new Set<string>([

      'SLOT_UPDATED',

      'GATEWAY_STATUS',

      'BOOKING_VERIFIED',

      'BOOKING_EXPIRED',

      'BOOKING_CANCELLED',

      'ENTRY_EXPIRED',

      'GATE_EVENT',

      'GATE_DENIED',

      'PAYMENT_REQUIRED',

      'PAYMENT_CONFIRMED',

      'VEHICLE_EXITED',

      'BARRIER_OVERRIDE'

    ]);

    this.websocketService.messages$
      .pipe(

        filter(message =>
          refreshEvents.has(message.event)
        ),

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        this.lastRealtimeUpdate.set(
          new Date().toISOString()
        );

        this.requestRefresh();

      });

    this.websocketService.on('RFID_SCANNED')
      .pipe(
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(event => {
        this.lastRealtimeUpdate.set(new Date().toISOString());
        this.handleRfidScanned(event);
      });

    // Bật lại ISSUE_MODE mỗi khi WS mở kết nối (lần đầu & reconnect)
    this.websocketService.connected$
      .pipe(
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {
        this.sendIssueMode(true);
      });

    // Đồng bộ lại sau khi mất kết nối
    this.websocketService.reconnected$
      .pipe(

        takeUntilDestroyed(this.destroyRef)

      )
      .subscribe(() => {

        this.requestRefresh();

      });

  }

  private setupFallbackRefresh(): void {
    interval(30000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        const wsStatus = this.websocketService.status();
        if (
          wsStatus !== 'CONNECTED' &&
          wsStatus !== 'UNAUTHORIZED' &&
          !this.loading() &&
          !this.saving()
        ) {
          this.requestRefresh();
        }
      });
  }

  private appendRfidLog(
    cardUid: string,
    action: string,
    text: string
  ): void {
    const entry: RfidActivityLog = {
      time: new Date().toISOString(),
      cardUid,
      action,
      text
    };
    this.recentRfidLogs.update(logs => [entry, ...logs].slice(0, 8));
  }

  private handleRfidScanned(event: RfidScannedData): void {
    const cardUid = (event.card_uid ?? '').trim().toUpperCase();
    if (!cardUid) {
      return;
    }

    const action = event.action ?? 'ISSUE_CANDIDATE';

    if (action === 'BLOCKED') {
      this.appendRfidLog(cardUid, action, 'Thẻ đã bị khóa');
      this.showMessage(`Thẻ ${cardUid} đã bị khóa.`, true);
      return;
    }

    if (action === 'DENIED') {
      this.appendRfidLog(cardUid, action, 'Thẻ bị từ chối tại cổng');
      this.showMessage(`Thẻ ${cardUid} bị từ chối.`, true);
      return;
    }

    if (action === 'EXIT_REOPEN') {
      this.appendRfidLog(
        cardUid,
        action,
        'Mở lại cổng ra trong cửa sổ sau thanh toán'
      );
      this.requestRefresh();
      return;
    }

    if (action === 'GATE_FLOW') {
      this.appendRfidLog(cardUid, action, 'Quẹt thẻ vào/ra theo luồng cổng');
      this.requestRefresh();
      return;
    }

    // action === 'ISSUE_CANDIDATE' (hoặc BE cũ không gửi action)
    if (event.newly_registered) {
      this.ensureCardInLocalList(cardUid);
    }

    if (this.saving()) {
      this.showMessage(
        `Đã nhận thẻ ${cardUid} trong lúc đang xử lý giao dịch khác. Vui lòng thử lại sau.`,
        true
      );
      return;
    }

    const pendingQr = this.qrToken.trim();
    if (pendingQr) {
      this.appendRfidLog(cardUid, action, 'Tự động gán thẻ cho mã QR đặt trước');
      this.verifyBooking(cardUid, true);
      return;
    }

    if (this.walkInWaitMode()) {
      this.appendRfidLog(cardUid, action, 'Tự động cấp thẻ cho khách vãng lai');
      this.createWalkIn(cardUid, true);
      return;
    }

    this.ensureCardInLocalList(cardUid);
    this.lastScannedUid.set(cardUid);
    this.selectedBookingCard = cardUid;
    this.selectedWalkInCard = cardUid;
    this.appendRfidLog(cardUid, action, 'Đã tự điền vào biểu mẫu cấp thẻ');
    this.showMessage(
      `Đã nhận thẻ ${cardUid}${event.newly_registered ? ' (vừa tự đăng ký vào kho)' : ''}, hãy quét QR hoặc bấm cấp thẻ.`
    );
    if (event.newly_registered) {
      this.requestRefresh();
    }
  }

  private ensureCardInLocalList(cardUid: string): void {
    const exists = this.cards().some(c => c.card_uid === cardUid);
    if (!exists) {
      this.cards.update(cards => [
        {
          id: -Date.now(),
          card_uid: cardUid,
          status: 'ACTIVE',
          is_temporary: true
        },
        ...cards
      ]);
      this.cardsReady.set(true);
    }
  }

  // ==========================
  // LOAD DATA
  // ==========================

  loadData(): void {

    if (this.destroyRef.destroyed) return;

    if (this.loading() || this.saving()) {

      this.refreshPending = true;

      return;

    }

    this.refreshPending = false;

    this.loading.set(true);

    this.loadError.set('');

    // Giữ dữ liệu cũ trong lúc đồng bộ.
    // Không cho cấp thẻ dựa trên dữ liệu lỗi.

    this.cardsReady.set(false);

    this.slotsReady.set(false);

    forkJoin({

      gateway: this.gateService
        .getGatewayStatus()
        .pipe(

          timeout(15000),

          catchError(err => {

            this.appendLoadError(
              this.getErrorMessage(
                err,
                'Không tải được trạng thái Gateway.'
              )
            );

            return of(null);

          })

        ),

      cards: this.gateService
        .getCards()
        .pipe(

          timeout(15000),

          catchError(err => {

            this.appendLoadError(
              this.getErrorMessage(
                err,
                'Không tải được danh sách RFID.'
              )
            );

            return of(null);

          })

        ),

      slots: this.slotService
        .getSlots()
        .pipe(

          timeout(15000),

          catchError(err => {

            this.appendLoadError(
              this.getErrorMessage(
                err,
                'Không tải được danh sách slot.'
              )
            );

            return of(null);

          })

        ),

      sessions: this.gateService
        .getSessions(20)
        .pipe(

          timeout(15000),

          catchError(err => {

            this.appendLoadError(
              this.getErrorMessage(
                err,
                'Không tải được phiên gửi xe.'
              )
            );

            return of(null);

          })

        )

    })
    .pipe(

      takeUntilDestroyed(this.destroyRef),

      finalize(() => {

        this.loading.set(false);

        this.flushPendingRefresh();

      })

    )
    .subscribe({

      next: result => {

        // Gateway lỗi thì hiển thị chưa xác định

        this.gateway.set(result.gateway);

        // Cập nhật RFID

        if (result.cards !== null) {

          this.cards.set(result.cards);

          this.cardsReady.set(true);

        }

        // Cập nhật slot

        if (result.slots !== null) {

          this.slots.set(result.slots);

          this.slotsReady.set(true);

        }

        // Cập nhật phiên gửi xe

        if (result.sessions !== null) {

          this.sessions.set(result.sessions);

        }

        this.validateSelections();

        if (!this.loadError()) {

          this.lastUpdated.set(
            new Date().toISOString()
          );

        }

      },

      error: err => {

        this.appendLoadError(
          this.getErrorMessage(
            err,
            'Không thể đồng bộ dữ liệu.'
          )
        );

      }

    });

  }

  // ==========================
  // VALIDATE SELECTED DATA
  // ==========================

  private validateSelections(): void {

    const availableCards = this.availableCards();

    const availableSlots = this.availableSlots();

    if (
      this.cardsReady() &&
      this.selectedBookingCard &&
      !availableCards.some(
        card =>
          card.card_uid === this.selectedBookingCard
      )
    ) {

      this.selectedBookingCard = '';

    }

    if (
      this.cardsReady() &&
      this.selectedWalkInCard &&
      !availableCards.some(
        card =>
          card.card_uid === this.selectedWalkInCard
      )
    ) {

      this.selectedWalkInCard = '';

    }

    if (
      this.slotsReady() &&
      this.selectedSlotId !== null &&
      !availableSlots.some(
        slot => slot.id === this.selectedSlotId
      )
    ) {

      this.selectedSlotId = null;

      this.showMessage(
        'Slot đã chọn không còn khả dụng. ' +
        'Vui lòng kiểm tra lại vị trí đỗ xe.',
        true
      );

    }

  }

  // ==========================
  // VERIFY BOOKING
  // ==========================

  verifyBooking(overrideCardUid?: string, autoFromRfid = false): void {

    if (!autoFromRfid && !this.canIssueCard()) return;
    if (autoFromRfid && this.saving()) return;

    // QR Token phân biệt chữ hoa và chữ thường

    const token = this.qrToken.trim();

    const cardUid = (overrideCardUid ?? this.selectedBookingCard).trim().toUpperCase();

    if (!token || !cardUid) {

      this.showMessage(
        'Vui lòng nhập QR và chọn thẻ RFID.',
        true
      );

      return;

    }

    if (!autoFromRfid) {
      const cardAvailable =
        this.availableCards().some(
          card => card.card_uid === cardUid
        );

      if (!cardAvailable) {

        this.showMessage(
          'Thẻ RFID không còn khả dụng.',
          true
        );

        this.selectedBookingCard = '';

        this.loadData();

        return;

      }
    }

    this.saving.set(true);

    this.message.set('');

    this.bookingService.verifyBooking({

      qr_code_token: token,

      rfid_card_uid: cardUid

    })
    .pipe(

      takeUntilDestroyed(this.destroyRef),

      finalize(() => {

        this.finishSaving();

      })

    )
    .subscribe({

      next: response => {

        const slotCode = this.getSlotCode(response.slot_id);
        this.issueBanner.set(
          `Đã cấp thẻ ${cardUid} cho ${slotCode} (Phiên #${response.session_id}). Khách quẹt thẻ ở cổng IN để vào (lần quẹt kế tiếp sẽ mở cổng).`
        );

        this.showMessage(
          response.message + ' Phiên gửi xe #' + response.session_id
        );

        this.qrToken = '';

        this.selectedBookingCard = '';

        this.lastScannedUid.set('');

      },

      error: err => {
        if (err instanceof HttpErrorResponse && err.status === 409) {
          this.showMessage(
            `Thẻ ${cardUid} hoặc vé đặt chỗ vừa được xử lý ở phiên khác (${this.getErrorMessage(err, 'Xung đột trạng thái')}).`,
            true
          );
          return;
        }

        this.showMessage(

          this.getErrorMessage(
            err,
            'Không thể xác thực QR.'
          ) +
          ' Hãy kiểm tra trạng thái trước khi thử lại.',

          true

        );

      }

    });

  }

  // ==========================
  // CREATE WALK-IN
  // ==========================

  createWalkIn(overrideCardUid?: string, autoFromRfid = false): void {

    if (!autoFromRfid && !this.canCreateWalkIn()) return;
    if (autoFromRfid && this.saving()) return;

    const cardUid = (overrideCardUid ?? this.selectedWalkInCard).trim().toUpperCase();

    const slotId = this.selectedSlotId;

    if (!cardUid) {

      this.showMessage(
        'Vui lòng chọn thẻ RFID.',
        true
      );

      return;

    }

    if (!autoFromRfid) {
      const cardAvailable =
        this.availableCards().some(
          card => card.card_uid === cardUid
        );

      if (!cardAvailable) {

        this.showMessage(
          'Thẻ RFID không còn khả dụng.',
          true
        );

        this.selectedWalkInCard = '';

        this.loadData();

        return;

      }
    }

    if (
      slotId !== null &&
      !this.availableSlots().some(
        slot => slot.id === slotId
      )
    ) {

      this.showMessage(
        'Slot đã chọn không còn trống.',
        true
      );

      this.selectedSlotId = null;

      this.loadData();

      return;

    }

    this.saving.set(true);

    this.message.set('');

    this.gateService.createWalkIn({

      card_uid: cardUid,

      slot_id: slotId

    })
    .pipe(

      takeUntilDestroyed(this.destroyRef),

      finalize(() => {

        this.finishSaving();

      })

    )
    .subscribe({

      next: response => {

        const slotCode = this.getSlotCode(
          response.slot_id
        );

        const successText =
          `Đã cấp thẻ ${response.card_uid} cho ${slotCode} (Phiên #${response.session_id}). Khách quẹt thẻ ở cổng IN để vào (lần quẹt kế tiếp sẽ mở cổng).`;

        this.issueBanner.set(successText);
        this.showMessage(successText);

        this.selectedWalkInCard = '';

        this.selectedSlotId = null;

        this.walkInWaitMode.set(false);

        this.lastScannedUid.set('');

      },

      error: err => {
        if (err instanceof HttpErrorResponse && err.status === 409) {
          this.showMessage(
            `Thẻ ${cardUid} vừa được xử lý ở phiên khác (${this.getErrorMessage(err, 'Xung đột trạng thái')}).`,
            true
          );
          return;
        }

        this.showMessage(

          this.getErrorMessage(
            err,
            'Không thể cấp thẻ vãng lai.'
          ) +
          ' Hãy kiểm tra trạng thái trước khi thử lại.',

          true

        );

      }

    });

  }

  // ==========================
  // OVERRIDE BARRIER (FA3)
  // ==========================

  confirmOverrideBarrier(): void {
    const reason = this.overrideReason.trim();
    if (reason.length < 3 || this.overriding()) {
      this.overrideFeedback.set('Vui lòng nhập lý do mở cổng tối thiểu 3 ký tự.');
      this.overrideFeedbackError.set(true);
      return;
    }

    const gateLabel = this.overrideGate === 'IN' ? 'CỔNG VÀO (IN)' : 'CỔNG RA (OUT)';

    this.confirmationService.confirm({
      header: 'Xác nhận mở cổng khẩn cấp',
      message: `Bạn có chắc chắn muốn gửi lệnh mở ${gateLabel}? Lý do: "${reason}". Thao tác sẽ được lưu vào nhật ký đối soát.`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Mở cổng ngay',
      rejectLabel: 'Hủy',
      accept: () => {
        this.executeOverrideBarrier(this.overrideGate, reason);
      }
    });
  }

  private executeOverrideBarrier(gate: GateDirection, reason: string): void {
    this.overriding.set(true);
    this.overrideFeedback.set('');
    this.overrideFeedbackError.set(false);

    this.gateService
      .overrideBarrier({
        gate,
        action: 'OPEN',
        reason
      })
      .pipe(
        timeout(15000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.overriding.set(false);
        })
      )
      .subscribe({
        next: response => {
          this.overrideReason = '';
          if (response.command_sent) {
            this.overrideFeedback.set(
              `Đã ghi nhật ký và gửi lệnh mở cổng ${response.gate}. Kiểm tra barrier thực tế.`
            );
            this.overrideFeedbackError.set(false);
          } else {
            this.overrideFeedback.set(
              `Đã ghi nhật ký mở cổng ${response.gate}, nhưng chưa xác nhận lệnh gửi xuống phần cứng (kiểm tra kết nối Gateway).`
            );
            this.overrideFeedbackError.set(true);
          }
          this.requestRefresh();
        },
        error: err => {
          this.overrideFeedback.set(
            this.getErrorMessage(err, 'Không thể gửi lệnh mở cổng.')
          );
          this.overrideFeedbackError.set(true);
        }
      });
  }

  // ==========================
  // REGISTER RFID
  // ==========================

  registerCard(): void {

    if (this.saving() || this.loading()) return;

    const uid = this.newCardUid
      .trim()
      .toUpperCase();

    if (!uid || uid.length > 50) {

      this.showMessage(
        'UID thẻ không hợp lệ.',
        true
      );

      return;

    }

    this.saving.set(true);

    this.message.set('');

    this.gateService.createCard({

      card_uid: uid

    })
    .pipe(

      takeUntilDestroyed(this.destroyRef),

      finalize(() => {

        this.finishSaving();

      })

    )
    .subscribe({

      next: response => {

        this.showMessage(

          'Đã đăng ký thẻ ' +
          response.card_uid

        );

        this.newCardUid = '';

      },

      error: err => {

        this.showMessage(

          this.getErrorMessage(
            err,
            'Không thể đăng ký thẻ.'
          ) +
          ' Hãy kiểm tra danh sách thẻ trước khi thử lại.',

          true

        );

      }

    });

  }

  // ==========================
  // FINISH SAVING
  // ==========================

  private finishSaving(): void {

    this.saving.set(false);

    if (this.destroyRef.destroyed) return;

    // Không sử dụng dữ liệu RFID/slot cũ
    // sau khi vừa thực hiện thao tác nghiệp vụ.

    this.cardsReady.set(false);

    this.slotsReady.set(false);

    this.refreshPending = false;

    this.loadData();

  }

  // ==========================
  // DISPLAY HELPERS
  // ==========================

  getSlotCode(
    slotId?: number | null
  ): string {

    if (slotId == null) return '—';

    return this.slots().find(

      slot => slot.id === slotId

    )?.code || 'Slot #' + slotId;

  }

  getStatusLabel(
    status: SessionStatus
  ): string {

    const labels: Record<SessionStatus, string> = {

      AUTHORIZED: 'Chờ xe vào',

      PARKING: 'Đang gửi xe',

      PAYMENT_PENDING: 'Chờ thanh toán',

      PAID: 'Đã thanh toán',

      EXITED: 'Đã ra bãi',

      CANCELLED: 'Đã hủy'

    };

    return labels[status] || status;

  }

  formatDate(
    value?: string | null
  ): string {
    return formatVnDate(value, true);
  }

  // ==========================
  // MESSAGE HELPERS
  // ==========================

  private showMessage(
    message: string,
    error = false
  ): void {

    this.message.set(message);

    this.isError.set(error);

  }

  private appendLoadError(
    message: string
  ): void {

    this.loadError.update(current =>

      current

        ? current + '\n' + message

        : message

    );

  }

  // ==========================
  // ERROR HANDLING
  // ==========================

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

      return 'Không thể kết nối Backend.';

    }

    if (httpErr?.status === 401) {

      return 'Phiên đăng nhập không hợp lệ.';

    }

    if (httpErr?.status === 403) {

      return 'Không có quyền thực hiện thao tác.';

    }

    if (httpErr?.name === 'TimeoutError') {

      return 'Backend phản hồi quá thời gian chờ.';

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
