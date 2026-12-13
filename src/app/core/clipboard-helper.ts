export type ClipboardSuggestionKind = 'link' | 'datetime';

export interface ClipboardSuggestion {
  kind: ClipboardSuggestionKind;
  text: string;
  scheduledAt?: Date;
}

const MAX_ANALYZED_LENGTH = 300;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const LINK_PATTERN = /^https?:\/\/\S+$/i;
const MERIDIEM_TIME = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i;
const CLOCK_TIME = /\b([01]?\d|2[0-3]):([0-5]\d)\b/;
const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/;
const MONTH_DATE = new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'i');

function parseTime(text: string): { hours: number; minutes: number } | null {
  const meridiem = MERIDIEM_TIME.exec(text);
  if (meridiem) {
    const hour = Number(meridiem[1]);
    if (hour < 1 || hour > 12) return null;
    const isPm = meridiem[3].toLowerCase() === 'pm';
    return { hours: (hour % 12) + (isPm ? 12 : 0), minutes: Number(meridiem[2] ?? 0) };
  }
  const clock = CLOCK_TIME.exec(text);
  return clock ? { hours: Number(clock[1]), minutes: Number(clock[2]) } : null;
}

/** Returns the next future moment described by text such as "Tomorrow 3pm" or "Jan 5 14:30". */
export function parseClipboardDateTime(text: string, now = new Date()): Date | null {
  const time = parseTime(text);
  if (!time) return null;

  const date = new Date(now);
  date.setHours(time.hours, time.minutes, 0, 0);
  let explicitDay = true;

  const iso = ISO_DATE.exec(text);
  const monthDate = MONTH_DATE.exec(text);
  if (iso) {
    date.setFullYear(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  } else if (monthDate) {
    const month = MONTHS.indexOf(monthDate[1].toLowerCase());
    date.setMonth(month, Number(monthDate[2]));
    if (monthDate[3]) {
      date.setFullYear(Number(monthDate[3]));
    } else if (date <= now) {
      date.setFullYear(date.getFullYear() + 1);
    }
  } else if (/\btomorrow\b/i.test(text)) {
    date.setDate(date.getDate() + 1);
  } else if (/\btoday\b/i.test(text)) {
    explicitDay = true;
  } else {
    explicitDay = false;
  }

  if (!explicitDay && date <= now) date.setDate(date.getDate() + 1);
  return date > now ? date : null;
}

export function analyzeClipboard(raw: string, now = new Date()): ClipboardSuggestion | null {
  const text = raw.trim();
  if (!text) return null;
  if (LINK_PATTERN.test(text)) return { kind: 'link', text };
  if (text.length > MAX_ANALYZED_LENGTH) return null;

  const scheduledAt = parseClipboardDateTime(text, now);
  return scheduledAt ? { kind: 'datetime', text, scheduledAt } : null;
}

export async function writeClipboardText(text: string): Promise<void> {
  const clipboard = globalThis.navigator?.clipboard;
  if (!clipboard?.writeText) {
    throw new Error('Clipboard access is unavailable in this window.');
  }
  await clipboard.writeText(text);
}
