export type QuickCaptureKind = 'task' | 'note' | 'reminder';

export interface QuickCaptureCommand {
  kind: QuickCaptureKind;
  text: string;
  scheduledAt?: Date;
}

const DEFAULT_REMINDER_MINUTES = 30;
const PREFIXES: Record<string, QuickCaptureKind> = {
  t: 'task',
  n: 'note',
  r: 'reminder'
};

/** Parses "t: ...", "n: ..." or "r: ... [in 15m|2h]"; unprefixed input becomes a task. */
export function parseQuickCapture(input: string, now = new Date()): QuickCaptureCommand | null {
  let text = input.trim();
  let kind: QuickCaptureKind = 'task';

  const prefix = /^([tnr])\s*:\s*/i.exec(text);
  if (prefix) {
    kind = PREFIXES[prefix[1].toLowerCase()];
    text = text.slice(prefix[0].length).trim();
  }

  let scheduledAt: Date | undefined;
  if (kind === 'reminder') {
    let minutes = DEFAULT_REMINDER_MINUTES;
    const delay = /\s+in\s+(\d+)\s*(m|min|mins|minutes|h|hr|hrs|hours)$/i.exec(text);
    if (delay) {
      const amount = Number(delay[1]);
      minutes = delay[2].toLowerCase().startsWith('h') ? amount * 60 : amount;
      text = text.slice(0, delay.index).trim();
    }
    if (minutes <= 0) minutes = DEFAULT_REMINDER_MINUTES;
    scheduledAt = new Date(now.getTime() + minutes * 60_000);
  }

  return text ? { kind, text, scheduledAt } : null;
}
