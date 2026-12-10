import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ClipboardStashService } from '../../core/clipboard-stash.service';
import type { ClipboardStashSlot } from '../../core/clipboard-stash.service';
import type { NoteExportFile } from '../../core/desktop-bridge';
import { NotesService } from '../../core/notes.service';
import type { NoteFileExtension, QuickNote } from '../../core/notes.service';
import { SoundService } from '../../core/sound.service';
import { Reminders } from '../reminders/reminders';
import { Settings } from '../settings/settings';
import { TaskList } from '../task-list/task-list';
import { Timer } from '../timer/timer';
import { HealthSettings } from '../health/health-settings';
import { NewsFeedComponent } from '../news/news-feed';
import { CalendarView } from './calendar-view';
import { emit, invoke, isDesktopRuntime, load } from '../../core/desktop-bridge';
import { ContributionService, DailyContribution } from '../../core/contribution.service';
import { TaskStoreService } from '../../core/task-store.service';

interface HeatmapCell {
  date: string;
  label: string;
  tasks: number;
  focusSessions: number;
  total: number;
  intensity: number;
  outside: boolean;
}

interface HeatmapMonth {
  name: string;
  column: number;
}

interface HistoryBite {
  year: number;
  text: string;
  sourceUrl: string;
}

type DashboardTab =
  | 'home'
  | 'tasks'
  | 'timers'
  | 'reminders'
  | 'calendar'
  | 'health'
  | 'news'
  | 'notes'
  | 'stash'
  | 'settings';

@Component({
  selector: 'app-dashboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, TaskList, Timer, Reminders, CalendarView, HealthSettings, NewsFeedComponent, Settings],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css'
})
export class Dashboard implements OnInit {
  activeTab = signal<DashboardTab>('home');

  readonly notesService = inject(NotesService);

  readonly clipboardStash = inject(ClipboardStashService);

  private readonly contributions = inject(ContributionService);
  private readonly taskStore = inject(TaskStoreService);

  readonly selectedYear = signal(new Date().getFullYear());
  readonly availableYears = signal<number[]>([]);
  readonly heatmapCells = signal<HeatmapCell[]>([]);
  readonly heatmapMonths = signal<HeatmapMonth[]>([]);
  readonly activeDays = signal(0);
  readonly totalContributions = signal(0);
  readonly completedTasks = signal(0);
  readonly openTasks = signal(0);
  readonly focusSessions = signal(0);
  readonly todayContributions = signal(0);
  readonly profileName = signal('Sarvesh');
  readonly profileNameDraft = signal('Sarvesh');
  readonly profileStatus = signal('');
  readonly historyBite = signal<HistoryBite | null>(null);
  readonly historyLoading = signal(false);
  readonly historyError = signal('');

  private readonly sound = inject(SoundService);

  readonly desktopAvailable = isDesktopRuntime();

  noteFormat = signal<NoteFileExtension>('txt');

  noteError = signal('');

  noteStatus = signal('');

  stashError = signal('');

  stashStatus = signal('');

  async ngOnInit(): Promise<void> {
    void this.loadHistoryBite();
    await this.loadProfile();
    await this.refreshContributions();
  }

  async loadHistoryBite(): Promise<void> {
    if (this.historyLoading()) return;
    this.historyLoading.set(true);
    this.historyError.set('');
    const date = new Date();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const sourceUrl = `https://en.wikipedia.org/wiki/${date.toLocaleString('en-US', { month: 'long' })}_${date.getDate()}#Events`;

    try {
      const response = await fetch(
        `https://en.wikipedia.org/api/rest_v1/feed/onthisday/events/${month}/${day}`,
        { signal: AbortSignal.timeout(15000) }
      );
      if (!response.ok) throw new Error(`Wikipedia returned HTTP ${response.status}.`);
      const payload: unknown = await response.json();
      if (typeof payload !== 'object' || payload === null || !('events' in payload) || !Array.isArray(payload.events)) {
        throw new Error('Wikipedia returned an invalid events feed.');
      }
      const events = payload.events.filter((event: unknown): event is { year: number; text: string } =>
        typeof event === 'object' && event !== null &&
        'year' in event && typeof event.year === 'number' && Number.isInteger(event.year) &&
        'text' in event && typeof event.text === 'string' &&
        event.text.trim().length > 0 && event.text.trim().length <= 300
      );
      if (!events.length) throw new Error('Wikipedia returned no short events for today.');
      const previous = this.historyBite();
      const alternatives = events.filter(event =>
        previous?.sourceUrl !== sourceUrl || event.year !== previous.year || event.text.trim() !== previous.text
      );
      const choices = alternatives.length ? alternatives : events;
      const event = choices[Math.floor(Math.random() * choices.length)];
      this.historyBite.set({ year: event.year, text: event.text.trim(), sourceUrl });
    } catch (error) {
      console.error('Could not load today in history:', error);
      this.historyError.set('Could not load today’s event. Check your connection and try again.');
    } finally {
      this.historyLoading.set(false);
    }
  }

  historyYear(year: number): string {
    return year < 0 ? `${Math.abs(year)} BCE` : String(year);
  }

  async tellHistoryBite(): Promise<void> {
    const bite = this.historyBite();
    if (!bite || !this.desktopAvailable) return;
    this.historyError.set('');
    try {
      await emit('quick-action-command', {
        action: 'history-bite',
        text: `On this day in ${this.historyYear(bite.year)}: ${bite.text}`
      });
    } catch (error) {
      console.error('Could not send today’s event to Milly:', error);
      this.historyError.set('Could not send this event to Milly. Please try again.');
    }
  }

  async openHistorySource(event: MouseEvent, url: string): Promise<void> {
    if (!this.desktopAvailable) return;
    event.preventDefault();
    try {
      await invoke('history:open-source', { url });
    } catch (error) {
      console.error('Could not open history source:', error);
      this.historyError.set('Could not open the source. Please try again.');
    }
  }

  async loadProfile(): Promise<void> {
    try {
      const store = await load('settings.json', { autoSave: false });
      const savedName = await store.get<unknown>('userName');
      const name =
        typeof savedName === 'string' && savedName.trim()
          ? savedName.trim()
          : 'Sarvesh';
      this.profileName.set(name);
      this.profileNameDraft.set(name);
    } catch (error) {
      console.error('Failed to load the dashboard profile:', error);
    }
  }

  async saveProfileName(): Promise<void> {
    const name = this.profileNameDraft().trim();
    if (!name) {
      this.profileStatus.set('Enter a name to personalize your home page.');
      return;
    }
    try {
      const store = await load('settings.json', { autoSave: false });
      await store.set('userName', name);
      await store.save();
      this.profileName.set(name);
      this.profileStatus.set('Profile name saved.');
    } catch (error) {
      console.error('Failed to save the dashboard profile:', error);
      this.profileStatus.set('Could not save the profile name.');
    }
  }

  async refreshContributions(): Promise<void> {
    const tasks = await this.taskStore.getAllTasks();
    this.completedTasks.set(tasks.filter(task => task.completed).length);
    this.openTasks.set(tasks.filter(task => !task.completed).length);
    await Promise.all(
      tasks
        .filter(task => task.completed && task.completedAt)
        .map(task =>
          this.contributions.recordTask(
            task.id,
            new Date(task.completedAt as string)
          )
        )
    );
    const years = await this.contributions.getRecordedYears();
    this.availableYears.set(years);
    if (years.length > 0 && !years.includes(this.selectedYear())) {
      this.selectedYear.set(years[0]);
    }
    await this.loadHeatmap();
  }

  async selectContributionYear(year: number): Promise<void> {
    if (!this.availableYears().includes(year)) return;
    this.selectedYear.set(year);
    await this.loadHeatmap();
  }

  isMonthStartWeek(cellIndex: number): boolean {
    const weekColumn = Math.floor(cellIndex / 7);
    return this.heatmapMonths().some(month => month.column === weekColumn);
  }

  private async loadHeatmap(): Promise<void> {
    const year = this.selectedYear();
    const daily = await this.contributions.getDailyContributions(year);
    const entries = await this.contributions.getEntries();
    this.focusSessions.set(
      entries.filter(entry => entry.type === 'focus').length
    );
    const todayKey = this.toDateKey(new Date());
    const today = daily.find(day => day.date === todayKey);
    this.todayContributions.set(today?.total ?? 0);
    const byDate = new Map(daily.map(day => [day.date, day]));
    const cells: HeatmapCell[] = [];
    const firstDay = new Date(year, 0, 1);
    const gridStart = new Date(year, 0, 1 - firstDay.getDay());
    const months: HeatmapMonth[] = [];

    for (let month = 0; month < 12; month += 1) {
      const firstOfMonth = new Date(year, month, 1);
      const column = Math.floor(
        (firstOfMonth.getTime() - gridStart.getTime()) / (7 * 86_400_000)
      );
      months.push({
        name: firstOfMonth.toLocaleDateString(undefined, { month: 'short' }),
        column
      });
    }

    for (let index = 0; index < 371; index += 1) {
      const date = new Date(
        gridStart.getFullYear(),
        gridStart.getMonth(),
        gridStart.getDate() + index
      );
      if (date.getFullYear() !== year) {
        cells.push(this.emptyHeatmapCell(true));
        continue;
      }
      const key = this.toDateKey(date);
      const day = byDate.get(key) ?? {
        date: key,
        tasks: 0,
        focusSessions: 0,
        total: 0
      } satisfies DailyContribution;
      cells.push({
        date: key,
        label: `${date.toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric'
        })} — ${day.tasks} task${day.tasks === 1 ? '' : 's'}, ${day.focusSessions} focus session${day.focusSessions === 1 ? '' : 's'}`,
        tasks: day.tasks,
        focusSessions: day.focusSessions,
        total: day.total,
        intensity: this.getIntensity(day.total),
        outside: false
      });
    }

    this.heatmapCells.set(cells);
    this.heatmapMonths.set(months);
    this.activeDays.set(daily.filter(day => day.total > 0).length);
    this.totalContributions.set(
      daily.reduce((total, day) => total + day.total, 0)
    );
  }

  private emptyHeatmapCell(outside: boolean): HeatmapCell {
    return {
      date: '',
      label: '',
      tasks: 0,
      focusSessions: 0,
      total: 0,
      intensity: 0,
      outside
    };
  }

  private getIntensity(total: number): number {
    if (total === 0) return 0;
    if (total <= 1) return 1;
    if (total <= 3) return 2;
    if (total <= 5) return 3;
    return 4;
  }

  private daysInYear(year: number): number {
    return (new Date(year + 1, 0, 1).getTime() - new Date(year, 0, 1).getTime()) / 86_400_000;
  }

  private toDateKey(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  selectTab(tab: DashboardTab): void {
    this.activeTab.set(tab);
    if (tab === 'notes') void this.notesService.refreshExportFiles();
    if (tab === 'home') void this.refreshContributions();
  }

  createNote(): void {
    this.notesService.createNote();
    this.noteError.set(this.notesService.storageError());
    this.noteStatus.set('');
    this.sound.play('noteCreate');
  }

  selectNote(id: string): void {
    this.notesService.selectNote(id);
    this.noteError.set(this.notesService.storageError());
    this.noteStatus.set('');
  }

  updateNoteTitle(id: string, title: string): void {
    this.notesService.updateTitle(id, title);
    this.updateNoteStatus();
  }

  updateNoteContent(id: string, content: string): void {
    this.notesService.updateContent(id, content);
    this.updateNoteStatus();
  }

  deleteActiveNote(): void {
    const note = this.notesService.activeNote();
    if (!note) return;
    this.notesService.deleteNote(note.id);
    this.noteError.set(this.notesService.storageError());
    this.noteStatus.set('Note deleted.');
  }

  setNoteFormat(format: string): void {
    if (format === 'txt' || format === 'md') this.noteFormat.set(format);
  }

  async exportActiveNote(): Promise<void> {
    const note = this.notesService.activeNote();
    if (!note) return;
    this.noteError.set('');
    this.noteStatus.set('');
    try {
      const filePath = await this.notesService.exportTextFile(note);
      this.sound.play('noteSaved');
      this.noteStatus.set(`Saved ${this.getFileLabel(filePath)}.`);
    } catch (error) {
      console.error('Could not export the dashboard note:', error);
      this.noteError.set('Could not save the note file. Please try again.');
    }
  }

  async saveActiveNoteAs(): Promise<void> {
    const note = this.notesService.activeNote();
    if (!note) return;
    this.noteError.set('');
    this.noteStatus.set('');
    try {
      const filePath = await this.notesService.saveAsFile(note, this.noteFormat());
      if (!filePath) return;
      this.sound.play('noteSaved');
      this.noteStatus.set(`Saved ${this.getFileLabel(filePath)}.`);
    } catch (error) {
      console.error('Could not save the dashboard note:', error);
      this.noteError.set('Could not save the note file. Please try again.');
    }
  }

  async changeNoteExportDirectory(): Promise<void> {
    this.noteError.set('');
    this.noteStatus.set('');
    try {
      const directory = await this.notesService.chooseExportDirectory();
      if (directory) this.noteStatus.set('Notes export folder updated.');
    } catch {
      this.noteError.set(this.notesService.exportDirectoryError());
    }
  }

  async resetNoteExportDirectory(): Promise<void> {
    this.noteError.set('');
    this.noteStatus.set('');
    try {
      await this.notesService.resetExportDirectory();
      this.noteStatus.set('Notes export folder reset to the default.');
    } catch {
      this.noteError.set(this.notesService.exportDirectoryError());
    }
  }

  async refreshNoteExportFiles(): Promise<void> {
    await this.notesService.refreshExportFiles();
  }

  async openNoteExportFile(fileName: string): Promise<void> {
    this.noteError.set('');
    try {
      await this.notesService.openExportFile(fileName);
    } catch (error) {
      console.error('Could not open a Notes export file:', error);
      this.noteError.set('Could not open that file. Check that it still exists.');
    }
  }

  async grabClipboard(): Promise<void> {
    this.stashError.set('');
    this.stashStatus.set('');
    try {
      await this.clipboardStash.grabCurrentClipboard();
      this.sound.play('clipboardGrab');
      this.stashStatus.set('Saved to stash.');
    } catch (error) {
      console.error('Could not grab the current clipboard:', error);
      this.stashError.set(
        error instanceof Error ? error.message : 'Could not read the clipboard.'
      );
    }
  }

  async copyClipboardSlot(slot: ClipboardStashSlot): Promise<void> {
    this.stashError.set('');
    this.stashStatus.set('');
    try {
      await this.clipboardStash.copyToClipboard(slot.id);
      this.sound.play('clipboardCopy');
      this.stashStatus.set('Copied to clipboard.');
    } catch (error) {
      console.error('Could not copy the clipboard stash item:', error);
      this.stashError.set(
        error instanceof Error ? error.message : 'Could not copy to the clipboard.'
      );
    }
  }

  toggleClipboardPin(id: string): void {
    this.stashError.set('');
    this.stashStatus.set('');
    try {
      this.clipboardStash.togglePin(id);
    } catch (error) {
      console.error('Could not change the clipboard stash pin:', error);
      this.stashError.set(
        error instanceof Error ? error.message : 'Could not update the clipboard item.'
      );
    }
  }

  removeClipboardSlot(id: string): void {
    this.stashError.set('');
    this.stashStatus.set('');
    try {
      this.clipboardStash.removeSlot(id);
    } catch (error) {
      console.error('Could not remove the clipboard stash item:', error);
      this.stashError.set(
        error instanceof Error ? error.message : 'Could not remove the clipboard item.'
      );
    }
  }

  clearClipboardStash(): void {
    this.stashError.set('');
    this.stashStatus.set('');
    try {
      this.clipboardStash.clearAll();
      this.stashStatus.set('Stash cleared.');
    } catch (error) {
      console.error('Could not clear the clipboard stash:', error);
      this.stashError.set(
        error instanceof Error ? error.message : 'Could not clear the clipboard stash.'
      );
    }
  }

  formatClipboardSavedAt(slot: ClipboardStashSlot): string {
    if (slot.pinned) return 'Pinned';
    const ageMinutes = Math.floor(Math.max(0, Date.now() - slot.savedAt) / 60_000);
    if (ageMinutes < 1) return 'Just now';
    if (ageMinutes < 60) return `${ageMinutes}m ago`;
    const ageHours = Math.floor(ageMinutes / 60);
    if (ageHours < 24) return `${ageHours}h ago`;
    return `${Math.floor(ageHours / 24)}d ago`;
  }

  formatNoteUpdatedAt(note: QuickNote): string {
    const updatedAt = Date.parse(note.updatedAt);
    if (!Number.isFinite(updatedAt)) return '';
    const ageMinutes = Math.floor(Math.max(0, Date.now() - updatedAt) / 60_000);
    if (ageMinutes < 1) return 'Just now';
    if (ageMinutes < 60) return `${ageMinutes}m ago`;
    const ageHours = Math.floor(ageMinutes / 60);
    if (ageHours < 24) return `${ageHours}h ago`;
    return `${Math.floor(ageHours / 24)}d ago`;
  }

  formatExportFileInfo(file: NoteExportFile): string {
    const updatedAt = Date.parse(file.modifiedAt);
    const modified = Number.isFinite(updatedAt) ? new Date(updatedAt).toLocaleString() : '';
    const size = file.size < 1024
      ? `${file.size} B`
      : `${(file.size / 1024).toFixed(1)} KB`;
    return modified ? `${size} · ${modified}` : size;
  }

  private updateNoteStatus(): void {
    const error = this.notesService.storageError();
    this.noteError.set(error);
    this.noteStatus.set(error ? '' : 'Saved');
  }

  private getFileLabel(filePath: string): string {
    return filePath.split(/[\\/]/).pop() || filePath;
  }
}