import { Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';

import { ParkingSession } from '../../../models/gate.models';
import { ParkingSlot } from '../../../models/parking.models';
import { formatVnClock, parseApiDate } from '../../../shared/date.util';

export interface SlotTile {
  id: number;
  code: string;
  tone: 'free' | 'held' | 'arriving' | 'busy';
  icon: string;
  label: string;
  detail: string;
  remaining: string;
}

export function toSlotTile(slot: ParkingSlot, sessions: ParkingSession[], now: number): SlotTile {
  const base = { id: slot.id, code: slot.code, remaining: '' };
  const heldUntil = formatVnClock(slot.reserved_until);

  if (slot.status === 'AVAILABLE') {
    return { ...base, tone: 'free', icon: 'pi-check', label: 'Trống', detail: '' };
  }

  const session = sessions.find(s => s.slot_id === slot.id && !s.time_out &&
    (s.status === 'PARKING' || s.status === 'AUTHORIZED'));

  if (slot.status === 'OCCUPIED') {
    const entered = formatVnClock(session?.time_in);
    const detail = heldUntil ? 'Ô này có khách đặt, kiểm tra xe' : entered ? `Vào lúc ${entered}` : '';
    return { ...base, tone: 'busy', icon: 'pi-car', label: 'Có xe', detail };
  }

  if (heldUntil) {
    const minutes = Math.ceil((parseApiDate(slot.reserved_until)!.getTime() - now) / 60000);
    return {
      ...base, tone: 'held', icon: 'pi-clock', label: 'Đã đặt', detail: `Giữ đến ${heldUntil}`,
      remaining: minutes > 0 ? `Còn ${minutes} phút` : 'Hết giờ giữ'
    };
  }

  // Đã có lượt gửi nhưng cảm biến chưa thấy xe
  return { ...base, tone: 'arriving', icon: 'pi-arrow-right', label: session ? 'Xe đang vào' : 'Đang giữ', detail: '' };
}

@Component({
  selector: 'app-slot-map',
  standalone: true,
  template: `
    <header>
      <h2>Sơ đồ bãi</h2>
      @if (slots().length) {
        <strong [class.full]="!freeCount()">
          {{ freeCount() ? 'Còn ' + freeCount() + '/' + slots().length + ' chỗ' : 'Hết chỗ' }}
        </strong>
      }
    </header>

    <div class="bays">
      @for (tile of tiles(); track tile.id) {
        <button
          type="button"
          class="bay"
          [attr.data-tone]="tile.tone"
          [class.selected]="tile.id === selectedId()"
          [attr.aria-pressed]="tile.tone === 'free' ? tile.id === selectedId() : null"
          [disabled]="tile.tone !== 'free' || locked()"
          (click)="selectedIdChange.emit(tile.id === selectedId() ? null : tile.id)"
        >
          <span class="code">{{ tile.code }}</span>
          <i class="pi" [class]="tile.icon" aria-hidden="true"></i>
          <span class="label">{{ tile.id === selectedId() ? 'Đã chọn' : tile.label }}</span>
          @if (tile.detail) { <span class="detail">{{ tile.detail }}</span> }
          @if (tile.remaining) { <span class="remaining">{{ tile.remaining }}</span> }
        </button>
      } @empty {
        <p>Chưa có dữ liệu chỗ đỗ</p>
      }
    </div>

    @if (slots().length) {
      <p aria-live="polite">{{ hint() }}</p>
    }
  `,
  styles: [`
    :host {
      display: block; padding: 18px 20px; background: #fff;
      border: 1px solid var(--line); border-radius: 14px;
    }
    header { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin-bottom: 14px; }
    h2 { margin: 0; font-size: 16px; }
    header strong { color: var(--status-available); }
    header strong.full { color: var(--status-occupied); }
    p { margin: 14px 0 0; color: var(--muted); }

    .bays { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
    .bay {
      position: relative; min-height: 168px; padding: 40px 10px 14px;
      display: flex; flex-direction: column; align-items: center; gap: 4px;
      border: 2px solid var(--tone); border-radius: 14px;
      background: var(--tone-bg); color: var(--tone); font: inherit; text-align: center;
    }
    .bay[data-tone="free"] { --tone: var(--status-available); --tone-bg: #f0fdf4; border-style: dashed; }
    .bay[data-tone="held"] { --tone: #92400e; --tone-bg: var(--status-reserved-bg); border-color: #f59e0b; }
    .bay[data-tone="arriving"] { --tone: var(--status-info); --tone-bg: var(--status-info-bg); }
    .bay[data-tone="busy"] { --tone: var(--status-occupied); --tone-bg: var(--status-occupied-bg); }

    .bay:enabled { cursor: pointer; }
    .bay:enabled:hover { background: var(--status-available-bg); }
    .bay:focus-visible { outline: 3px solid var(--brand); outline-offset: 2px; }
    .bay.selected { border-style: solid; background: var(--brand); border-color: var(--brand); color: #fff; }
    .bay.selected:hover { background: var(--brand-dark); }

    .code { position: absolute; top: 10px; left: 14px; font-size: 20px; font-weight: 800; }
    .pi { font-size: 34px; margin-bottom: 6px; }
    .label { font-size: 17px; font-weight: 700; }
    .detail { font-size: 14px; }
    .remaining { padding: 2px 10px; border-radius: 20px; background: #fff; font-size: 13px; font-weight: 700; }

    @media (max-width: 600px) {
      .bays { grid-template-columns: 1fr; gap: 8px; }
      .bay { min-height: 60px; padding: 10px 14px; flex-flow: row wrap; gap: 4px 10px; }
      .code { position: static; min-width: 34px; text-align: left; }
      .pi { font-size: 20px; margin: 0; }
      .detail { margin-left: auto; }
    }
  `]
})
export class SlotMapComponent {
  readonly slots = input.required<ParkingSlot[]>();
  readonly sessions = input<ParkingSession[]>([]);
  readonly selectedId = input<number | null>(null);
  readonly locked = input(false);
  readonly selectedIdChange = output<number | null>();

  private readonly now = signal(Date.now());

  readonly tiles = computed(() => this.slots().map(slot => toSlotTile(slot, this.sessions(), this.now())));
  readonly freeCount = computed(() => this.slots().filter(slot => slot.status === 'AVAILABLE').length);
  readonly hint = computed(() => {
    if (this.locked()) return 'Khách đã đặt chỗ, dùng ô trong vé đặt.';
    const selected = this.slots().find(slot => slot.id === this.selectedId());
    if (selected) return `Khách vãng lai tiếp theo vào ${selected.code}. Chạm lại để bỏ chọn.`;
    return this.freeCount()
      ? 'Khách vãng lai được tự xếp ô trống. Chạm một ô trống nếu muốn chỉ định.'
      : 'Không còn ô trống cho khách vãng lai.';
  });

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 10000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
