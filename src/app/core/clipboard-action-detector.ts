export interface ClipboardAction {
  kind: 'json' | 'jwt' | 'decode' | 'color' | 'arithmetic' | 'conversion' | 'read-aloud' | 'qr' | 'ocr';
  label: string;
  preview: string;
  outputText: string;
  swatchColor?: string;
}

const SECRET_PREFIXES = ['sk-', 'ghp_', 'gho_', 'AKIA', 'Bearer '];

export function detectQrClipboardAction(payload: string): ClipboardAction | null {
  const text = payload.trim();
  if (!text || text.length > 50_000) return null;

  if (/^WIFI:/i.test(text)) {
    const fields = parseWifiFields(text.slice(5));
    const network = fields.get('S');
    const password = fields.get('P');
    if (network && password) {
      return {
        kind: 'qr',
        label: 'Copy Password',
        preview: truncate(`Wi-Fi: ${network}`, 28),
        outputText: password
      };
    }
    return { kind: 'qr', label: 'Copy Text', preview: 'Wi-Fi QR code', outputText: payload };
  }

  if (/^otpauth:/i.test(text)) {
    return { kind: 'qr', label: 'Copy Text', preview: 'OTP authentication', outputText: payload };
  }

  try {
    const url = new URL(text);
    if (url.protocol === 'upi:' && url.hostname.toLowerCase() === 'pay') {
      const upiId = url.searchParams.get('pa')?.trim();
      const name = url.searchParams.get('pn')?.trim();
      if (upiId) {
        return {
          kind: 'qr',
          label: 'Copy UPI ID',
          preview: truncate(name ? `${name} · ${upiId}` : upiId, 28),
          outputText: upiId
        };
      }
    }
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.hostname) {
      return { kind: 'qr', label: 'Copy Link', preview: url.hostname, outputText: text };
    }
  } catch {
    // QR text need not be a URL.
  }

  return { kind: 'qr', label: 'Copy Text', preview: truncate(text, 28), outputText: payload };
}

function parseWifiFields(text: string): Map<string, string> {
  const fields = new Map<string, string>();
  let field = '';
  let escaped = false;
  const addField = (): void => {
    const separator = field.indexOf(':');
    if (separator > 0) fields.set(field.slice(0, separator).toUpperCase(), field.slice(separator + 1));
    field = '';
  };
  for (const character of text) {
    if (escaped) {
      field += '\\;,:\"'.includes(character) ? character : `\\${character}`;
      escaped = false;
    } else if (character === '\\') {
      escaped = true;
    } else if (character === ';') {
      addField();
    } else {
      field += character;
    }
  }
  if (escaped) field += '\\';
  addField();
  return fields;
}

export function detectClipboardAction(rawText: string): ClipboardAction | null {
  const text = rawText.trim();
  if (!text || text.length > 50_000) return null;
  if (SECRET_PREFIXES.some(prefix => text.startsWith(prefix))) return null;

  return detectJwt(text) ?? detectJson(text) ?? detectEscapedText(text) ?? detectColor(text) ??
    detectEncodedText(text) ?? detectConversion(text) ?? detectArithmetic(text) ??
    detectReadAloud(text);
}

function detectReadAloud(text: string): ClipboardAction | null {
  const wordCount = text.split(/\s+/).length;
  if (wordCount <= 120) return null;
  const seconds = Math.round(wordCount * 60 / 150);
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  const duration = minutes
    ? `${minutes}m${remainingSeconds ? ` ${remainingSeconds}s` : ''}`
    : `${seconds}s`;
  return {
    kind: 'read-aloud',
    label: 'Read Aloud',
    preview: `~${duration} read`,
    outputText: text
  };
}

function detectEscapedText(text: string): ClipboardAction | null {
  if (!/\\[nt"]/.test(text)) return null;

  if ((text.startsWith('{') && text.endsWith('}')) ||
      (text.startsWith('[') && text.endsWith(']'))) {
    try {
      JSON.parse(text);
      return null;
    } catch {
      // Invalid JSON can still be an escaped log or string.
    }
  }

  const outputText = text.replace(/\\[\\nt"]/g, match => {
    if (match === '\\n') return '\n';
    if (match === '\\t') return '\t';
    if (match === '\\"') return '"';
    return match;
  });
  if (outputText === text) return null;

  return {
    kind: 'decode',
    label: 'Unescape Newlines',
    preview: truncate(outputText, 28) || 'Escaped text',
    outputText
  };
}

function detectArithmetic(text: string): ClipboardAction | null {
  if (text.length > 256 || !/^[\d\s.+\-*/()]+$/.test(text)) return null;

  let position = 0;
  let hasBinaryOperator = false;
  const skipWhitespace = (): void => {
    while (position < text.length && /\s/.test(text[position])) position += 1;
  };
  const parseFactor = (depth: number): number | null => {
    if (depth > 32) return null;
    skipWhitespace();
    let sign = 1;
    while (text[position] === '+' || text[position] === '-') {
      if (text[position] === '-') sign = -sign;
      position += 1;
      skipWhitespace();
    }

    if (text[position] === '(') {
      position += 1;
      const value = parseSum(depth + 1);
      skipWhitespace();
      if (value === null || text[position] !== ')') return null;
      position += 1;
      return sign * value;
    }

    const number = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(text.slice(position));
    if (!number) return null;
    position += number[0].length;
    const value = sign * Number(number[0]);
    return Number.isFinite(value) ? value : null;
  };
  const parseProduct = (depth: number): number | null => {
    let value = parseFactor(depth);
    if (value === null) return null;
    skipWhitespace();
    while (text[position] === '*' || text[position] === '/') {
      const operator = text[position++];
      hasBinaryOperator = true;
      const right = parseFactor(depth);
      if (right === null || (operator === '/' && right === 0)) return null;
      value = operator === '*' ? value * right : value / right;
      if (!Number.isFinite(value)) return null;
      skipWhitespace();
    }
    return value;
  };
  const parseSum = (depth: number): number | null => {
    let value = parseProduct(depth);
    if (value === null) return null;
    skipWhitespace();
    while (text[position] === '+' || text[position] === '-') {
      const operator = text[position++];
      hasBinaryOperator = true;
      const right = parseProduct(depth);
      if (right === null) return null;
      value = operator === '+' ? value + right : value - right;
      if (!Number.isFinite(value)) return null;
      skipWhitespace();
    }
    return value;
  };

  const result = parseSum(0);
  skipWhitespace();
  if (result === null || position !== text.length || !hasBinaryOperator) return null;
  const outputText = String(Number(result.toPrecision(15)));
  return { kind: 'arithmetic', label: 'Copy Result', preview: `= ${outputText}`, outputText };
}

function detectConversion(text: string): ClipboardAction | null {
  const height = /^(\d+(?:\.\d+)?)\s*(?:ft|feet|foot)\s*(\d+(?:\.\d+)?)\s*(?:in|inches|inch)$/i.exec(text);
  if (height) {
    return conversionAction((Number(height[1]) * 12 + Number(height[2])) * 2.54, 'cm', 0);
  }

  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(°?\s*[fc]|miles?|mi|kilomet(?:er|re)s?|km|pounds?|lbs?|kilograms?|kgs?|ft|feet|foot|in|inches|inch|centimet(?:er|re)s?|cm)$/i.exec(text);
  if (!match) return null;
  const value = Number(match[1]);
  const unit = match[2].toLowerCase().replace(/\s/g, '').replace('°', '');
  if (!Number.isFinite(value)) return null;

  if (unit === 'f') return conversionAction((value - 32) * 5 / 9, '°C', 1);
  if (unit === 'c') return conversionAction(value * 9 / 5 + 32, '°F', 1);
  if (value < 0) return null;
  if (unit === 'mi' || unit.startsWith('mile')) return conversionAction(value * 1.609344, 'km', 2);
  if (unit === 'km' || unit.startsWith('kilomet')) return conversionAction(value / 1.609344, 'mi', 2);
  if (unit.startsWith('lb') || unit.startsWith('pound')) return conversionAction(value * 0.45359237, 'kg', 1);
  if (unit.startsWith('kg') || unit.startsWith('kilogram')) return conversionAction(value / 0.45359237, 'lb', 2);
  if (unit === 'ft' || unit === 'feet' || unit === 'foot') return conversionAction(value * 30.48, 'cm', 2);
  if (unit === 'in' || unit.startsWith('inch')) return conversionAction(value * 2.54, 'cm', 2);
  return conversionAction(value / 2.54, 'in', 2);
}

function conversionAction(value: number, unit: string, decimals: number): ClipboardAction | null {
  if (!Number.isFinite(value)) return null;
  const rounded = Number(value.toFixed(decimals));
  const displayValue = rounded === 0 && value !== 0 ? Number(value.toPrecision(3)) : rounded;
  const outputText = `${displayValue}${unit.startsWith('°') ? '' : ' '}${unit}`;
  return { kind: 'conversion', label: 'Copy Result', preview: outputText, outputText };
}

function detectJwt(text: string): ClipboardAction | null {
  if (!/^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+$/.test(text)) return null;
  try {
    const base64 = text.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload = JSON.parse(atob(padded));
    if (typeof payload !== 'object' || payload === null) return null;

    let preview = 'JWT Payload';
    if (typeof payload.exp === 'number') {
      const diffMins = Math.round((payload.exp * 1000 - Date.now()) / 60_000);
      if (diffMins > 0) {
        preview = diffMins >= 60
          ? `Expires in ${Math.round(diffMins / 60)}h`
          : `Expires in ${diffMins}m`;
      } else {
        const ago = Math.abs(diffMins);
        preview = ago >= 60
          ? `Expired ${Math.round(ago / 60)}h ago`
          : `Expired ${ago}m ago`;
      }
    }

    return {
      kind: 'jwt',
      label: 'Copy Payload',
      preview,
      outputText: JSON.stringify(payload, null, 2)
    };
  } catch {
    return null;
  }
}

function detectJson(text: string): ClipboardAction | null {
  if (text.startsWith('"') && text.endsWith('"') && text.includes('\\"')) {
    try {
      const unescaped = JSON.parse(text);
      if (typeof unescaped === 'string' && /^[\[{]/.test(unescaped.trim())) {
        const parsed = JSON.parse(unescaped);
        if (typeof parsed === 'object' && parsed !== null) {
          return {
            kind: 'json',
            label: 'Unescape JSON',
            preview: 'Escaped JSON',
            outputText: JSON.stringify(parsed, null, 2)
          };
        }
      }
    } catch {
      // Try the raw JSON check below.
    }
  }

  if ((text.startsWith('{') && text.endsWith('}')) ||
      (text.startsWith('[') && text.endsWith(']'))) {
    try {
      const parsed = JSON.parse(text);
      if (typeof parsed !== 'object' || parsed === null) return null;
      const formatted = JSON.stringify(parsed, null, 2);
      if (formatted === text) return null;

      return {
        kind: 'json',
        label: 'Prettify JSON',
        preview: Array.isArray(parsed) ? `Array (${parsed.length} items)` : 'Format JSON',
        outputText: formatted
      };
    } catch {
      return null;
    }
  }

  return null;
}

function detectColor(text: string): ClipboardAction | null {
  const hexMatch = text.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (hexMatch) {
    const raw = hexMatch[1];
    const fullHex = raw.length === 3
      ? raw.split('').map(character => character + character).join('')
      : raw;
    const r = parseInt(fullHex.slice(0, 2), 16);
    const g = parseInt(fullHex.slice(2, 4), 16);
    const b = parseInt(fullHex.slice(4, 6), 16);
    const rgb = `rgb(${r}, ${g}, ${b})`;

    return {
      kind: 'color',
      label: 'Copy RGB',
      preview: rgb,
      outputText: rgb,
      swatchColor: `#${fullHex.toUpperCase()}`
    };
  }

  const rgbMatch = text.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i);
  if (rgbMatch) {
    const [r, g, b] = [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
    if (r > 255 || g > 255 || b > 255) return null;
    const hex = `#${[r, g, b].map(n => n.toString(16).padStart(2, '0')).join('').toUpperCase()}`;

    return {
      kind: 'color',
      label: 'Copy Hex',
      preview: hex,
      outputText: hex,
      swatchColor: hex
    };
  }

  return null;
}

function detectEncodedText(text: string): ClipboardAction | null {
  const percentMatches = text.match(/%[0-9A-Fa-f]{2}/g);
  if (percentMatches && percentMatches.length >= 2) {
    try {
      const decoded = decodeURIComponent(text);
      if (decoded !== text) {
        return {
          kind: 'decode',
          label: 'Decode URL',
          preview: truncate(decoded, 28),
          outputText: decoded
        };
      }
    } catch {
      // Try Base64 below.
    }
  }

  const hasPadding = text.endsWith('=');
  const hasMixedClasses = /[A-Z]/.test(text) &&
    /[a-z]/.test(text) &&
    /[0-9+/]/.test(text);
  if (/^[A-Za-z0-9+/]{8,}={0,2}$/.test(text) &&
      text.length % 4 === 0 &&
      (hasPadding || hasMixedClasses)) {
    try {
      const decoded = atob(text);
      if (decoded !== text && /^[\x20-\x7E\r\n\t]+$/.test(decoded)) {
        return {
          kind: 'decode',
          label: 'Decode Base64',
          preview: truncate(decoded, 28),
          outputText: decoded
        };
      }
    } catch {
      return null;
    }
  }

  return null;
}

function truncate(value: string, max: number): string {
  const singleLine = value.replace(/\s+/g, ' ').trim();
  return singleLine.length > max ? `${singleLine.slice(0, max)}…` : singleLine;
}
