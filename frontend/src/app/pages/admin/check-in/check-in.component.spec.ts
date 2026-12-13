import { TestBed } from '@angular/core/testing';
import { EMPTY, of, Subject } from 'rxjs';
import { vi } from 'vitest';
import { AuthService } from '../../../services/auth.service';
import { BookingService } from '../../../services/booking.service';
import { GateService } from '../../../services/gate.service';
import { SlotService } from '../../../services/slot.service';
import { WebsocketService } from '../../../services/websocket.service';
import { RfidScannedData } from '../../../models/websocket.models';
import { CheckInComponent } from './check-in.component';

describe('Check-in RFID', () => {
  function setup() {
    const scans = new Subject<RfidScannedData>();
    const send = vi.fn();
    const sessions = vi.fn().mockReturnValue(of([]));
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { getCurrentUser: () => null } },
        { provide: BookingService, useValue: {} },
        { provide: GateService, useValue: {
          getCards: () => of([]), getGatewayStatus: () => of(null), getSessions: sessions
        } },
        { provide: SlotService, useValue: {
          getSlots: () => of([{ id: 1, code: 'A1', status: 'AVAILABLE' }])
        } },
        { provide: WebsocketService, useValue: {
          send, on: () => scans, messages$: EMPTY, connected$: EMPTY, reconnected$: EMPTY,
          status: () => 'CONNECTED'
        } }
      ]
    });
    const fixture = TestBed.createComponent(CheckInComponent);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, scans, send, sessions };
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
});
