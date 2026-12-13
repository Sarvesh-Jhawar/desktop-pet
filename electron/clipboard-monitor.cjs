const { createHash } = require('node:crypto');

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_PIXEL_BYTES = 16 * 1024 * 1024;
const MAX_TEXT_LENGTH = 50_000;

async function readPng(clipboard) {
  if (!(await clipboard.has('image/png'))) return null;
  for (const item of await clipboard.read()) {
    if (!item.types.includes('image/png')) continue;
    const blob = await item.getType('image/png');
    if (blob.size > MAX_IMAGE_BYTES) return { oversized: true };
    return { png: Buffer.from(await blob.arrayBuffer()) };
  }
  return null;
}

function pngSize(png) {
  if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47) return null;
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

async function readImage(clipboard) {
  const result = await readPng(clipboard);
  if (!result) return { fingerprint: null };
  if (result.oversized) return { fingerprint: 'oversized', skipped: true };
  const { png } = result;
  const size = pngSize(png);
  const fingerprint = createHash('sha256').update(png).digest('hex');
  if (!size || size.width * size.height * 4 > MAX_IMAGE_PIXEL_BYTES) {
    return { fingerprint, skipped: true };
  }
  return { fingerprint, png };
}

function createClipboardMonitor(clipboard, onText, onImage) {
  let lastText = '';
  let lastImageFingerprint = null;

  return {
    async initialize() {
      lastText = await clipboard.readText();
      lastImageFingerprint = (await readImage(clipboard)).fingerprint;
    },
    async poll() {
      const text = await clipboard.readText();
      if (text !== lastText) {
        lastText = text;
        lastImageFingerprint = null;
        onText(text.length <= MAX_TEXT_LENGTH ? text : '');
        return;
      }

      const { fingerprint, png, skipped } = await readImage(clipboard);
      if (fingerprint === lastImageFingerprint) return;
      lastImageFingerprint = fingerprint;
      if (!fingerprint || skipped) {
        onImage(null);
        return;
      }
      onImage(`data:image/png;base64,${png.toString('base64')}`);
    }
  };
}
module.exports = { createClipboardMonitor };
