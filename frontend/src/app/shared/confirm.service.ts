import { Injectable, signal } from '@angular/core';

export interface ConfirmRequest {
  header: string;
  message: string;
  acceptLabel: string;
  rejectLabel: string;
  /** Tô đỏ nút đồng ý cho thao tác hủy, khóa */
  danger?: boolean;
  accept: () => void;
}

@Injectable({ providedIn: 'root' })
export class ConfirmService {
  readonly request = signal<ConfirmRequest | null>(null);

  confirm(request: ConfirmRequest): void {
    this.request.set(request);
  }

  close(): void {
    this.request.set(null);
  }
}
