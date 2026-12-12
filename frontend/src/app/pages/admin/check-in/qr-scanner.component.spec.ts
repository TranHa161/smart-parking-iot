import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import jsQR from 'jsqr';
import { QrScannerComponent } from './qr-scanner.component';

vi.mock('jsqr', () => ({
  default: vi.fn(),
}));

describe('QrScannerComponent', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.mocked(jsQR).mockReset();
  });

  it('emits the decoded token using native BarcodeDetector and releases the selected image', async () => {
    const close = vi.fn();
    const detect = vi.fn().mockResolvedValue([{ rawValue: ' token-123 ' }]);
    vi.stubGlobal('BarcodeDetector', class { detect = detect; });
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 100, height: 100, close }));

    const fixture = TestBed.createComponent(QrScannerComponent);
    fixture.detectChanges();
    const scanned = vi.fn();
    fixture.componentInstance.scanned.subscribe(scanned);

    const input: HTMLInputElement = fixture.nativeElement.querySelector('input');
    Object.defineProperty(input, 'files', { value: [new File(['qr'], 'qr.png')] });
    input.dispatchEvent(new Event('change'));
    await fixture.whenStable();

    expect(scanned).toHaveBeenCalledExactlyOnceWith('token-123');
    expect(close).toHaveBeenCalledOnce();
  });

  it('falls back to jsQR when BarcodeDetector is unavailable (Windows/Linux/Firefox)', async () => {
    vi.stubGlobal('BarcodeDetector', undefined);
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 64, height: 64, close }));

    const drawImage = vi.fn();
    const getImageData = vi.fn().mockReturnValue({
      data: new Uint8ClampedArray(64 * 64 * 4),
      width: 64,
      height: 64,
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage,
      getImageData,
    } as unknown as CanvasRenderingContext2D);
    vi.mocked(jsQR).mockReturnValue({ data: '  qr-from-jsqr  ' } as ReturnType<typeof jsQR>);

    const fixture = TestBed.createComponent(QrScannerComponent);
    fixture.detectChanges();
    const scanned = vi.fn();
    fixture.componentInstance.scanned.subscribe(scanned);

    const input: HTMLInputElement = fixture.nativeElement.querySelector('input');
    Object.defineProperty(input, 'files', { value: [new File(['qr'], 'qr.png')] });
    input.dispatchEvent(new Event('change'));
    await fixture.whenStable();

    expect(drawImage).toHaveBeenCalledOnce();
    expect(jsQR).toHaveBeenCalledOnce();
    expect(scanned).toHaveBeenCalledExactlyOnceWith('qr-from-jsqr');
    expect(close).toHaveBeenCalledOnce();
  });

  it('shows specific Vietnamese error when camera permission is denied (NotAllowedError)', async () => {
    vi.stubGlobal('BarcodeDetector', undefined);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValue({ name: 'NotAllowedError' }),
      },
    });

    const fixture = TestBed.createComponent(QrScannerComponent);
    fixture.detectChanges();
    const video: HTMLVideoElement = fixture.nativeElement.querySelector('video');

    await fixture.componentInstance.startCamera(video);
    fixture.detectChanges();

    expect(fixture.componentInstance.cameraActive()).toBe(false);
    expect(fixture.componentInstance.isError()).toBe(true);
    expect(fixture.componentInstance.message()).toContain('từ chối quyền camera');
  });
});
