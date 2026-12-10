import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { emit, invoke } from '../../core/desktop-bridge';
import { NotesService } from '../../core/notes.service';
import { parseQuickCapture } from '../../core/quick-capture';
import { ReminderStoreService } from '../../core/reminder-store.service';
import { SoundService } from '../../core/sound.service';
import { TaskStoreService } from '../../core/task-store.service';

const CLOSE_AFTER_SAVE_MS = 450;

@Component({
  selector: 'app-quick-capture',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bar">
      <input
        #field
        type="text"
        autocomplete="off"
        spellcheck="false"
        placeholder="Quick capture — t: task, n: note, r: reminder (e.g. r: stretch in 15m)"
        aria-label="Quick capture"
        [disabled]="saving()"
        (keydown)="onKeydown($event)"
      />
      @if (status()) {
        <span class="status" role="status">{{ status() }}</span>
      }
    </div>
  `,
  styles: `
    :host { display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; }
    .bar {
      width: calc(100% - 24px);
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 0 18px;
      height: 52px;
      box-sizing: border-box;
      background: var(--bg-panel-solid);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-md);
      box-shadow: var(--shadow-soft);
    }
    input {
      flex: 1;
      min-width: 0;
      background: transparent;
      border: 0;
      outline: 0;
      color: var(--text-primary);
      font: 500 15px var(--font-body);
    }
    input::placeholder { color: var(--text-secondary); }
    .status { color: var(--success); font-size: 13px; white-space: nowrap; }
  `
})
export class QuickCapture implements AfterViewInit {
  private readonly tasks = inject(TaskStoreService);
  private readonly notes = inject(NotesService);
  private readonly reminders = inject(ReminderStoreService);
  private readonly sound = inject(SoundService);
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  readonly saving = signal(false);
  readonly status = signal('');

  ngAfterViewInit(): void {
    void this.sound.init();
    this.field().nativeElement.focus();
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      void this.close();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      void this.save(this.field().nativeElement.value);
    }
  }

  private async save(input: string): Promise<void> {
    const command = parseQuickCapture(input);
    if (!command) {
      await this.close();
      return;
    }

    this.saving.set(true);
    try {
      if (command.kind === 'note') {
        const note = this.notes.createNote();
        this.notes.updateContent(note.id, command.text);
      } else if (command.kind === 'reminder' && command.scheduledAt) {
        await this.reminders.create(command.text, command.scheduledAt.toISOString());
        await emit('reminders-updated');
      } else {
        await this.tasks.createTask({ title: command.text, priority: 'medium' });
        await emit('tasks-updated');
      }
      this.sound.play('taskComplete');
      this.status.set('Saved ✓');
      await new Promise(resolve => setTimeout(resolve, CLOSE_AFTER_SAVE_MS));
    } catch (error) {
      console.error('Quick capture failed:', error);
    }
    await this.close();
  }

  private async close(): Promise<void> {
    try {
      await invoke<void>('quick-capture:close');
    } catch {
      window.close();
    }
  }
}
