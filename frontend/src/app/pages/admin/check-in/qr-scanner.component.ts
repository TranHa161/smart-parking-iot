import { Component, DestroyRef, inject, output, signal } from '@angular/core';

type QrDetector = {
  detect(source: HTMLVideoElement | ImageBitmap): Promise<{ rawValue: string }[]>;
};

@Component({
  selector: 'app-qr-scanner',
  template: `
    <div class="scanner-actions">
      <button type="button" [disabled]="cameraActive()" (click)="startCamera(preview)">
        M? camera
      </button>
      <button type="button" [disabled]="!cameraActive()" (click)="stopCamera()">
        T?t camera
      </button>
      <label>
        ??c m? QR t? ?nh
        <input type="file" accept="image/*" (change)="scanImage($event)" />
      </label>
    </div>
    <video #preview autoplay playsinline muted [hidden]="!cameraActive()"></video>
    @if (message()) {
      <p role="status">{{ message() }}</p>
    }
  `,
  styles: `
    .scanner-actions {
      display: flex;
      gap: .5rem;
      flex-wrap: wrap;
    }
    label, input { display: block; }
    video { max-width: 100%; margin-top: .5rem; border-radius: .5rem; }
  `,
})
export class QrScannerComponent {
  readonly scanned = output<string>();
  readonly cameraActive = signal(false);
  readonly message = signal('');
  private readonly destroyRef = inject(DestroyRef);
  private stream?: MediaStream;
  private timer?: ReturnType<typeof setTimeout>;
  private scanId = 0;

  constructor() {
    this.destroyRef.onDestroy(() => this.stopCamera());
  }

  async startCamera(video: HTMLVideoElement): Promise<void> {
    if (this.cameraActive()) return;
    this.message.set('');

    try {
      const detector = this.createDetector();
      if (!navigator.mediaDevices?.getUserMedia) {
        this.message.set('Camera c?n tr?nh duy?t h? tr? v? k?t n?i HTTPS.');
        return;
      }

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
              token = await this.readToken(detector, video);
            } catch {
              // Try again on the next frame.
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
      } catch {
        if (id === this.scanId) {
          this.stopCamera();
          this.message.set('Kh?ng th? m? camera. H?y ki?m tra quy?n truy c?p.');
        }
      }
    } catch {
      this.message.set('Tr?nh duy?t ch?a h? tr? qu?t QR. B?n c? th? nh?p m? tr?c ti?p.');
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
    this.message.set('');
    const id = this.scanId;
    let bitmap: ImageBitmap | undefined;
    try {
      const detector = this.createDetector();
      bitmap = await createImageBitmap(file);
      const token = await this.readToken(detector, bitmap);
      if (id !== this.scanId) return;
      if (token) {
        this.accept(token);
      } else {
        this.message.set('Kh?ng t?m th?y m? QR trong ?nh.');
      }
    } catch {
      if (id === this.scanId) {
        this.message.set('Kh?ng th? ??c m? QR t? ?nh. B?n c? th? nh?p m? tr?c ti?p.');
      }
    } finally {
      bitmap?.close();
    }
  }

  private createDetector(): QrDetector {
    const { BarcodeDetector } = window as Window & {
      BarcodeDetector?: new (options: { formats: string[] }) => QrDetector;
    };
    if (!BarcodeDetector) throw new Error('BarcodeDetector is unavailable');
    return new BarcodeDetector({ formats: ['qr_code'] });
  }

  private async readToken(detector: QrDetector, source: HTMLVideoElement | ImageBitmap) {
    const codes = await detector.detect(source);
    return codes.map(code => code.rawValue.trim()).find(Boolean);
  }

  private accept(token: string): void {
    this.stopCamera();
    this.scanned.emit(token);
    this.message.set('?? ??c m? QR. H?y ch?n th? RFID r?i x?c th?c.');
  }
}
