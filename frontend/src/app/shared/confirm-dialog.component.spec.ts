import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { vi } from 'vitest';

import { ConfirmDialogComponent } from './confirm-dialog.component';
import { ConfirmService } from './confirm.service';

describe('ConfirmDialogComponent', () => {
  async function open() {
    // jsdom chưa hỗ trợ đầy đủ <dialog>
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ConfirmDialogComponent);
    const service = TestBed.inject(ConfirmService);
    await fixture.whenStable();
    const accept = vi.fn();
    service.confirm({ header: 'Hủy vé?', message: 'BK-1', acceptLabel: 'Hủy vé', rejectLabel: 'Đóng', danger: true, accept });
    await fixture.whenStable();
    const dialog: HTMLDialogElement = fixture.nativeElement.querySelector('dialog');
    return { fixture, service, accept, dialog, buttons: dialog.querySelectorAll('button') };
  }

  it('runs the action once and closes when accepted', async () => {
    const { fixture, accept, dialog, buttons } = await open();
    expect(dialog.open).toBe(true);
    expect(dialog.textContent).toContain('BK-1');
    buttons[1].click();
    buttons[1].click();
    await fixture.whenStable();
    expect(accept).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(false);
  });

  it('does nothing when rejected, dismissed with Esc, or when leaving the page', async () => {
    const { fixture, service, accept, dialog, buttons } = await open();
    const request = service.request()!;
    buttons[0].click();
    expect(service.request()).toBeNull();
    service.confirm(request);
    dialog.dispatchEvent(new Event('close'));
    expect(service.request()).toBeNull();
    service.confirm(request);
    await TestBed.inject(Router).navigateByUrl('/');
    await fixture.whenStable();
    expect(service.request()).toBeNull();
    expect(accept).not.toHaveBeenCalled();
  });
});
