import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { EMPTY, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { BookingService } from '../../../services/booking.service';
import { GateService } from '../../../services/gate.service';
import { SlotService } from '../../../services/slot.service';
import { WebsocketService } from '../../../services/websocket.service';
import { RfidScannedData } from '../../../models/websocket.models';
import { CheckInComponent } from './check-in.component';
import { QrScannerComponent } from './qr-scanner.component';

describe('Check-in RFID', () => {
  function setup() {
    const scans = new Subject<RfidScannedData>();
    const send = vi.fn();
    const sessions = vi.fn().mockReturnValue(of([]));
    const override = vi.fn();
    const messages = new Subject<{ event: string; data: unknown }>();
    const checkQr = vi.fn().mockReturnValue(of({ booking_id: 5, slot_id: 1, slot_code: 'A1', expires_at: '2026-12-15T07:30:00Z' }));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: GateService, useValue: {
          getGatewayStatus: () => of(null), getSessions: sessions,
          overrideBarrier: override
        } },
        { provide: BookingService, useValue: { checkQr } },
        { provide: SlotService, useValue: {
          getSlots: () => of([{ id: 1, code: 'A1', status: 'AVAILABLE' }])
        } },
        { provide: WebsocketService, useValue: {
          send, on: () => scans, messages$: messages, connected$: EMPTY, reconnected$: EMPTY,
          status: () => 'CONNECTED'
        } }
      ]
    });
    const fixture = TestBed.createComponent(CheckInComponent);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, scans, send, sessions, override, messages, checkQr };
  }

  it('refreshes the same session on IN and OUT, including the exit time before payment', () => {
    vi.useFakeTimers();
    try {
      const { fixture, component, scans, sessions } = setup();
      const event = { card_uid: 'A473C441', session_id: 7, slot_id: 1,
        action: 'GATE_FLOW', command_sent: true } as const;
      const row = { id: 7, card_uid: event.card_uid, slot_id: 1, time_in: '2026-12-13T07:30:00Z' };
      sessions.mockReturnValue(of([{ ...row, status: 'PARKING' }]));
      scans.next({ ...event, gate: 'IN', issued: true });
      vi.advanceTimersByTime(1600);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Đang gửi xe');
      sessions.mockReturnValue(of([{ ...row, status: 'PAYMENT_PENDING', time_out: '2026-12-13T07:35:00Z' }]));
      scans.next({ ...event, gate: 'OUT' });
      vi.advanceTimersByTime(1600);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Đã ra · Chờ thu phí');
      expect(fixture.nativeElement.textContent).toContain('14:35');
      expect(fixture.nativeElement.querySelector('.hero').textContent).toContain('Xe ra · A1');
      expect(fixture.nativeElement.querySelector('.hero a').textContent).toContain('Thu phí');
      vi.advanceTimersByTime(20000);
      expect(component.paymentSessionId()).toBe(7);
      expect(component.sessions().length).toBe(1);
      expect(component.recentRfidLogs().map(log => log.action)).toEqual(['OUT', 'IN']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends the selected target to staff, preserves it on denial and clears it after issuance', () => {
    const { fixture, component, send, scans } = setup();
    expect(send).toHaveBeenCalledWith({ type: 'ISSUE_MODE', enabled: true, qr_token: '', slot_id: null });
    component.selectedSlotId = 1;
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ slot_id: 1 }));
    component.qrToken = ' KeyAbC ';
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ qr_token: 'KeyAbC', slot_id: null }));
    scans.next({ card_uid: 'A473C441', action: 'DENIED', reason: 'QR hết hạn' });
    expect(component.message()).toContain('QR hết hạn');
    expect(component.qrToken.trim()).toBe('KeyAbC');
    scans.next({ card_uid: 'A473C441', action: 'GATE_FLOW', issued: true, gate: 'IN',
      session_id: 7, slot_id: 1, command_sent: false });
    expect(component.isError()).toBe(true);
    expect(send).toHaveBeenLastCalledWith({ type: 'ISSUE_MODE', enabled: true, qr_token: '', slot_id: null });
    fixture.destroy();
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));
  });

  it('has no QR or UID text entry and lets staff discard a scanned QR', () => {
    const { fixture, component, send } = setup();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('#qr-token')).toBeNull();
    expect(el.textContent).not.toContain('Đăng ký thẻ RFID mới');
    expect(el.textContent).not.toContain('Cấp thẻ');
    expect(el.querySelector('.qr-clear')).toBeNull();
    fixture.debugElement.query(By.directive(QrScannerComponent)).componentInstance.scanned.emit('KeyAbC');
    fixture.detectChanges();
    expect(component.qrToken).toBe('KeyAbC');
    el.querySelector<HTMLButtonElement>('.qr-clear')!.click();
    fixture.detectChanges();
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ qr_token: '' }));
    expect(el.querySelector('.qr-clear')).toBeNull();
  });

  it('tells staff at once whether a scanned QR can be used', () => {
    const { fixture, component, send, messages, checkQr } = setup();
    const text = () => { fixture.detectChanges(); return fixture.nativeElement.querySelector('.scan-panel').textContent as string; };
    component.onQrScanned('good');
    expect(text()).toContain('Hợp lệ · Ô A1');
    expect(text()).toContain('14:30');
    messages.next({ event: 'BOOKING_EXPIRED', data: { booking_id: 9 } });
    expect(component.qrToken).toBe('good');
    messages.next({ event: 'BOOKING_EXPIRED', data: { booking_id: 5 } });
    expect(component.qrToken).toBe('');
    expect(text()).toContain('Mã QR đã hết hạn');

    checkQr.mockReturnValueOnce(throwError(() => ({ status: 410, error: { detail: 'Mã QR đã hết hạn' } })));
    component.onQrScanned('old');
    expect(text()).toContain('Mã QR đã hết hạn');
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ qr_token: '' }));

    // Mất mạng: giữ mã để máy chủ kiểm tra lúc quẹt thẻ
    checkQr.mockReturnValueOnce(throwError(() => ({ status: 0 })));
    component.onQrScanned('offline');
    expect(text()).toContain('Chưa kiểm tra được');
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ qr_token: 'offline' }));
  });

  it('shows one result, then returns to the waiting state after a successful entry', () => {
    vi.useFakeTimers();
    try {
      const { fixture, scans } = setup();
      const hero = () => fixture.nativeElement.querySelector('.hero') as HTMLElement;
      expect(hero().textContent).toContain('Mời quẹt thẻ');
      scans.next({ card_uid: 'A473C441', action: 'GATE_FLOW', gate: 'IN', session_id: 7, slot_id: 1, command_sent: true });
      fixture.detectChanges();
      expect(hero().dataset['tone']).toBe('ok');
      expect(hero().textContent).toContain('Xe vào · A1');
      vi.advanceTimersByTime(11000);
      fixture.detectChanges();
      expect(hero().textContent).toContain('Mời quẹt thẻ');
    } finally {
      vi.useRealTimers();
    }
  });

  it('closes the emergency dialog only after the gate command was sent', () => {
    const { component, override } = setup();
    const dialog = { showModal: vi.fn(), close: vi.fn() } as unknown as HTMLDialogElement;
    component.openOverride(dialog);
    component.overrideBarrier(dialog);
    expect(override).not.toHaveBeenCalled();
    component.overrideGate = 'OUT';
    component.overrideReason = 'Xe ưu tiên';
    override.mockReturnValueOnce(of({ gate: 'OUT', command_sent: false }));
    component.overrideBarrier(dialog);
    expect(override).toHaveBeenCalledWith({ gate: 'OUT', action: 'OPEN', reason: 'Xe ưu tiên' });
    expect(dialog.close).not.toHaveBeenCalled();
    expect(component.overrideError()).toContain('Chưa gửi được lệnh');
    override.mockReturnValueOnce(of({ gate: 'OUT', command_sent: true }));
    component.overrideBarrier(dialog);
    expect(dialog.close).toHaveBeenCalledOnce();
  });
});
