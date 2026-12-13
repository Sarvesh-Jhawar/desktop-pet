import { ClipboardQrService } from './clipboard-qr.service';

const QR_MATRIX = [
  '00000000000000000000000000000',
  '00000000000000000000000000000',
  '00111111101001101000111111100',
  '00100000100110000010100000100',
  '00101110100010111010101110100',
  '00101110100000110010101110100',
  '00101110100101011010101110100',
  '00100000100010101010100000100',
  '00111111101010101010111111100',
  '00000000001011010110000000000',
  '00110110100111010010100000100',
  '00100010011100111111011111000',
  '00100101100011010111011100100',
  '00011010000111110001110111100',
  '00111001111101110110110000100',
  '00101000000000011110001001000',
  '00110101100001110110101111100',
  '00101110010001000001110110100',
  '00111010110010001011111011000',
  '00000000001011111010001011000',
  '00111111100001000010101000100',
  '00100000100110101110001001000',
  '00101110101100111111111000100',
  '00101110101010001011100001100',
  '00101110100100101101001111100',
  '00100000101110001100011011100',
  '00111111101010011010100100100',
  '00000000000000000000000000000',
  '00000000000000000000000000000'
];

describe('ClipboardQrService', () => {
  const size = QR_MATRIX.length * 4;

  beforeEach(() => {
    vi.stubGlobal('Image', class {
      naturalWidth = size;
      naturalHeight = size;
      onload?: () => void;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses the native detector when available', async () => {
    const detect = vi.fn().mockResolvedValue([{ rawValue: 'https://example.com' }]);
    vi.stubGlobal('BarcodeDetector', class {
      detect = detect;
    });
    await expect(new ClipboardQrService().decode('data:image/png;base64,cG5n'))
      .resolves.toBe('https://example.com');
    expect(detect).toHaveBeenCalledOnce();
  });

  it('decodes an actual QR pixel matrix using the local fallback', async () => {
    vi.stubGlobal('BarcodeDetector', undefined);
    const data = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const color = QR_MATRIX[Math.floor(y / 4)][Math.floor(x / 4)] === '1' ? 0 : 255;
        const offset = (y * size + x) * 4;
        data.set([color, color, color, 255], offset);
      }
    }
    const context = Object.create(null) as CanvasRenderingContext2D;
    context.drawImage = vi.fn();
    context.getImageData = () => ({ data, width: size, height: size, colorSpace: 'srgb' });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);

    await expect(new ClipboardQrService().decode('data:image/png;base64,cG5n'))
      .resolves.toBe('https://example.com');
  });

  it('decodes dropped image files and ignores other files', async () => {
    vi.stubGlobal('BarcodeDetector', class {
      detect = vi.fn().mockResolvedValue([{ rawValue: 'https://example.com' }]);
    });
    const service = new ClipboardQrService();
    await expect(service.decodeFile(new File(['x'], 'qr.jpg', { type: 'image/jpeg' })))
      .resolves.toBe('https://example.com');
    await expect(service.decodeFile(new File(['x'], 'a.txt', { type: 'text/plain' }))).resolves.toBeNull();
  });

  it('rejects invalid and oversized inputs before loading an image', async () => {
    const service = new ClipboardQrService();
    await expect(service.decode('https://example.com/image.png')).rejects.toThrow('invalid or too large');
    await expect(service.decode(`data:image/png;base64,${'a'.repeat(7_000_000)}`))
      .rejects.toThrow('invalid or too large');
  });

  it('falls back when the native detector fails and ignores non-QR images', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('BarcodeDetector', class {
      async detect(): Promise<never> { throw new Error('Unsupported'); }
    });
    const data = new Uint8ClampedArray(size * size * 4).fill(255);
    const context = Object.create(null) as CanvasRenderingContext2D;
    context.drawImage = vi.fn();
    context.getImageData = () => ({ data, width: size, height: size, colorSpace: 'srgb' });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);

    await expect(new ClipboardQrService().decode('data:image/png;base64,cG5n')).resolves.toBeNull();
  });
});
