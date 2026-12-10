import { Injectable, OnDestroy, inject } from '@angular/core';
import { emit, isDesktopRuntime, isDndActive, listen, osContext } from './desktop-bridge';
import { TimerService } from './timer.service';

const DISTRACTION_KEYWORDS_KEY = 'desktop-pet:distraction-keywords';
const DEFAULT_DISTRACTION_KEYWORDS = ['youtube', 'instagram', 'reddit', 'netflix', 'x.com'];
const DISTRACTION_THRESHOLD_MS = 2 * 60_000;
const DISTRACTION_COOLDOWN_MS = 10 * 60_000;
const DISTRACTION_CHECK_MS = 5_000;

@Injectable({ providedIn: 'root' })
export class ActivityTrackerService implements OnDestroy {
  private readonly timers = inject(TimerService);
  private lastActivityAt = Date.now();
  private lastBroadcastAt = 0;
  private unlisten?: () => void;
  private distractionTimer?: ReturnType<typeof setInterval>;
  private distractionSince?: number;
  private lastNudgeAt = Number.NEGATIVE_INFINITY;

  onDistractionNudge?: (keyword: string) => void;

  constructor() {
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    window.addEventListener('pointerdown', this.markActive, { passive: true });
    window.addEventListener('keydown', this.markActive);
    window.addEventListener('input', this.markActive);

    if (this.isDesktopShell()) {
      void listen<number>('user-activity', event => {
        this.lastActivityAt = Math.max(this.lastActivityAt, event.payload);
      }).then(unlisten => {
        this.unlisten = unlisten;
      }).catch(error => {
        console.error('Failed to listen for activity from other Milly windows:', error);
      });
    }
  }

  getDistractionKeywords(): string[] {
    try {
      const saved = JSON.parse(localStorage.getItem(DISTRACTION_KEYWORDS_KEY) ?? 'null') as unknown;
      if (Array.isArray(saved)) {
        const keywords = saved
          .filter((value): value is string => typeof value === 'string')
          .map(value => value.trim().toLowerCase())
          .filter(Boolean);
        if (keywords.length) return keywords;
      }
    } catch {
      // Fall back to the defaults when the saved list is unreadable.
    }
    return DEFAULT_DISTRACTION_KEYWORDS;
  }

  setDistractionKeywords(keywords: string[]): void {
    localStorage.setItem(DISTRACTION_KEYWORDS_KEY, JSON.stringify(keywords));
  }

  startDistractionWatch(): void {
    if (this.distractionTimer) return;
    this.distractionTimer = setInterval(() => this.checkDistraction(), DISTRACTION_CHECK_MS);
  }

  stopDistractionWatch(): void {
    if (this.distractionTimer) clearInterval(this.distractionTimer);
    this.distractionTimer = undefined;
    this.distractionSince = undefined;
  }

  private checkDistraction(now = Date.now()): void {
    const focusRunning = !isDndActive()
      && this.timers.getState().some(timer => timer.status === 'running');
    const { windowTitle, processName } = osContext();
    const haystack = `${windowTitle} ${processName}`.toLowerCase();
    const keyword = focusRunning
      ? this.getDistractionKeywords().find(candidate => haystack.includes(candidate))
      : undefined;

    if (!keyword) {
      this.distractionSince = undefined;
      return;
    }
    this.distractionSince ??= now;
    if (
      now - this.distractionSince >= DISTRACTION_THRESHOLD_MS &&
      now - this.lastNudgeAt >= DISTRACTION_COOLDOWN_MS
    ) {
      this.lastNudgeAt = now;
      this.onDistractionNudge?.(keyword);
    }
  }

  getIdleMinutes(): number {
    return (Date.now() - this.lastActivityAt) / 60_000;
  }

  ngOnDestroy(): void {
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerdown', this.markActive);
    window.removeEventListener('keydown', this.markActive);
    window.removeEventListener('input', this.markActive);
    this.unlisten?.();
    this.stopDistractionWatch();
  }

  private markActive = (): void => {
    this.lastActivityAt = Date.now();
    const now = this.lastActivityAt;
    if (!this.isDesktopShell() || now - this.lastBroadcastAt < 10_000) return;
    this.lastBroadcastAt = now;
    void emit('user-activity', now).catch(error => {
      console.error('Failed to share desktop activity with other Milly windows:', error);
    });
  };

  private onPointerMove = (): void => {
    const now = Date.now();
    if (now - this.lastActivityAt >= 5_000) this.markActive();
  };

  private isDesktopShell(): boolean {
    return isDesktopRuntime();
  }
}