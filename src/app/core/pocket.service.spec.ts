import { parseDroppedLink } from './pocket.service';

describe('parseDroppedLink', () => {
  it('reads the first web link from a uri-list and skips comments', () => {
    expect(parseDroppedLink('# comment\r\nhttps://example.com/a\r\n', '')).toBe('https://example.com/a');
  });

  it('falls back to a plain-text link', () => {
    expect(parseDroppedLink('', '  https://example.com/b  ')).toBe('https://example.com/b');
  });

  it('ignores non-web payloads', () => {
    expect(parseDroppedLink('file:///C:/secret.txt', 'just some text')).toBeNull();
  });
});
