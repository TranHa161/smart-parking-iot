import { Component, DestroyRef, inject, output, signal } from '@angular/core';
import jsQR from 'jsqr';

type QrDetector = {
  detect(source: HTMLVideoElement | ImageBitmap): Promise<{ rawValue: string }[]>;
};

@Component({
  selector: 'app-qr-scanner',
  template: `
    <div class="scanner-actions">
      <button
        type="button"
        class="scanner-btn scanner-btn-primary"
        (click)="cameraActive() ? stopCamera() : startCamera(preview)">
        <i class="pi" [class.pi-camera]="!cameraActive()" [class.pi-times]="cameraActive()" aria-hidden="true"></i>
        <span>{{ cameraActive() ? 'Tắt camera' : 'Quét QR' }}</span>
      </button>
      <label class="scanner-btn scanner-file-label">
        <i class="pi pi-image" aria-hidden="true"></i>
        <span>Chọn ảnh</span>
        <input
          type="file"
          accept="image/*"
          aria-label="Chọn ảnh chứa mã QR"
          (change)="scanImage($event)" />
      </label>
    </div>
    <video #preview autoplay playsinline muted [hidden]="!cameraActive()"></video>
    @if (message()) {
      <p
        class="scanner-message"
        [class.scanner-message-error]="isError()"
        [attr.role]="isError() ? 'alert' : 'status'">
        {{ message() }}
      </p>
    }
  `,
  styles: `
    .scanner-actions {
      display: flex;
      gap: 0.5rem;
      flex-wrap: wrap;
      align-items: center;
    }
    .scanner-btn {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      min-height: 44px;
      padding: 0 16px;
      border-radius: 12px;
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #0f172a;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    .scanner-btn-primary {
      background: #0f766e;
      border-color: #0f766e;
      color: #ffffff;
    }
    .scanner-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .scanner-file-label {
      position: relative;
    }
    .scanner-file-label input {
      position: absolute;
      inset: 0;
      width: 100%;
      opacity: 0;
      pointer-events: none;
    }
    .scanner-file-label:focus-within {
      outline: 2px solid #0f766e;
      outline-offset: 2px;
    }
    video {
      max-width: 100%;
      margin-top: 0.5rem;
      border-radius: 0.5rem;
      border: 1px solid #cbd5e1;
    }
    @media (max-width: 760px) {
      .scanner-btn { flex: 1 1 100%; justify-content: center; }
      .scanner-btn-primary { min-height: 60px; font-size: 18px; }
      video { display: block; width: 100%; max-height: 60vh; object-fit: cover; }
      video[hidden] { display: none; }
    }
    .scanner-message {
      margin: 0.5rem 0 0;
      font-size: 0.85rem;
      color: #0f766e;
    }
    .scanner-message-error {
      color: #b91c1c;
    }
  `,
})
export class QrScannerComponent {
  readonly scanned = output<string>();
  readonly cameraActive = signal(false);
  readonly message = signal('');
  readonly isError = signal(false);

  private readonly destroyRef = inject(DestroyRef);
  private stream?: MediaStream;
  private timer?: ReturnType<typeof setTimeout>;
  private scanId = 0;
  private canvas?: HTMLCanvasElement;

  constructor() {
    this.destroyRef.onDestroy(() => this.stopCamera());
  }

  async startCamera(video: HTMLVideoElement): Promise<void> {
    if (this.cameraActive()) return;
    this.setInfo('');

    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      this.setError('Camera cần kết nối HTTPS hoặc chạy qua localhost.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      this.setError('Camera cần trình duyệt hỗ trợ và kết nối HTTPS hoặc localhost.');
      return;
    }

    const detector = this.createNativeDetector();
    const id = ++this.scanId;
    this.cameraActive.set(true);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      if (id !== this.scanId) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }

      this.stream = stream;
      video.srcObject = stream;
      await video.play();
      const scan = async () => {
        if (id !== this.scanId) return;
        if (video.readyState >= 2) {
          let token: string | undefined;
          try {
            token = await this.decodeSource(detector, video);
          } catch {
            // Thử lại ở khung hình kế tiếp.
          }
          if (id !== this.scanId) return;
          if (token) {
            this.accept(token);
            return;
          }
        }
        this.timer = setTimeout(scan, 250);
      };
      void scan();
    } catch (err: unknown) {
      if (id === this.scanId) {
        this.stopCamera();
        this.setError(this.describeCameraError(err));
      }
    }
  }

  stopCamera(): void {
    this.scanId++;
    clearTimeout(this.timer);
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = undefined;
    this.cameraActive.set(false);
  }

  async scanImage(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    input.value = '';
    this.stopCamera();
    this.setInfo('');
    const id = this.scanId;
    const detector = this.createNativeDetector();

    let bitmap: ImageBitmap | undefined;
    try {
      let token: string | undefined;
      if (typeof createImageBitmap === 'function') {
        bitmap = await createImageBitmap(file);
        token = await this.decodeSource(detector, bitmap);
      } else {
        const img = await this.loadImageFromFile(file);
        token = this.decodeViaCanvas(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
      }
      if (id !== this.scanId) return;
      if (token) {
        this.accept(token);
      } else {
        this.setError('Không tìm thấy mã QR hợp lệ trong ảnh đã chọn.');
      }
    } catch {
      if (id === this.scanId) {
        this.setError('Không thể đọc mã QR từ ảnh. Hãy thử ảnh khác hoặc dùng camera.');
      }
    } finally {
      bitmap?.close?.();
    }
  }

  private createNativeDetector(): QrDetector | null {
    const { BarcodeDetector } = window as Window & {
      BarcodeDetector?: new (options: { formats: string[] }) => QrDetector;
    };
    if (!BarcodeDetector) return null;
    try {
      return new BarcodeDetector({ formats: ['qr_code'] });
    } catch {
      return null;
    }
  }

  private async decodeSource(
    detector: QrDetector | null,
    source: HTMLVideoElement | ImageBitmap
  ): Promise<string | undefined> {
    if (detector) {
      const codes = await detector.detect(source);
      const found = codes.map(code => code.rawValue.trim()).find(Boolean);
      if (found) return found;
    }
    const width =
      source instanceof HTMLVideoElement ? source.videoWidth : source.width;
    const height =
      source instanceof HTMLVideoElement ? source.videoHeight : source.height;
    return this.decodeViaCanvas(source, width, height);
  }

  private decodeViaCanvas(
    source: CanvasImageSource,
    width: number,
    height: number
  ): string | undefined {
    if (!width || !height) return undefined;
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
    }
    this.canvas.width = width;
    this.canvas.height = height;
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return undefined;
    ctx.drawImage(source, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    const decoded = jsQR(imageData.data, width, height, { inversionAttempts: 'attemptBoth' });
    return decoded?.data?.trim() || undefined;
  }

  private loadImageFromFile(file: File): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = err => {
        URL.revokeObjectURL(url);
        reject(err);
      };
      img.src = url;
    });
  }

  private describeCameraError(err: unknown): string {
    const name = (err as { name?: string } | null)?.name ?? '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Trình duyệt bị từ chối quyền camera. Hãy cấp quyền camera rồi thử lại.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'Không tìm thấy camera trên thiết bị này.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Camera đang được ứng dụng khác sử dụng. Hãy đóng ứng dụng đó rồi thử lại.';
    }
    return 'Không thể mở camera. Hãy kiểm tra quyền truy cập hoặc đọc QR từ ảnh.';
  }

  private accept(token: string): void {
    this.stopCamera();
    this.scanned.emit(token);
    this.setInfo('');
  }

  private setInfo(msg: string): void {
    this.isError.set(false);
    this.message.set(msg);
  }

  private setError(msg: string): void {
    this.isError.set(true);
    this.message.set(msg);
  }
}
