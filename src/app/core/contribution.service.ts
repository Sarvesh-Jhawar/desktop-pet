import { Injectable } from '@angular/core';
import { load, Store } from './desktop-bridge';

export interface ContributionEntry {
  id: string;
  type: 'task' | 'focus';
  date: string;
}

export interface DailyContribution {
  date: string;
  tasks: number;
  focusSessions: number;
  total: number;
}

const CONTRIBUTIONS_KEY = 'contributions';

@Injectable({ providedIn: 'root' })
export class ContributionService {
  private store?: Store;

  private async getStore(refresh = false): Promise<Store> {
    if (refresh || !this.store) {
      this.store = await load('settings.json', { autoSave: false });
    }
    return this.store;
  }

  async getEntries(): Promise<ContributionEntry[]> {
    const store = await this.getStore(true);
    const entries = await store.get<unknown>(CONTRIBUTIONS_KEY);
    if (!Array.isArray(entries)) return [];

    return entries.filter(
      (entry): entry is ContributionEntry =>
        typeof entry === 'object' &&
        entry !== null &&
        'id' in entry &&
        typeof entry.id === 'string' &&
        'type' in entry &&
        (entry.type === 'task' || entry.type === 'focus') &&
        'date' in entry &&
        typeof entry.date === 'string'
    );
  }

  async recordTask(taskId: string, date = new Date()): Promise<void> {
    await this.record({
      id: `task:${taskId}`,
      type: 'task',
      date: date.toISOString()
    });
  }

  async removeTask(taskId: string): Promise<void> {
    const entries = await this.getEntries();
    await this.save(entries.filter(entry => entry.id !== `task:${taskId}`));
  }

  async recordFocusSession(timerId: string, date = new Date()): Promise<void> {
    await this.record({
      id: `focus:${timerId}:${date.toISOString()}`,
      type: 'focus',
      date: date.toISOString()
    });
  }

  async getDailyContributions(year: number): Promise<DailyContribution[]> {
    const entries = await this.getEntries();
    const counts = new Map<string, DailyContribution>();

    for (const entry of entries) {
      const date = new Date(entry.date);
      if (Number.isNaN(date.getTime()) || date.getFullYear() !== year) continue;
      const key = this.toDateKey(date);
      const day = counts.get(key) ?? {
        date: key,
        tasks: 0,
        focusSessions: 0,
        total: 0
      };
      if (entry.type === 'task') day.tasks += 1;
      if (entry.type === 'focus') day.focusSessions += 1;
      day.total = day.tasks + day.focusSessions;
      counts.set(key, day);
    }

    return [...counts.values()].sort((left, right) => left.date.localeCompare(right.date));
  }

  async getRecordedYears(): Promise<number[]> {
    const entries = await this.getEntries();
    const years = new Set(
      entries
        .map(entry => new Date(entry.date))
        .filter(date => !Number.isNaN(date.getTime()))
        .map(date => date.getFullYear())
    );
    return [...years].sort((left, right) => right - left);
  }

  private async record(entry: ContributionEntry): Promise<void> {
    const entries = await this.getEntries();
    if (entries.some(existing => existing.id === entry.id)) return;
    await this.save([...entries, entry]);
  }

  private async save(entries: ContributionEntry[]): Promise<void> {
    const store = await this.getStore();
    await store.set(CONTRIBUTIONS_KEY, entries);
    await store.save();
  }

  private toDateKey(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}
