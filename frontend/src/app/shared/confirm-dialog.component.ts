import { Component, ElementRef, afterRenderEffect, inject, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { filter } from 'rxjs';

import { ConfirmService } from './confirm.service';

/** Hộp xác nhận dùng chung, đặt một lần ở App. */
@Component({
  selector: 'app-confirm-dialog',
  standalone: true,
  template: `
    <dialog #dialog aria-labelledby="confirm-title" aria-describedby="confirm-message" (close)="confirmService.close()">
      @if (confirmService.request(); as request) {
        <h2 id="confirm-title">{{ request.header }}</h2>
        <p id="confirm-message">{{ request.message }}</p>
        <div class="buttons">
          <button type="button" class="app-button outlined" (click)="confirmService.close()">{{ request.rejectLabel }}</button>
          <button type="button" class="app-button" [class.danger]="request.danger" (click)="accept()">{{ request.acceptLabel }}</button>
        </div>
      }
    </dialog>
  `,
  styles: [`
    dialog {
      width: min(440px, calc(100% - 32px)); padding: 24px; border: 0; border-radius: 16px;
      color: var(--ink); box-shadow: 0 20px 60px rgba(15, 23, 42, .25);
    }
    dialog::backdrop { background: rgba(15, 23, 42, .45); }
    p { margin: 0; line-height: 1.6; overflow-wrap: anywhere; }
    .buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10px; margin-top: 22px; }
  `]
})
export class ConfirmDialogComponent {
  protected readonly confirmService = inject(ConfirmService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterRenderEffect(() => {
      const open = this.confirmService.request() !== null;
      const dialog = this.dialog().nativeElement;
      if (open && !dialog.open) dialog.showModal();
      if (!open && dialog.open) dialog.close();
    });

    // Rời trang thì bỏ câu hỏi đang mở
    inject(Router).events
      .pipe(filter(event => event instanceof NavigationStart), takeUntilDestroyed())
      .subscribe(() => this.confirmService.close());
  }

  protected accept(): void {
    const request = this.confirmService.request();
    this.confirmService.close();
    request?.accept();
  }
}
