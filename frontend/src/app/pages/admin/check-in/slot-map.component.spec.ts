import { TestBed } from '@angular/core/testing';
import { ParkingSession } from '../../../models/gate.models';
import { ParkingSlot } from '../../../models/parking.models';
import { SlotMapComponent, toSlotTile } from './slot-map.component';

const slot = (id: number, status: ParkingSlot['status'], reserved_until: string | null = null): ParkingSlot =>
  ({ id, code: 'A' + id, status, distance_cm: 0, reserved_until });
const session = (slot_id: number) =>
  ({ id: 1, slot_id, status: 'PARKING', time_in: '2026-12-15T07:02:00Z', time_out: null }) as unknown as ParkingSession;
const now = Date.parse('2026-12-15T07:18:00Z');

describe('Slot map', () => {
  it('tells booked, arriving and occupied slots apart', () => {
    expect(toSlotTile(slot(1, 'RESERVED', '2026-12-15T07:30:00Z'), [], now))
      .toMatchObject({ tone: 'held', label: 'Đã đặt', detail: 'Giữ đến 14:30', remaining: 'Còn 12 phút' });
    expect(toSlotTile(slot(1, 'RESERVED', '2026-12-15T07:10:00Z'), [], now).remaining).toBe('Hết giờ giữ');
    expect(toSlotTile(slot(1, 'RESERVED'), [session(1)], now).label).toBe('Xe đang vào');
    expect(toSlotTile(slot(1, 'OCCUPIED'), [session(1)], now).detail).toBe('Vào lúc 14:02');
    expect(toSlotTile(slot(1, 'OCCUPIED', '2026-12-15T07:30:00Z'), [], now).detail).toContain('có khách đặt');
  });

  it('lets staff pick and release only a free slot', () => {
    const fixture = TestBed.createComponent(SlotMapComponent);
    fixture.componentRef.setInput('slots', [slot(1, 'AVAILABLE'), slot(2, 'OCCUPIED')]);
    const picked: (number | null)[] = [];
    fixture.componentInstance.selectedIdChange.subscribe(id => picked.push(id));
    fixture.detectChanges();
    const [free, busy] = fixture.nativeElement.querySelectorAll('button') as HTMLButtonElement[];
    expect(busy.disabled).toBe(true);
    free.click();
    fixture.componentRef.setInput('selectedId', 1);
    fixture.detectChanges();
    free.click();
    expect(picked).toEqual([1, null]);
    fixture.componentRef.setInput('locked', true);
    fixture.detectChanges();
    expect(free.disabled).toBe(true);
  });
});
