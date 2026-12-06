import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { QrScannerComponent } from './qr-scanner.component';

describe('QrScannerComponent', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('emits the decoded token and releases the selected image', async () => {
    const close = vi.fn();
    const detect = vi.fn().mockResolvedValue([{ rawValue: ' token-123 ' }]);
    vi.stubGlobal('BarcodeDetector', class { detect = detect; });
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close }));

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
});
