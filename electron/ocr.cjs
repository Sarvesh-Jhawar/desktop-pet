const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_OCR_IMAGE_BYTES = 25 * 1024 * 1024;
const OCR_TIMEOUT_MS = 20_000;

async function recognizeText(clipboard, scriptPath) {
  if (process.platform !== 'win32') throw new Error('Image text extraction is only available on Windows.');
  const png = await readClipboardPng(clipboard);
  if (!png) throw new Error('No image found on the clipboard. Take a screenshot first (Win + Shift + S).');

  const imagePath = path.join(os.tmpdir(), `milly-ocr-${randomUUID()}.png`);
  try {
    await fs.writeFile(imagePath, png);
    return await new Promise((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-ImagePath', imagePath],
        { windowsHide: true, timeout: OCR_TIMEOUT_MS, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error) reject(new Error(stderr.trim() || error.message));
          else resolve(stdout.replace(/\r\n/g, '\n').trim());
        }
      );
    });
  } finally {
    await fs.unlink(imagePath).catch(() => {});
  }
}

async function readClipboardPng(clipboard) {
  if (!(await clipboard.has('image/png'))) return null;
  for (const item of await clipboard.read()) {
    if (!item.types.includes('image/png')) continue;
    const blob = await item.getType('image/png');
    if (blob.size > MAX_OCR_IMAGE_BYTES) throw new Error('The clipboard image is too large to scan.');
    return Buffer.from(await blob.arrayBuffer());
  }
  return null;
}

module.exports = { recognizeText };
