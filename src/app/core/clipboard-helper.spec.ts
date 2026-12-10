import { analyzeClipboard } from './clipboard-helper';

describe('analyzeClipboard', () => {
  const now = new Date(2026, 0, 1, 10, 0, 0);

  it('detects links', () => {
    expect(analyzeClipboard(' https://example.com/a?b=1 ', now)).toEqual({
      kind: 'link',
      text: 'https://example.com/a?b=1'
    });
  });

  it('detects meeting times', () => {
    expect(analyzeClipboard('Standup tomorrow 3pm', now)?.scheduledAt).toEqual(new Date(2026, 0, 2, 15, 0));
    expect(analyzeClipboard('2026-02-03 14:30', now)?.scheduledAt).toEqual(new Date(2026, 1, 3, 14, 30));
    expect(analyzeClipboard('Meeting Mar 5 9:15am', now)?.scheduledAt).toEqual(new Date(2026, 2, 5, 9, 15));
  });

  it('rolls a bare time that has passed to tomorrow', () => {
    expect(analyzeClipboard('call at 9:00', now)?.scheduledAt).toEqual(new Date(2026, 0, 2, 9, 0));
  });

  it('ignores ordinary text and past dates', () => {
    expect(analyzeClipboard('just some words', now)).toBeNull();
    expect(analyzeClipboard('2025-01-01 10:00', now)).toBeNull();
  });
});
