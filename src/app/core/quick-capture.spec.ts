import { parseQuickCapture } from './quick-capture';

describe('parseQuickCapture', () => {
  const now = new Date('2026-01-01T10:00:00Z');

  it('defaults to a task without a prefix', () => {
    expect(parseQuickCapture('  buy milk ', now)).toEqual({ kind: 'task', text: 'buy milk', scheduledAt: undefined });
  });

  it('parses note and task prefixes', () => {
    expect(parseQuickCapture('N: idea', now)?.kind).toBe('note');
    expect(parseQuickCapture('t:call mom', now)).toMatchObject({ kind: 'task', text: 'call mom' });
  });

  it('parses reminders with a delay and a default', () => {
    const delayed = parseQuickCapture('r: stretch in 2h', now);
    expect(delayed?.text).toBe('stretch');
    expect(delayed?.scheduledAt?.toISOString()).toBe('2026-01-01T12:00:00.000Z');
    expect(parseQuickCapture('r: stretch', now)?.scheduledAt?.toISOString()).toBe('2026-01-01T10:30:00.000Z');
  });

  it('returns null for empty text', () => {
    expect(parseQuickCapture('n:   ', now)).toBeNull();
  });
});
