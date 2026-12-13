import { Injectable } from '@angular/core';
import jsQR from 'jsqr';

interface QrDetector {
  detect(image: HTMLImageElement): Promise<{ rawValue: string }[]>;
}

type QrDetectorConstructor = new (options: { formats: string[] }) => QrDetector;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_PIXEL_BYTES = 16 * 1024 * 1024;

@Injectable({ providedIn: 'root' })
export class ClipboardQrService {
  /** Decodes a QR code from a dropped image file; returns null when it is not an image or has no QR. */
  async decodeFile(file: File): Promise<string | null> {
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > MAX_IMAGE_BYTES) return null;
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error('Could not read the dropped image.'));
      reader.readAsDataURL(file);
    });
    return this.decode(dataUrl);
  }

  async decode(dataUrl: string): Promise<string | null> {
    if (!/^data:image\/(png|jpeg|webp|gif);base64,/.test(dataUrl) ||
        dataUrl.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 30) {
      throw new Error('Clipboard image is invalid or too large.');
    }
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Could not load the clipboard image.'));
      image.src = dataUrl;
    });

    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!width || !height || width * height * 4 > MAX_IMAGE_PIXEL_BYTES) {
      throw new Error('Clipboard image dimensions are invalid or too large.');
    }

    const Detector = (globalThis as typeof globalThis & {
      BarcodeDetector?: QrDetectorConstructor;
    }).BarcodeDetector;
    if (Detector) {
      try {
        const codes = await new Detector({ formats: ['qr_code'] }).detect(image);
        const value = codes.find(code => code.rawValue)?.rawValue;
        if (value) return value;
      } catch (error) {
        console.warn('Native QR decoding failed; using the local fallback.', error);
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Could not access the clipboard image pixels.');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, width, height);
    return jsQR(pixels.data, width, height)?.data ?? null;
  }
}
