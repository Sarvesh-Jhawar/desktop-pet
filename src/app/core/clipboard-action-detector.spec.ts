import { detectClipboardAction, detectQrClipboardAction } from './clipboard-action-detector';

describe('detectClipboardAction', () => {
  it('formats raw JSON and unescapes stringified JSON', () => {
    expect(detectClipboardAction('{"user":"sarvesh","active":true}')?.outputText).toBe(
      '{\n  "user": "sarvesh",\n  "active": true\n}'
    );
    expect(detectClipboardAction('"{\\"id\\":42}"')?.outputText).toBe(
      '{\n  "id": 42\n}'
    );
  });

  describe('detectQrClipboardAction', () => {
    it('creates copy actions for links and UPI IDs', () => {
      expect(detectQrClipboardAction('https://example.com/a?q=1')).toEqual({
        kind: 'qr', label: 'Copy Link', preview: 'example.com', outputText: 'https://example.com/a?q=1'
      });
      expect(detectQrClipboardAction('upi://pay?pa=test%40upi&pn=Test%20Shop')).toEqual({
        kind: 'qr', label: 'Copy UPI ID', preview: 'Test Shop · test@upi', outputText: 'test@upi'
      });
    });

    it('extracts escaped Wi-Fi fields without revealing the password', () => {
      const action = detectQrClipboardAction(String.raw`WIFI:S:Home\;Office;T:WPA;P:pass\:word\\123;;`);
      expect(action).toEqual({
        kind: 'qr', label: 'Copy Password', preview: 'Wi-Fi: Home;Office', outputText: String.raw`pass:word\123`
      });
      expect(detectQrClipboardAction('WIFI:S:Guest;T:nopass;;')?.preview).toBe('Wi-Fi QR code');
    });

    it('keeps OTP secrets out of previews and copies plain text exactly', () => {
      const otp = 'otpauth://totp/User?secret=EXAMPLE';
      expect(detectQrClipboardAction(otp)).toEqual({
        kind: 'qr', label: 'Copy Text', preview: 'OTP authentication', outputText: otp
      });
      expect(detectQrClipboardAction('  hello world  ')?.outputText).toBe('  hello world  ');
      expect(detectQrClipboardAction('   ')).toBeNull();
    });
  });

  it('converts hex and RGB colors', () => {
    expect(detectClipboardAction('#3B82F6')).toEqual({
      kind: 'color',
      label: 'Copy RGB',
      preview: 'rgb(59, 130, 246)',
      outputText: 'rgb(59, 130, 246)',
      swatchColor: '#3B82F6'
    });
    expect(detectClipboardAction('rgb(59, 130, 246)')?.outputText).toBe('#3B82F6');
  });

  it('decodes URL text and ignores ordinary text', () => {
    expect(detectClipboardAction('https%3A%2F%2Fexample.com%2Fapi%3Fq%3Dtest')?.outputText)
      .toBe('https://example.com/api?q=test');
    expect(detectClipboardAction('9876543210')).toBeNull();
    expect(detectClipboardAction('Complete')).toBeNull();
  });

  it('unescapes newlines, tabs and quotes in copied log text', () => {
    expect(detectClipboardAction(String.raw`Error: \"failed\"\n\tat run()`)).toEqual({
      kind: 'decode',
      label: 'Unescape Newlines',
      preview: 'Error: "failed" at run()',
      outputText: 'Error: "failed"\n\tat run()'
    });
  });

  it('preserves escaped backslashes and unknown escapes', () => {
    expect(detectClipboardAction(String.raw`literal \\n and \q\nnext`)?.outputText)
      .toBe(String.raw`literal \\n and \q` + '\nnext');
    expect(detectClipboardAction(String.raw`literal \\n`)).toBeNull();
    expect(detectClipboardAction(String.raw`unknown \q`)).toBeNull();
  });

  it('keeps JSON formatting ahead of text unescaping', () => {
    expect(detectClipboardAction('"{\\"id\\":42}"')?.label).toBe('Unescape JSON');
    expect(detectClipboardAction('{\n  "message": "first\\nsecond"\n}')).toBeNull();
  });

  it('guards against secrets and oversized text', () => {
    expect(detectClipboardAction('ghp_secret')).toBeNull();
    expect(detectClipboardAction('x'.repeat(50_001))).toBeNull();
  });

  it('offers read aloud only above 120 words and estimates reading time', () => {
    const text = Array(121).fill('word').join(' ');
    expect(detectClipboardAction(Array(120).fill('word').join(' '))).toBeNull();
    expect(detectClipboardAction(text)).toEqual({
      kind: 'read-aloud',
      label: 'Read Aloud',
      preview: '~48s read',
      outputText: text
    });
    expect(detectClipboardAction(Array(300).fill('word').join(' '))?.preview).toBe('~2m read');
    expect(detectClipboardAction(`Bearer ${text}`)).toBeNull();
  });

  it('prioritizes specialized clipboard actions over read aloud', () => {
    const json = JSON.stringify({ message: Array(121).fill('word').join(' ') });
    expect(detectClipboardAction(json)?.kind).toBe('json');
    expect(detectClipboardAction(`${Array(121).fill('word').join(' ')}\\nnext`)?.label)
      .toBe('Unescape Newlines');
  });

  it('evaluates arithmetic with precedence, parentheses and unary signs', () => {
    expect(detectClipboardAction('(1450 * 0.18) + 299')).toEqual({
      kind: 'arithmetic',
      label: 'Copy Result',
      preview: '= 560',
      outputText: '560'
    });
    expect(detectClipboardAction('45000 / 12')?.preview).toBe('= 3750');
    expect(detectClipboardAction('-(2 + 3) * -4')?.outputText).toBe('20');
    expect(detectClipboardAction('0.1 + 0.2')?.outputText).toBe('0.3');
    expect(detectClipboardAction('1000000000000 + 1')?.outputText).toBe('1000000000001');
  });

  it('ignores malformed, unsafe, overly nested and non-finite arithmetic', () => {
    for (const text of [
      '42', '1 / 0', '1 +', '(2 + 3', '2 ** 3',
      'alert(1) + 2', `${'('.repeat(33)}1 + 1${')'.repeat(33)}`,
      `${'9'.repeat(200)} * ${'9'.repeat(50)} * ${'9'.repeat(10)}`
    ]) {
      expect(detectClipboardAction(text), text).toBeNull();
    }
  });

  it('converts temperatures, distances, weights and heights', () => {
    for (const [input, output] of [
      ['72°F', '22.2°C'],
      ['-40°C', '-40°F'],
      ['5.5 miles', '8.85 km'],
      ['0.001 miles', '0.00161 km'],
      ['8 km', '4.97 mi'],
      ['180 lbs', '81.6 kg'],
      ['80 kg', '176.37 lb'],
      ['6 ft 2 in', '188 cm'],
      ['12 in', '30.48 cm'],
      ['10 cm', '3.94 in']
    ]) {
      expect(detectClipboardAction(input), input).toEqual({
        kind: 'conversion',
        label: 'Copy Result',
        preview: output,
        outputText: output
      });
    }
  });

  it('does not convert invalid measurements or negative distances and weights', () => {
    for (const text of ['-5 miles', '-2 kg', 'five miles', '12 cm extra']) {
      expect(detectClipboardAction(text), text).toBeNull();
    }
  });
});
