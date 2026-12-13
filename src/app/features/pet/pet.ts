import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  inject,
  signal
} from '@angular/core';
import { FormsModule } from '@angular/forms';

import {
  Rive,
  StateMachineInput
} from '@rive-app/canvas';

import {
  emit,
  getCurrentWindow,
  invoke,
  isDesktopRuntime,
  isDndActive,
  listen,
  load,
  LogicalSize,
  PhysicalPosition,
  Store
} from '../../core/desktop-bridge';

import { ReminderSchedulerService } from '../../core/reminder-scheduler.service';
import { analyzeClipboard } from '../../core/clipboard-helper';
import { PocketService } from '../../core/pocket.service';
import type { PocketItem } from '../../core/pocket.service';
import type { ClipboardSuggestion } from '../../core/clipboard-helper';
import { ReminderStoreService } from '../../core/reminder-store.service';
import { Reminder } from '../../shared/reminder.model';
import { TimerService, TimerState } from '../../core/timer.service';
import {
  isPetBodyColor,
  isPetDesignSelection,
  PetStateService
} from '../../core/pet-state.service';
import type { PetDesignId } from '../../core/pet-state.service';
import { PetRulesService } from '../../core/pet-rules.service';
import { DialogueService } from '../../core/dialogue.service';
import { SoundService } from '../../core/sound.service';
import { ClipboardStashService } from '../../core/clipboard-stash.service';
import { ClipboardQrService } from '../../core/clipboard-qr.service';
import type { ClipboardStashSlot } from '../../core/clipboard-stash.service';
import { NotesService } from '../../core/notes.service';
import type { QuickNote } from '../../core/notes.service';
import { SpeechService, splitSpeechText } from '../../core/speech.service';
import type { SpeechModel } from '../../core/speech.service';
import { NewsService } from '../../core/news.service';
import type { NewsArticle } from '../../core/news.service';
import { MotivationalQuoteService } from '../../core/motivational-quote.service';
import { MotivationalStoryService } from '../../core/motivational-story.service';
import { TaskStoreService } from '../../core/task-store.service';
import { CalendarStoreService } from '../../core/calendar-store.service';
import {
  ActiveHealthHabit,
  HealthHabitService,
  HealthHabitTrigger
} from '../../core/health-habit.service';
import { ActivityTrackerService } from '../../core/activity-tracker.service';
import { Task } from '../../shared/task.model';

type PetSize = 'small' | 'medium' | 'large';
type QuickActionCommand =
  | { action: 'start-timer'; duration: number; label: string }
  | {
      action: 'timer-control';
      control: 'start' | 'pause' | 'resume' | 'reset' | 'pause-all' | 'reset-all';
      timerId?: string;
    }
  | { action: 'motivate'; content: 'quote' | 'story' }
  | { action: 'motivation-replay' }
  | { action: 'motivation-save' }
  | { action: 'task-top' }
  | { action: 'read-out'; category: 'tasks' | 'timers' | 'reminders' | 'agenda' | 'news' }
  | { action: 'news-article'; article: NewsArticle }
  | { action: 'history-bite'; text: string }
  | { action: 'speech-mute'; muted: boolean }
  | { action: 'reminder-added'; title: string };

interface SpeechQueueItem {
  message: string;
  sentences: string[];
  sentenceIndex: number;
  navigationVersion: number;
  fallbackDurationMs: number;
  generation: number;
  expandBubble?: boolean;
  model?: SpeechModel;
  onPlaybackStart?: () => void;
  onUnavailable?: () => void;
  onFailure?: (error: unknown) => void;
  onCancelled?: () => void;
  resolve: () => void;
}

type QuickWheelActionId =
  | 'timer'
  | 'tasks'
  | 'read-out'
  | 'dashboard'
  | 'reminder'
  | 'motivation'
  | 'clipboard-stash'
  | 'notes';

type QuickWheelSubActionId =
  | 'timer-25'
  | 'timer-5'
  | 'timer-50'
  | 'timer-custom'
  | 'timer-controls'
  | 'task-add'
  | 'task-complete'
  | 'task-manage'
  | 'task-top'
  | 'task-list'
  | 'read-tasks'
  | 'read-timers'
  | 'read-reminders'
  | 'read-agenda'
  | 'read-news'
  | 'news-feed'
  | 'speech-mute'
  | 'reminder-create'
  | 'motivation-quote'
  | 'motivation-story'
  | 'motivation-next-quote'
  | 'motivation-replay'
  | 'motivation-save';

interface QuickWheelSubAction {
  id: QuickWheelSubActionId;
  label: string;
}

interface QuickWheelAction {
  id: QuickWheelActionId;
  label: string;
  shortLabel: string;
  hint: string;
  icon: string;
  subActions: QuickWheelSubAction[];
}

function splitIntoSentences(message: string): string[] {
  return splitSpeechText(message);
}

const SIZE_MAP: Record<PetSize, number> = {
  small: 150,
  medium: 250,
  large: 350
};

const QUICK_ACTION_DIAMETER = Math.round(SIZE_MAP.medium * 0.88);

const READ_OUT_POSITIONS = [
  'top:0;right:auto;bottom:auto;left:50%;transform:translateX(-50%)',
  'top:20%;right:0;bottom:auto;left:auto;transform:translateY(-50%)',
  'top:50%;right:0;bottom:auto;left:auto;transform:translateY(-50%)',
  'top:80%;right:0;bottom:auto;left:auto;transform:translateY(-50%)',
  'top:auto;right:auto;bottom:0;left:50%;transform:translateX(-50%)',
  'top:75%;right:auto;bottom:auto;left:0;transform:translateY(-50%)',
  'top:25%;right:auto;bottom:auto;left:0;transform:translateY(-50%)'
];

const QUICK_WHEEL_ACTIONS: QuickWheelAction[] = [
  {
    id: 'timer',
    label: 'Start timer',
    shortLabel: 'Timer',
    hint: 'Choose a preset, custom time, or timer control',
    icon: '⏱',
    subActions: [
      { id: 'timer-25', label: '25 min' },
      { id: 'timer-5', label: '5 min' },
      { id: 'timer-50', label: '50 min' },
      { id: 'timer-custom', label: 'Custom' },
      { id: 'timer-controls', label: 'Timer controls' }
    ]
  },
  {
    id: 'tasks',
    label: 'Tasks',
    shortLabel: 'Tasks',
    hint: 'Add, finish, clear done, or focus a task',
    icon: '✓',
    subActions: [
      { id: 'task-add', label: 'Add Task' },
      { id: 'task-complete', label: 'Complete Task' },
      { id: 'task-manage', label: 'Delete / clear done' },
      { id: 'task-top', label: "Today's top task" },
      { id: 'task-list', label: 'Open task list' }
    ]
  },
  {
    id: 'read-out',
    label: 'Read out',
    shortLabel: 'Read out',
    hint: 'Hear tasks, timers, reminders, news, or today’s agenda',
    icon: '◉',
    subActions: [
      { id: 'read-tasks', label: 'Tasks' },
      { id: 'read-timers', label: 'Timers' },
      { id: 'read-reminders', label: 'Reminders' },
      { id: 'read-agenda', label: "Today's agenda" },
      { id: 'speech-mute', label: 'Mute voice' },
      { id: 'read-news', label: 'Tell News' },
      { id: 'news-feed', label: 'News Feed' }
    ]
  },
  { id: 'dashboard', label: 'Dashboard', shortLabel: 'Dashboard', hint: 'Open your dashboard', icon: '▦', subActions: [] },
  {
    id: 'reminder',
    label: 'Add reminder',
    shortLabel: 'Reminder',
    hint: 'Create a reminder',
    icon: '🔔',
    subActions: [{ id: 'reminder-create', label: 'Create' }]
  },
  {
    id: 'motivation',
    label: 'Motivation',
    shortLabel: 'Motivate',
    hint: 'Hear, replay, or save a quote or story',
    icon: '✦',
    subActions: [
      { id: 'motivation-quote', label: 'Quote' },
      { id: 'motivation-story', label: 'Story' },
      { id: 'motivation-next-quote', label: 'Next quote' },
      { id: 'motivation-replay', label: 'Replay last' },
      { id: 'motivation-save', label: 'Save last to Notes' }
    ]
  },
  {
    id: 'clipboard-stash',
    label: 'Quick Stash',
    shortLabel: 'Stash',
    hint: 'Save and copy snippets',
    icon: '▤',
    subActions: []
  },
  {
    id: 'notes',
    label: 'Quick Notes',
    shortLabel: 'Notes',
    hint: 'Write and export a note',
    icon: '✎',
    subActions: []
  }
];

const SPEECH_BUBBLE_SYNC_DELAY_MS = 180;
@Component({
  selector: 'app-pet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [FormsModule],
  templateUrl: './pet.html',
  styleUrls: ['./pet.css', './pet-notes.css', './health-banner.css']
})
export class Pet implements OnInit, OnDestroy {

  private readonly timerService = inject(TimerService);

  private readonly reminderScheduler = inject(ReminderSchedulerService);

  private readonly reminderStore = inject(ReminderStoreService);

  private readonly calendarStore = inject(CalendarStoreService);

  private readonly petState = inject(PetStateService);

  private readonly petRules = inject(PetRulesService);

  private readonly dialogue = inject(DialogueService);

  private readonly sound = inject(SoundService);

  readonly clipboardStash = inject(ClipboardStashService);
  private readonly clipboardQr = inject(ClipboardQrService);
  readonly pocket = inject(PocketService);
  readonly pocketOpen = signal(false);
  readonly pocketDragOver = signal(false);
  private pocketHideTimeout?: ReturnType<typeof setTimeout>;
  private unlistenPocketToggle?: () => void;
  private unlistenOcr?: () => void;
  private grabbingImageText = false;

  readonly notesService = inject(NotesService);

  readonly speech = inject(SpeechService);

  readonly news = inject(NewsService);

  readonly readOutPositions = READ_OUT_POSITIONS;

  private readonly motivationalQuotes = inject(MotivationalQuoteService);

  private readonly motivationalStories = inject(MotivationalStoryService);

  private readonly taskStore = inject(TaskStoreService);

  readonly health = inject(HealthHabitService);
  private readonly activityTracker = inject(ActivityTrackerService);
  private lastNudgeMessage = '';

  private readonly isDesktopShell =
    isDesktopRuntime();

  readonly quickActionsOverlay =
    this.isDesktopShell &&
    globalThis.location.hash.replace(/^#\/?/, '').split('?')[0] === 'quick-actions';

  readonly transparencyTestMode =
    new URLSearchParams(globalThis.location.search).get('transparencyTest') === '1';

  private windowDragging = false;

  private mouseEventsIgnored = false;

  private readonly speechQueue: SpeechQueueItem[] = [];

  private activeSpeechItem?: SpeechQueueItem;

  private speechProgressTimeout?: ReturnType<typeof setTimeout>;

  private processingSpeechQueue = false;

  private speechQueueGeneration = 0;

  private speechRequestMade = false;

  private lastClickSpeechAt = 0;

  private quickStashCopiedTimeout?: ReturnType<typeof setTimeout>;

  private startupGreeting?: Promise<void>;

  private petFocused = false;

  private riveLoaded = false;
  private backgroundRemovalFrame?: number;
  private unlistenGlobalCursor?: () => void;
  private unlistenClipboard?: () => void;
  private unlistenClipboardImage?: () => void;
  private clipboardEventVersion = 0;
  private clipboardPromptTimeout?: ReturnType<typeof setTimeout>;
  private clipboardPillTimeout?: ReturnType<typeof setTimeout>;
  readonly clipboardSuggestion = signal<ClipboardSuggestion | null>(null);

  @ViewChild('petCanvas', { static: true })
  canvasRef!: ElementRef<HTMLCanvasElement>;

  @ViewChild('petDisplayCanvas', { static: true })
  displayCanvasRef!: ElementRef<HTMLCanvasElement>;

  @ViewChild('quickActionWheel')
  quickActionWheelRef?: ElementRef<HTMLDivElement>;

  quickActionsVisible = signal(false);

  quickStashMode = signal(false);

  quickNotesMode = signal(false);

  quickNoteFormat = signal<'txt' | 'md'>('txt');

  quickNotesError = signal('');

  quickNotesStatus = signal('');

  quickStashCopiedId = signal<string | null>(null);

  quickStashError = signal('');

  quickStashStatus = signal('');

  readonly quickWheelActions = QUICK_WHEEL_ACTIONS;

  activeQuickActionIndex = signal<number | null>(null);

  selectedAction = signal<QuickWheelAction | null>(null);

  get activeQuickAction(): QuickWheelAction | undefined {
    const index = this.activeQuickActionIndex();
    return index === null ? undefined : this.quickWheelActions[index];
  }

  get hasCompletedQuickTasks(): boolean {
    return this.quickTasks().some(task => task.completed);
  }

  get quickWheelBaseVisible(): boolean {
    return !this.quickTimerMode() &&
      !this.quickReminderMode() &&
      !this.quickReadOutMode() &&
      !this.quickMotivationMode() &&
      !this.quickTaskMode() &&
      !this.quickStashMode() &&
      !this.quickNotesMode();
  }

  quickTimerMode = signal(false);

  quickReminderMode = signal(false);

  quickReadOutMode = signal(false);

  quickMotivationMode = signal(false);

  quickTimerLabelMode = signal(false);

  quickCustomTimerMode = signal(false);

  quickTaskMode = signal(false);

  quickTaskAddMode = signal(false);

  quickTaskCompleteMode = signal(false);

  quickTaskDeleteMode = signal(false);

  quickTaskConfirmClear = signal(false);

  quickTimerControlsMode = signal(false);

  quickTimerConfirmReset = signal(false);

  quickTimers = signal<TimerState[]>([]);

  quickTimerStatesLoaded = signal(false);

  quickTimerMinutes = 25;

  quickTimerLabel = '';

  quickTimerError = signal('');

  quickReminderTitle = '';

  quickReminderDateTime = '';

  quickReminderError = signal('');

  quickTaskTitle = '';

  quickTasks = signal<Task[]>([]);

  quickTaskError = signal('');

  quickActionError = signal('');

  readonly quickActionDiameter = QUICK_ACTION_DIAMETER;

  quickActionPosition = signal({ x: 50, y: 50 });

  private lastMotivationalContent: { title: string; text: string } | null = null;

  /*
   * =========================================================
   * RIVE
   * =========================================================
   */

  private rive?: Rive;

  private dizzyTrigger?: StateMachineInput;


  /*
   * =========================================================
   * DRAGGING
   * =========================================================
   */

  private mouseDownPos: {
    x: number;
    y: number;
  } | null = null;

  private readonly DRAG_THRESHOLD = 4;


  /*
   * =========================================================
   * POSITION PERSISTENCE
   * =========================================================
   */

  private store?: Store;

  private unlistenMoved?: () => void;

  private unlistenSizeChanged?: () => void;

  private unlistenTaskComplete?: () => void;

  private unlistenTimerCommand?: () => void;

  private unlistenTimerRequestState?: () => void;

  private unlistenQuickTimerTick?: () => void;

  private quickTimerLoadTimeout?: ReturnType<typeof setTimeout>;

  private unlistenSoundsToggled?: () => void;

  private unlistenPetBodyColorChanged?: () => void;

  private unlistenPetBodyDesignsChanged?: () => void;

  private unlistenPetFocus?: () => void;

  private unlistenQuickActionCommand?: () => void;


  /*
   * =========================================================
   * PET SIZE
   * =========================================================
   */

  currentSize: PetSize = 'medium';
  petCanvasSize = signal(SIZE_MAP.medium);
  petDesigns = signal<PetDesignId[]>([]);


  /*
   * =========================================================
   * SPEECH BUBBLE
   * =========================================================
   */

  bubbleMessage = signal('');

  bubbleVisible = signal(false);

  speechBubbleMinimized = signal(true);

  speechSentences = signal<string[]>([]);

  currentSpeechSentence = signal('');

  activeSpeechSentenceIndex = signal(-1);

  speechPlaybackActive = signal(false);

  private bubbleTimeout?: ReturnType<typeof setTimeout>;

  /*
   * =========================================================
   * INIT
   * =========================================================
   */

  async ngOnInit(): Promise<void> {

    if (this.quickActionsOverlay) {
      await this.sound.init();
      try {
        this.unlistenQuickTimerTick = await listen<TimerState[]>(
          'timer-tick',
          event => {
            if (this.quickTimerLoadTimeout) {
              clearTimeout(this.quickTimerLoadTimeout);
              this.quickTimerLoadTimeout = undefined;
            }
            this.quickTimers.set(event.payload);
            this.quickTimerStatesLoaded.set(true);
          }
        );
      } catch (error) {
        console.error('Could not listen for timer updates:', error);
        this.quickActionError.set('Could not load timer controls. Please try again.');
      }
      this.quickActionsVisible.set(true);
      this.sound.playWheelOpen();
      window.addEventListener('pointerdown', this.onGlobalPointerDown);
      window.addEventListener('keydown', this.onQuickActionsKeyDown);
      setTimeout(() => {
        this.quickActionWheelRef?.nativeElement
          .querySelector<SVGPathElement>('.quick-wheel-slice')
          ?.focus();
      });
      return;
    }

    if (this.isDesktopShell) {
      void listen<{ text: string }>('clipboard-copied', event => {
        this.clipboardEventVersion += 1;
        this.showClipboardPrompt(event.payload.text);
      }).then(unlisten => {
        this.unlistenClipboard = unlisten;
      }).catch(error => console.error('Could not watch for copied text:', error));
      void listen<{ dataUrl: string | null }>('clipboard-image-copied', event => {
        void this.showClipboardQrPrompt(event.payload.dataUrl);
      }).then(unlisten => {
        this.unlistenClipboardImage = unlisten;
      }).catch(error => console.error('Could not watch for copied images:', error));
      void listen('ocr-requested', () => void this.grabImageText()).then(unlisten => {
        this.unlistenOcr = unlisten;
      }).catch(error => console.error('Could not watch for the image text shortcut:', error));
      void listen('pocket-toggle', () => this.togglePocket()).then(unlisten => {
        this.unlistenPocketToggle = unlisten;
      }).catch(error => console.error('Could not watch for the Pocket shortcut:', error));
      window.addEventListener('dragover', this.onPocketDragOver);
      window.addEventListener('dragleave', this.onPocketDragLeave);
      window.addEventListener('drop', this.onPocketDrop);
      this.activityTracker.onDistractionNudge = () => this.onDistractionNudge();
      this.activityTracker.startDistractionWatch();
      this.health.onHabitStarted = habit => this.onHealthHabitStarted(habit);
      this.health.onHabitCompleted = (habit, completed) =>
        this.onHealthHabitCompleted(habit, completed);
      this.health.onMicroBreakFinished = (exercise, completed) => {
        if (!completed) {
          this.petState.resetToIdle();
          this.petRules.setTemporaryOverride(false);
          return;
        }
        this.petState.fireHealthTrigger('triggerCelebrate');
        this.petState.setState('celebrating');
        if (this.health.settings().healthChimesEnabled) this.sound.play('health');
        void this.enqueueSpeech(
          `Your break is over. Nice work with ${exercise.name.toLowerCase()}!`,
          3500
        );
        setTimeout(() => {
          this.petState.resetToIdle();
          this.petRules.setTemporaryOverride(false);
        }, 3500);
      };

      this.unlistenPetFocus = await getCurrentWindow().onFocusChanged(
        ({ payload: focused }) => {
          this.petFocused = focused;
          if (focused) {
            void this.greetOnFirstShow().catch(error => {
              console.error('Failed to prepare Milly’s startup greeting:', error);
            });
          }
        }
      );

      await this.sound.init();
      try {
        await this.health.start();
      } catch (error) {
        console.error('Health reminders could not be started:', error);
      }
      this.unlistenSoundsToggled = await listen<boolean>(
        'sounds-toggled',
        event => this.sound.setEnabled(event.payload)
      );
      this.unlistenPetBodyColorChanged = await listen<unknown>(
        'pet-body-color-changed',
        event => {
          if (!isPetBodyColor(event.payload)) {
            console.error('Received an invalid Milly body color:', event.payload);
            return;
          }
          this.petState.setBodyColor(event.payload);
        }
      );
      this.unlistenPetBodyDesignsChanged = await listen<unknown>(
        'pet-body-designs-changed',
        event => {
          if (!isPetDesignSelection(event.payload)) {
            console.error('Received invalid Milly designs:', event.payload);
            return;
          }
          this.petDesigns.set([...new Set(event.payload)]);
        }
      );
      this.unlistenSizeChanged =
        await listen<PetSize>(
          'pet-size-changed',
          event => {
            this.setPetSize(event.payload);
          }
        );

      this.unlistenTaskComplete =
        await listen<{ title: string }>(
          'task-completed',
          event => {
            console.log('Received task-completed event payload:', event.payload);
            this.onTaskCompleted(event.payload.title).catch(error => {
              console.error('Failed to react to completed task:', error);
            });
          }
        );

      console.log('Pet task-completed listener registered');

      this.timerService.onComplete = (timer: TimerState) => {
        void this.onTimerCompleted(timer);
      };

      this.reminderScheduler.onReminderDue = (reminder: Reminder) => {
        void this.onReminderDue(reminder);
      };
      this.reminderScheduler.start();
      this.petRules.onRuleTriggered = context => {
        this.showBubble(this.dialogue.getMessage(context), 3000);
      };

      this.unlistenTimerCommand = await listen<{
        action: string;
        id?: string;
        label?: string;
        duration?: number;
        seconds?: number;
      }>(
        'timer-command',
        event => {
          const { action, id, label, duration, seconds } = event.payload;
          if (action === 'add' && duration) this.timerService.add(label ?? '', duration);
          if (action === 'quick-start' && duration) {
            this.timerService.quickStart(duration, label ?? 'Focus timer');
          }
          if (action === 'remove' && id) this.timerService.remove(id);
          if (action === 'start' && id) this.timerService.start(id);
          if (action === 'pause' && id) this.timerService.pause(id);
          if (action === 'resume' && id) this.timerService.resume(id);
          if (action === 'adjust' && id && seconds) this.timerService.adjust(id, seconds);
          if (action === 'reset' && id) this.timerService.reset(id);
        }
      );

      this.unlistenTimerRequestState = await listen('timer-request-state', () => {
        void emit('timer-tick', this.timerService.getState());
      });
      this.unlistenQuickActionCommand = await listen<QuickActionCommand>(
        'quick-action-command',
        event => {
          void this.handleQuickActionCommand(event.payload).catch(error => {
            console.error('Failed to handle a Quick Actions command:', error);
          });
        }
      );
    }

    /*
     * ---------------------------------------------------------
     * Rive
     * ---------------------------------------------------------
     */

    if (!this.transparencyTestMode) {
      this.rive = new Rive({

      src: 'assets/pet.riv',

      canvas: this.canvasRef.nativeElement,

      artboard: 'main',

      stateMachines: 'State Machine 1',

      autoplay: true,

      autoBind: true,

      onLoad: () => {

        console.log(
          'Milly Rive loaded successfully'
        );

        this.backgroundRemovalFrame = requestAnimationFrame(
          this.renderPetWithTransparentBackground
        );
        this.rive?.resizeDrawingSurfaceToCanvas();
        this.petState.attach(this.rive!);
        this.petRules.start();
        this.riveLoaded = true;


        const inputs =
          this.rive?.stateMachineInputs(
            'State Machine 1'
          );


        console.log(
          'Milly state machine inputs:',
          inputs
        );


        this.dizzyTrigger =
          inputs?.find(
            input =>
              input.name === 'DizzyTrigger'
          );

        const vm = this.rive?.defaultViewModel() as any;
        console.log('--- Default View Model ---', vm);

        if (vm) {
          console.log('--- View Model name ---', vm.name);
          console.log('--- Property count ---', vm.propertyCount);
          console.log('--- Properties (name + type) ---');
          vm.properties?.forEach((prop: any) => {
            console.log(`  name: "${prop.name}"  type: ${prop.type}`);
          });
        }

        const instance = this.rive?.viewModelInstance;
        if (instance && vm?.properties) {
          console.log('--- Live values on bound instance ---');
          vm.properties.forEach((prop: any) => {
            try {
              let liveValue: any;
              if (prop.type === 'boolean') liveValue = instance.boolean(prop.name)?.value;
              else if (prop.type === 'number') liveValue = instance.number(prop.name)?.value;
              else if (prop.type === 'string') liveValue = instance.string(prop.name)?.value;
              else if (prop.type === 'trigger') liveValue = '(trigger - no value)';
              else if (prop.type === 'enumType') liveValue = instance.enum(prop.name)?.value;
              console.log(`  ${prop.name} (${prop.type}) = ${liveValue}`);
            } catch (error) {
              console.log(`  ${prop.name} (${prop.type}) - couldn't read value`, error);
            }
          });
        }

console.log('--- All enums in file ---', JSON.stringify(this.rive?.enums(), null, 2));

        if (this.dizzyTrigger) {

          console.log(
            'DizzyTrigger found'
          );

        } else {

          console.warn(
            'DizzyTrigger not found'
          );
        }


        /*
         * -----------------------------------------------------
         * GREETING
         * -----------------------------------------------------
         */

        if (this.isDesktopShell) {
          if (this.petFocused) {
            void this.greetOnFirstShow().catch(error => {
              console.error('Failed to prepare Milly’s startup greeting:', error);
            });
          }
        } else {
          this.showBubble(this.dialogue.getMessage('greeting'), 3000);
        }
      },


      onLoadError: (error) => {

        console.error(
          'Milly Rive failed to load:',
          error
        );
      }
      });
    } else {
      console.info('Transparency test mode is active; Rive rendering is disabled.');
    }


    /*
     * ---------------------------------------------------------
     * Mouse / dragging
     * ---------------------------------------------------------
     */

    const canvas =
      this.canvasRef.nativeElement;

    this.unlistenGlobalCursor =
      getCurrentWindow().onGlobalCursorMove(({ x, y }) => {
        const bounds = canvas.getBoundingClientRect();
        if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) {
          this.setMouseEventsIgnored(true);
        }
        const localX = Math.max(1, Math.min(bounds.width - 1, x));
        const localY = Math.max(1, Math.min(bounds.height - 1, y));
        canvas.dispatchEvent(
          new MouseEvent('mousemove', {
            clientX: bounds.left + localX,
            clientY: bounds.top + localY,
            bubbles: false
          })
        );
      });

    canvas.addEventListener(
      'contextmenu',
      this.onContextMenu
    );


    canvas.addEventListener(
      'mousedown',
      this.onMouseDown
    );


    window.addEventListener(
      'mousemove',
      this.onMouseMove
    );


    window.addEventListener(
      'mouseup',
      this.onMouseUp
    );

    window.addEventListener(
      'pointerdown',
      this.onGlobalPointerDown
    );

    window.addEventListener(
      'keydown',
      this.onQuickActionsKeyDown
    );


    /*
     * ---------------------------------------------------------
     * Persistence
     * ---------------------------------------------------------
     */

    if (this.isDesktopShell) {
      this.initPersistence();
    } else {
      console.info('Tauri APIs are unavailable; running in browser preview mode.');
    }
  }


  /*
   * =========================================================
   * SPEECH BUBBLE
   * =========================================================
   */

  private showBubble(
    message: string,
    durationMs: number | null = 2500
  ): void {

    console.log(
      'Showing bubble:',
      message
    );


    this.bubbleMessage.set(message);
    this.bubbleVisible.set(true);


    if (this.bubbleTimeout) {

      clearTimeout(
        this.bubbleTimeout
      );
    }


    if (durationMs !== null) {
      this.bubbleTimeout =
        setTimeout(() => {

          this.hideBubble();

        }, durationMs);
    }
  }


  private hideBubble(expectedMessage?: string): void {
    if (expectedMessage && this.bubbleMessage() !== expectedMessage) {
      return;
    }

    console.log(
      'Hiding bubble'
    );

    this.bubbleVisible.set(false);
    this.bubbleTimeout = undefined;
  }

  private greetOnFirstShow(): Promise<void> {
    if (this.speechRequestMade) return Promise.resolve();
    this.startupGreeting ??= this.loadStartupGreeting();
    return this.startupGreeting;
  }

  private async loadStartupGreeting(): Promise<void> {
    const generation = this.speechQueueGeneration;
    await this.enqueueSpeech(
      "Hi Sarvesh! Good to see you. Let's make today productive!",
      4000,
      false,
      generation
    );
    if (generation !== this.speechQueueGeneration) return;

    try {
      const pendingTasks = (await this.taskStore.getAllTasks()).filter(
        task => !task.completed
      );
      for (const message of this.createStartupGreeting(pendingTasks)) {
        if (generation !== this.speechQueueGeneration) return;
        await this.enqueueSpeech(message, 4000, false, generation);
      }
    } catch (error) {
      console.error('Failed to load pending tasks for Milly’s greeting:', error);
      if (generation === this.speechQueueGeneration) {
        await this.enqueueSpeech("Let's make today productive!", 4000, false, generation);
      }
    }
  }

  private createStartupGreeting(pendingTasks: Task[]): string[] {
    if (pendingTasks.length === 0) {
      return [
        'You have no pending tasks right now. What shall we work on today?'
      ];
    }

    const taskCount = pendingTasks.length;
    const taskLabel = taskCount === 1 ? 'task' : 'tasks';
    let currentMessage = `You have ${taskCount} pending ${taskLabel}.`;
    const messages: string[] = [];

    for (const [index, task] of pendingTasks.entries()) {
      const taskText = `Task ${index + 1}: ${task.title}.`;
      if (taskText.length > 3400) {
        if (currentMessage) {
          messages.push(currentMessage);
          currentMessage = '';
        }
        const prefix = `Task ${index + 1} continued: `;
        let remainingTitle = task.title;
        let firstPart = true;
        while (remainingTitle.length > 0) {
          const partPrefix = firstPart ? `Task ${index + 1}: ` : prefix;
          const partLength = 3400 - partPrefix.length;
          messages.push(`${partPrefix}${remainingTitle.slice(0, partLength)}`);
          remainingTitle = remainingTitle.slice(partLength);
          firstPart = false;
        }
        continue;
      }
      if (!currentMessage) {
        currentMessage = 'More pending tasks.';
      }
      if (currentMessage.length + taskText.length + 1 > 3500) {
        messages.push(currentMessage);
        currentMessage = `More pending tasks. ${taskText}`;
      } else {
        currentMessage += ` ${taskText}`;
      }
    }

    if (currentMessage) {
      messages.push(currentMessage);
    }
    return messages;
  }

  private enqueueSpeech(
    message: string,
    fallbackDurationMs: number,
    throttleClick = false,
    generation = this.speechQueueGeneration,
    options?: {
      expandBubble?: boolean;
      onPlaybackStart?: () => void;
      model?: SpeechModel;
      onUnavailable?: () => void;
      onFailure?: (error: unknown) => void;
      onCancelled?: () => void;
    }
  ): Promise<void> {
    if (generation !== this.speechQueueGeneration) {
      return Promise.resolve();
    }

    if (!this.isDesktopShell) {
      if (options?.expandBubble) this.speechBubbleMinimized.set(false);
      this.showBubble(message, fallbackDurationMs);
      return Promise.resolve();
    }

    const now = Date.now();
    if (throttleClick && now - this.lastClickSpeechAt < 5000) {
      return Promise.resolve();
    }
    if (throttleClick) {
      this.lastClickSpeechAt = now;
    }

    return new Promise(resolve => {
      if (generation !== this.speechQueueGeneration) {
        resolve();
        return;
      }
      this.speechQueue.push({
        message,
        sentences: splitIntoSentences(message),
        sentenceIndex: 0,
        navigationVersion: 0,
        fallbackDurationMs,
        generation,
        ...options,
        resolve
      });
      void this.processSpeechQueue();
    });
  }

  private async processSpeechQueue(): Promise<void> {
    if (this.processingSpeechQueue) {
      return;
    }
    this.processingSpeechQueue = true;

    try {
      while (this.speechQueue.length > 0) {
        const item = this.speechQueue.shift()!;
        if (item.generation !== this.speechQueueGeneration) {
          item.resolve();
          continue;
        }
        this.activeSpeechItem = item;
        this.speechSentences.set(item.sentences);
        this.activeSpeechSentenceIndex.set(-1);
        this.currentSpeechSentence.set('');
        this.speechPlaybackActive.set(false);
        this.speechBubbleMinimized.set(!item.expandBubble);

        let bubbleShown = false;
        let fallbackShown = false;
        let bubbleShowTimeout: ReturnType<typeof setTimeout> | undefined;
        try {
          if (item.generation === this.speechQueueGeneration) {
            const navigationVersion = item.navigationVersion;
            const sentenceIndex = 0;
            const speechText = item.message;
            this.activeSpeechSentenceIndex.set(sentenceIndex);
            this.currentSpeechSentence.set(item.sentences[sentenceIndex]);

            let cancelled = false;
            let playbackUnavailable = false;
            let playbackEnded = false;
            try {
              while (await this.speech.isSpeaking()) {
                await new Promise(resolve => setTimeout(resolve, 250));
              }
              if (item.generation !== this.speechQueueGeneration) break;

              await this.speech.speakAndWait(speechText, {
                onPlaybackStart: () => {
                  this.setSpeakingAnimation(true);
                  bubbleShown = true;
                  this.speechPlaybackActive.set(true);
                  item.onPlaybackStart?.();
                  this.scheduleSpeechProgress(item, sentenceIndex);
                  bubbleShowTimeout = setTimeout(() => {
                    bubbleShowTimeout = undefined;
                    if (!cancelled && !playbackEnded) {
                      this.showBubble(item.message, null);
                    }
                  }, SPEECH_BUBBLE_SYNC_DELAY_MS);
                },
                onPlaybackEnd: () => {
                  this.setSpeakingAnimation(false);
                  playbackEnded = true;
                  this.speechPlaybackActive.set(false);
                  this.clearSpeechProgress();
                  if (item.navigationVersion === navigationVersion) {
                    item.sentenceIndex = item.sentences.length;
                    this.activeSpeechSentenceIndex.set(item.sentenceIndex);
                    this.currentSpeechSentence.set(
                      item.sentences[item.sentenceIndex] ?? ''
                    );
                  }
                  if (bubbleShowTimeout) {
                    clearTimeout(bubbleShowTimeout);
                    bubbleShowTimeout = undefined;
                  }
                },
                onPlaybackUnavailable: () => {
                  item.onUnavailable?.();
                  this.setSpeakingAnimation(false);
                  playbackUnavailable = true;
                  bubbleShown = true;
                  this.speechPlaybackActive.set(false);
                  this.clearSpeechProgress();
                  this.showBubble(item.message, item.fallbackDurationMs);
                },
                onPlaybackCancelled: () => {
                  this.setSpeakingAnimation(false);
                  cancelled = true;
                  this.speechPlaybackActive.set(false);
                  this.clearSpeechProgress();
                  if (bubbleShowTimeout) {
                    clearTimeout(bubbleShowTimeout);
                    bubbleShowTimeout = undefined;
                  }
                  if (item.navigationVersion === navigationVersion) {
                    this.hideBubble(item.message);
                  }
                }
              }, item.model);
            } catch (error) {
              console.error('Failed to speak a pet interaction:', error);
              item.onFailure?.(error);
              this.setSpeakingAnimation(false);
              this.speechPlaybackActive.set(false);
              this.showBubble(item.message, item.fallbackDurationMs);
              fallbackShown = true;
              break;
            } finally {
              if (bubbleShowTimeout) {
                clearTimeout(bubbleShowTimeout);
                bubbleShowTimeout = undefined;
              }
            }

            if (item.generation !== this.speechQueueGeneration) break;
            if (playbackUnavailable) {
              fallbackShown = true;
              break;
            }
            if (cancelled) {
              if (item.navigationVersion !== navigationVersion) continue;
              item.onCancelled?.();
              const remaining = this.speechQueue.splice(0);
              for (const queuedItem of remaining) {
                queuedItem.resolve();
              }
              break;
            }
            item.sentenceIndex = item.sentences.length;
          }
        } finally {
          this.setSpeakingAnimation(false);
          this.clearSpeechProgress();
          if (bubbleShowTimeout) {
            clearTimeout(bubbleShowTimeout);
          }
          if (
            item.generation === this.speechQueueGeneration &&
            bubbleShown &&
            !fallbackShown
          ) {
            this.hideBubble(item.message);
          }
          if (this.activeSpeechItem === item) {
            this.activeSpeechItem = undefined;
            this.speechPlaybackActive.set(false);
            this.speechSentences.set([]);
            this.currentSpeechSentence.set('');
            this.activeSpeechSentenceIndex.set(-1);
          }
          item.resolve();
        }
      }
    } finally {
      this.processingSpeechQueue = false;
    }
  }

  private setSpeakingAnimation(active: boolean): void {
    if (active) {
      if (this.petState.getState() === 'idle') {
        this.petState.setState('talking');
      }
      return;
    }

    if (this.petState.getState() === 'talking') {
      this.petState.resetToIdle();
    }
  }

  /*
   * =========================================================
   * POSITION + SIZE PERSISTENCE
   * =========================================================
   */

  private async initPersistence(): Promise<void> {

    try {

      console.log(
        'Starting persistence...'
      );


      this.store =
        await load(
          'settings.json',
          {
            autoSave: false
          }
        );


      console.log(
        'Store loaded successfully'
      );

      const savedBodyColor = await this.store.get<unknown>('millyBodyColor');
      if (isPetBodyColor(savedBodyColor)) {
        this.petState.setBodyColor(savedBodyColor);
      } else if (savedBodyColor !== undefined) {
        console.warn('Ignoring an invalid saved Milly body color:', savedBodyColor);
      }

      const savedDesigns = await this.store.get<unknown>('millyBodyDesigns');
      if (isPetDesignSelection(savedDesigns)) {
        this.petDesigns.set([...new Set(savedDesigns)]);
      } else if (savedDesigns !== undefined) {
        console.warn('Ignoring invalid saved Milly designs:', savedDesigns);
      }


      const win =
        getCurrentWindow();


      const savedAlwaysOnTop =
        await this.store.get<boolean>('alwaysOnTop');


      await win.setAlwaysOnTop(
        savedAlwaysOnTop ?? true
      );


      /*
       * -------------------------------------------------------
       * RESTORE POSITION
       * -------------------------------------------------------
       */

      const savedPosition =
        await this.store.get<{
          x: number;
          y: number;
        }>('petPosition');


      console.log(
        'Saved position:',
        savedPosition
      );


      if (savedPosition) {

        await win.setPosition(
          new PhysicalPosition(
            savedPosition.x,
            savedPosition.y
          )
        );

        console.log(
          'Position restored'
        );
      }


      /*
       * -------------------------------------------------------
       * RESTORE SIZE
       * -------------------------------------------------------
       */

      const savedSize =
        await this.store.get<PetSize>(
          'petSize'
        );

      console.log(
        'Saved size:',
        savedSize
      );


      if (savedSize) {

        /*
         * Apply without creating another
         * persistence operation.
         */

        this.applyPetSize(
          savedSize
        );
      }


      /*
       * -------------------------------------------------------
       * SAVE POSITION ON MOVE
       * -------------------------------------------------------
       */

      this.unlistenMoved =
        await win.onMoved(
          async ({ payload: position }) => {

            try {

              await this.store?.set(
                'petPosition',
                {
                  x: position.x,
                  y: position.y
                }
              );


              await this.store?.save();


              console.log(
                'Position saved:',
                position
              );

            } catch (error) {

              console.error(
                'Failed to save position:',
                error
              );
            }
          }
        );


      /*
       * -------------------------------------------------------
       * SAVE ON CLOSE
       * -------------------------------------------------------
       */

      await win.onCloseRequested(
        async () => {

          try {

            await this.store?.save();

            console.log(
              'Store saved before close'
            );

          } catch (error) {

            console.error(
              'Failed to save before close:',
              error
            );
          }
        }
      );


      console.log(
        'Persistence initialized'
      );

    } catch (error) {

      console.error(
        'Failed to initialize persistence:',
        error
      );
    }
  }


  /*
   * =========================================================
   * SET PET SIZE
   * =========================================================
   */

  async setPetSize(
    size: PetSize
  ): Promise<void> {

    console.log(
      'Changing Milly size to:',
      size
    );


    this.currentSize = size;


    this.applyPetSize(
      size
    );


    /*
     * Persist size
     */

    if (!this.store) {

      console.warn(
        'Store not available yet'
      );

      return;
    }


    try {

      await this.store.set(
        'petSize',
        size
      );


      await this.store.save();


      console.log(
        'Pet size saved:',
        size
      );

    } catch (error) {

      console.error(
        'Failed to save pet size:',
        error
      );
    }
  }


  /*
   * =========================================================
   * APPLY PET SIZE
   * =========================================================
   */

  private applyPetSize(
    size: PetSize
  ): void {

    const px =
      SIZE_MAP[size];

    this.currentSize =
      size;
    this.petCanvasSize.set(px);


    const canvases = [
      this.canvasRef.nativeElement,
      this.displayCanvasRef.nativeElement
    ];

    for (const canvas of canvases) {
      canvas.style.width = `${px}px`;
      canvas.style.height = `${px}px`;
      canvas.width = px;
      canvas.height = px;
    }

    if (this.isDesktopShell) {
      void getCurrentWindow()
        .setSize(new LogicalSize(px, px))
        .catch(error => {
          console.error('Failed to resize pet window:', error);
        });
    }

    this.rive?.resizeDrawingSurfaceToCanvas();


    console.log(
      `Milly avatar resized to ${px}x${px}`
    );
  }

  /*
   * =========================================================
   * MOUSE DOWN
   * =========================================================
   */

  private onMouseDown = (
    event: MouseEvent
  ): void => {

    if (event.button !== 0) {
      if (this.windowDragging) {
        this.windowDragging = false;
        void getCurrentWindow().stopDragging().catch(error => {
          console.error('Failed to stop window dragging:', error);
        });
      }
      this.mouseDownPos = null;
      return;
    }

    if (this.quickActionsVisible()) {
      this.closeQuickActions();
    }

    this.mouseDownPos = {
      x: event.clientX,
      y: event.clientY
    };
  };

  private onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    this.mouseDownPos = null;
    this.openQuickActionsAt(event.clientX, event.clientY);
  };

  private openQuickActionsAt(
    clientX: number,
    clientY: number,
    centerOnPet = false
  ): void {
    if (this.isDesktopShell && !this.quickActionsOverlay) {
      void invoke('quick-actions:open', { centerOnPet }).catch(error => {
        console.error('Failed to open Quick Actions:', error);
        this.showBubble('I could not open Quick Actions. Please try again.', 3000);
      });
      return;
    }

    const canvas = this.canvasRef.nativeElement;
    const rect = canvas.getBoundingClientRect();
    const width = rect.width || canvas.clientWidth || canvas.width;
    const height = rect.height || canvas.clientHeight || canvas.height;
    const x = width > 0 ? ((clientX - rect.left) / width) * 100 : 50;
    const y = height > 0 ? ((clientY - rect.top) / height) * 100 : 50;

    this.quickTaskMode.set(false);
    this.quickTaskAddMode.set(false);
    this.quickTaskCompleteMode.set(false);
    this.quickTaskDeleteMode.set(false);
    this.quickTaskConfirmClear.set(false);
    this.quickTimerControlsMode.set(false);
    this.quickTimerConfirmReset.set(false);
    this.quickStashMode.set(false);
    this.quickNotesMode.set(false);
    this.quickTimerMode.set(false);
    this.quickReminderMode.set(false);
    this.quickReadOutMode.set(false);
    this.quickMotivationMode.set(false);
    this.quickTimerLabelMode.set(false);
    this.quickCustomTimerMode.set(false);
    this.quickTaskTitle = '';
    this.quickTimerError.set('');
    this.quickReminderTitle = '';
    this.quickReminderError.set('');
    this.quickActionError.set('');
    this.quickActionPosition.set({ x, y });
    this.quickActionsVisible.set(true);
    this.selectedAction.set(null);
    this.activeQuickActionIndex.set(null);
    this.sound.playWheelOpen();
    setTimeout(() => {
      this.quickActionWheelRef?.nativeElement
        .querySelector<SVGPathElement>('.quick-wheel-slice')
        ?.focus();
    });
  }

  closeQuickActions(): void {
    const wasVisible = this.quickActionsVisible();
    const closeOverlay = this.quickActionsOverlay && this.quickActionsVisible();
    this.quickActionsVisible.set(false);
    this.quickStashMode.set(false);
    this.quickNotesMode.set(false);
    this.selectedAction.set(null);
    this.activeQuickActionIndex.set(null);
    if (wasVisible) this.sound.playWheelClose();
    this.quickTimerMode.set(false);
    this.quickReminderMode.set(false);
    this.quickReadOutMode.set(false);
    this.quickMotivationMode.set(false);
    this.quickTimerLabelMode.set(false);
    this.quickCustomTimerMode.set(false);
    this.quickTaskMode.set(false);
    this.quickTaskAddMode.set(false);
    this.quickTaskCompleteMode.set(false);
    this.quickTaskDeleteMode.set(false);
    this.quickTaskConfirmClear.set(false);
    this.quickTimerControlsMode.set(false);
    this.quickTimerConfirmReset.set(false);
    this.quickStashError.set('');
    this.quickStashStatus.set('');
    this.quickStashCopiedId.set(null);
    this.quickNotesError.set('');
    this.quickNotesStatus.set('');
    this.quickTaskTitle = '';
    this.quickTaskError.set('');
    this.quickTimerError.set('');
    this.quickReminderTitle = '';
    this.quickReminderError.set('');
    this.quickActionError.set('');
    if (closeOverlay) {
      void invoke('quick-actions:close').catch(error => {
        console.error('Failed to close Quick Actions:', error);
      });
    }
  }

  quickWheelSlicePath(index: number): string {
    const center = 110;
    const outerRadius = 106;
    const innerRadius = 42;
    const sliceAngle = 360 / this.quickWheelActions.length;
    const startAngle = -90 + index * sliceAngle + 1.5;
    const endAngle = -90 + (index + 1) * sliceAngle - 1.5;
    const outerStart = this.quickWheelPoint(center, outerRadius, startAngle);
    const outerEnd = this.quickWheelPoint(center, outerRadius, endAngle);
    const innerEnd = this.quickWheelPoint(center, innerRadius, endAngle);
    const innerStart = this.quickWheelPoint(center, innerRadius, startAngle);

    return [
      `M ${outerStart.x} ${outerStart.y}`,
      `A ${outerRadius} ${outerRadius} 0 0 1 ${outerEnd.x} ${outerEnd.y}`,
      `L ${innerEnd.x} ${innerEnd.y}`,
      `A ${innerRadius} ${innerRadius} 0 0 0 ${innerStart.x} ${innerStart.y}`,
      'Z'
    ].join(' ');
  }

  quickWheelLabelPoint(index: number, radius: number): { x: number; y: number } {
    const sliceAngle = 360 / this.quickWheelActions.length;
    return this.quickWheelPoint(110, radius, -90 + (index + 0.5) * sliceAngle);
  }

  setActiveQuickAction(index: number): void {
    if (this.activeQuickActionIndex() === index) return;
    this.activeQuickActionIndex.set(index);
    this.sound.playHoverTick();
  }

  onQuickWheelMouseMove(event: MouseEvent): void {
    const svg = this.quickActionWheelRef?.nativeElement
      .querySelector<SVGSVGElement>('.quick-wheel');
    const bounds = svg?.getBoundingClientRect();
    if (!bounds || bounds.width === 0 || bounds.height === 0) return;

    const x = (event.clientX - bounds.left) * 220 / bounds.width - 110;
    const y = (event.clientY - bounds.top) * 220 / bounds.height - 110;
    if (Math.hypot(x, y) < 42) this.activeQuickActionIndex.set(null);
  }

  onQuickWheelKeydown(event: KeyboardEvent, index: number): void {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    void this.activateQuickAction(index);
  }

  async activateQuickAction(index: number): Promise<void> {
    const action = this.quickWheelActions[index];
    if (!action) return;

    this.sound.playWheelConfirm();
    this.activeQuickActionIndex.set(null);
    if (action.id === 'dashboard') {
      await this.openDashboardFromWheel();
      return;
    }
    if (action.id === 'clipboard-stash') {
      this.quickStashMode.set(true);
      this.quickStashError.set(this.clipboardStash.loadError());
      this.quickStashStatus.set('');
      this.quickStashCopiedId.set(null);
      setTimeout(() => {
        this.quickActionWheelRef?.nativeElement
          .querySelector<HTMLButtonElement>('.quick-stash-grab')
          ?.focus();
      });
      return;
    }
    if (action.id === 'notes') {
      this.quickNotesMode.set(true);
      this.quickNotesError.set(this.notesService.storageError());
      this.quickNotesStatus.set('');
      setTimeout(() => {
        this.quickActionWheelRef?.nativeElement
          .querySelector<HTMLButtonElement>(
            this.notesService.activeNote() ? '.quick-note-editor' : '.quick-note-new'
          )
          ?.focus();
      });
      return;
    }
    this.selectedAction.set(action);
    setTimeout(() => {
      this.quickActionWheelRef?.nativeElement
        .querySelector<HTMLButtonElement>('.quick-wheel-sub-action')
        ?.focus();
    });
  }

  async runQuickWheelSubAction(index: number): Promise<void> {
    const action = this.selectedAction();
    const subAction = action?.subActions[index];
    if (!action || !subAction) return;

    this.sound.playWheelConfirm();
    switch (subAction.id) {
      case 'timer-25':
      case 'timer-5':
      case 'timer-50':
        this.openQuickTimerOptions();
        this.selectQuickTimer(
          subAction.id === 'timer-25' ? 25 : subAction.id === 'timer-50' ? 50 : 5
        );
        this.selectedAction.set(null);
        break;
      case 'timer-custom':
        this.openQuickTimerOptions();
        this.beginCustomQuickTimer();
        this.selectedAction.set(null);
        break;
      case 'timer-controls':
        this.openQuickTimerOptions();
        this.quickTimerControlsMode.set(true);
        this.selectedAction.set(null);
        await this.loadQuickTimers();
        break;
      case 'task-add':
        await this.beginQuickTask();
        if (this.quickTaskMode()) {
          this.openQuickAddTask();
          this.selectedAction.set(null);
        }
        break;
      case 'task-complete':
        await this.beginQuickTask();
        if (this.quickTaskMode()) {
          this.quickTaskAddMode.set(false);
          this.quickTaskCompleteMode.set(true);
          this.selectedAction.set(null);
        }
        break;
      case 'task-manage':
        await this.beginQuickTask();
        if (this.quickTaskMode()) {
          this.quickTaskDeleteMode.set(true);
          this.selectedAction.set(null);
        }
        break;
      case 'task-top':
        this.selectedAction.set(null);
        await this.readTopTask();
        break;
      case 'task-list':
        this.selectedAction.set(null);
        await this.openDashboardFromWheel();
        break;
      case 'read-tasks':
        this.selectedAction.set(null);
        await this.readOutTasks();
        break;
      case 'read-timers':
        this.selectedAction.set(null);
        await this.readOutTimers();
        break;
      case 'read-reminders':
        this.selectedAction.set(null);
        await this.readOutReminders();
        break;
      case 'read-agenda':
        this.selectedAction.set(null);
        await this.readOutAgenda();
        break;
      case 'read-news':
        this.selectedAction.set(null);
        await this.readOutNews();
        break;
      case 'news-feed':
        this.selectedAction.set(null);
        await this.openNewsFeed();
        break;
      case 'speech-mute':
        this.selectedAction.set(null);
        await this.toggleSpeechMute();
        break;
      case 'reminder-create':
        this.openQuickReminderForm();
        this.selectedAction.set(null);
        break;
      case 'motivation-quote':
        this.selectedAction.set(null);
        await this.selectMotivationalQuote();
        break;
      case 'motivation-story':
        this.selectedAction.set(null);
        await this.selectInterestingStory();
        break;
      case 'motivation-next-quote':
        this.selectedAction.set(null);
        await this.selectMotivationalQuote();
        break;
      case 'motivation-replay':
        this.selectedAction.set(null);
        await this.replayMotivationalContent();
        break;
      case 'motivation-save':
        this.selectedAction.set(null);
        await this.saveMotivationalContent();
        break;
    }
  }

  goBackToWheel(): void {
    this.sound.playWheelClose();
    this.selectedAction.set(null);
    this.activeQuickActionIndex.set(null);
    this.quickTimerMode.set(false);
    this.quickReminderMode.set(false);
    this.quickReadOutMode.set(false);
    this.quickMotivationMode.set(false);
    this.quickTimerLabelMode.set(false);
    this.quickCustomTimerMode.set(false);
    this.quickTaskMode.set(false);
    this.quickTaskAddMode.set(false);
    this.quickTaskCompleteMode.set(false);
    this.quickTaskDeleteMode.set(false);
    this.quickTaskConfirmClear.set(false);
    this.quickTimerControlsMode.set(false);
    this.quickTimerConfirmReset.set(false);
    this.quickStashMode.set(false);
    this.quickNotesMode.set(false);
    this.quickTaskError.set('');
    this.quickTimerError.set('');
    this.quickReminderError.set('');
    this.quickActionError.set('');
    setTimeout(() => {
      this.quickActionWheelRef?.nativeElement
        .querySelector<SVGPathElement>('.quick-wheel-slice')
        ?.focus();
    });
  }

  async grabClipboard(): Promise<void> {
    this.quickStashError.set('');
    this.quickStashStatus.set('');
    try {
      await this.clipboardStash.grabCurrentClipboard();
      this.sound.play('clipboardGrab');
      this.quickStashStatus.set('Saved to stash.');
    } catch (error) {
      console.error('Could not grab the current clipboard:', error);
      this.quickStashError.set(
        error instanceof Error ? error.message : 'Could not read the clipboard.'
      );
    }
  }

  async grabImageText(): Promise<void> {
    if (this.grabbingImageText) return;
    this.grabbingImageText = true;
    this.quickStashError.set('');
    this.quickStashStatus.set('');
    try {
      const words = await this.clipboardStash.scanClipboardImageText();
      if (words === 0) {
        this.quickStashStatus.set('No text found in the image.');
        this.showBubble('I could not find any text in that image.', 3500);
        return;
      }
      this.clipboardEventVersion += 1;
      this.sound.play('clipboardGrab');
      this.quickStashStatus.set(`${words} words copied.`);
      if (this.clipboardStash.activePill()) this.startClipboardPillTimeout(8_000);
      else this.showBubble(`Copied ${words} words from the image.`, 3000);
    } catch (error) {
      console.error('Could not extract text from the clipboard image:', error);
      const message = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : '';
      this.quickStashError.set(message || 'Could not read text from the image.');
      this.showBubble(message || 'Could not read text from the image.', 4500);
    } finally {
      this.grabbingImageText = false;
    }
  }

  async copyClipboardSlot(slot: ClipboardStashSlot): Promise<void> {
    this.quickStashError.set('');
    this.quickStashStatus.set('');
    try {
      await this.clipboardStash.copyToClipboard(slot.id);
      this.sound.play('clipboardCopy');
      this.quickStashCopiedId.set(slot.id);
      if (this.quickStashCopiedTimeout) clearTimeout(this.quickStashCopiedTimeout);
      this.quickStashCopiedTimeout = setTimeout(() => {
        this.quickStashCopiedId.set(null);
        this.quickStashCopiedTimeout = undefined;
      }, 1400);
    } catch (error) {
      console.error('Could not copy the clipboard stash item:', error);
      this.quickStashError.set(
        error instanceof Error ? error.message : 'Could not copy to the clipboard.'
      );
    }
  }

  toggleClipboardSlotPin(id: string): void {
    this.quickStashError.set('');
    this.quickStashStatus.set('');
    try {
      this.clipboardStash.togglePin(id);
    } catch (error) {
      console.error('Could not change the clipboard stash pin:', error);
      this.quickStashError.set(
        error instanceof Error ? error.message : 'Could not update the clipboard item.'
      );
    }
  }

  removeClipboardSlot(id: string): void {
    this.quickStashError.set('');
    this.quickStashStatus.set('');
    try {
      this.clipboardStash.removeSlot(id);
      if (this.quickStashCopiedId() === id) this.quickStashCopiedId.set(null);
    } catch (error) {
      console.error('Could not remove the clipboard stash item:', error);
      this.quickStashError.set(
        error instanceof Error ? error.message : 'Could not remove the clipboard item.'
      );
    }
  }

  clearClipboardStash(): void {
    this.quickStashError.set('');
    this.quickStashStatus.set('');
    try {
      this.clipboardStash.clearAll();
      this.quickStashCopiedId.set(null);
      this.quickStashStatus.set('Stash cleared.');
    } catch (error) {
      console.error('Could not clear the clipboard stash:', error);
      this.quickStashError.set(
        error instanceof Error ? error.message : 'Could not clear the clipboard stash.'
      );
    }
  }

  createQuickNote(): void {
    this.notesService.createNote();
    this.quickNotesError.set(this.notesService.storageError());
    this.quickNotesStatus.set('');
    this.sound.play('noteCreate');
    setTimeout(() => {
      this.quickActionWheelRef?.nativeElement
        .querySelector<HTMLTextAreaElement>('.quick-note-editor')
        ?.focus();
    });
  }

  selectQuickNote(id: string): void {
    this.notesService.selectNote(id);
    this.quickNotesError.set(this.notesService.storageError());
    this.quickNotesStatus.set('');
  }

  updateQuickNoteTitle(id: string, title: string): void {
    this.notesService.updateTitle(id, title);
    this.updateQuickNotePersistenceStatus();
  }

  updateQuickNoteContent(id: string, content: string): void {
    this.notesService.updateContent(id, content);
    this.updateQuickNotePersistenceStatus();
  }

  deleteActiveQuickNote(): void {
    const note = this.notesService.activeNote();
    if (!note) return;
    this.notesService.deleteNote(note.id);
    this.quickNotesError.set(this.notesService.storageError());
    this.quickNotesStatus.set('Note deleted.');
  }

  setQuickNoteFormat(format: string): void {
    if (format === 'txt' || format === 'md') this.quickNoteFormat.set(format);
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

  async exportActiveQuickNote(): Promise<void> {
    const note = this.notesService.activeNote();
    if (!note) return;
    this.quickNotesError.set('');
    this.quickNotesStatus.set('');
    try {
      const filePath = await this.notesService.exportTextFile(note);
      this.sound.play('noteSaved');
      this.quickNotesStatus.set(`Saved ${this.getNoteFileLabel(filePath)}.`);
    } catch (error) {
      console.error('Could not export the quick note:', error);
      this.quickNotesError.set('Could not save the note file. Please try again.');
    }
  }

  async saveActiveQuickNoteAs(): Promise<void> {
    const note = this.notesService.activeNote();
    if (!note) return;
    this.quickNotesError.set('');
    this.quickNotesStatus.set('');
    try {
      const filePath = await this.notesService.saveAsFile(note, this.quickNoteFormat());
      if (!filePath) return;
      this.sound.play('noteSaved');
      this.quickNotesStatus.set(`Saved ${this.getNoteFileLabel(filePath)}.`);
    } catch (error) {
      console.error('Could not save the quick note:', error);
      this.quickNotesError.set('Could not save the note file. Please try again.');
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

  private updateQuickNotePersistenceStatus(): void {
    const error = this.notesService.storageError();
    this.quickNotesError.set(error);
    this.quickNotesStatus.set(error ? '' : 'Saved');
  }

  private getNoteFileLabel(filePath: string): string {
    return filePath.split(/[\\/]/).pop() || filePath;
  }

  private quickWheelPoint(
    center: number,
    radius: number,
    angleDegrees: number
  ): { x: number; y: number } {
    const angle = angleDegrees * Math.PI / 180;
    return {
      x: Number((center + Math.cos(angle) * radius).toFixed(2)),
      y: Number((center + Math.sin(angle) * radius).toFixed(2))
    };
  }

  private onGlobalPointerDown = (event: PointerEvent): void => {
    if (!this.quickActionsVisible()) return;
    const target = event.target;
    if (target instanceof Node && this.quickActionWheelRef?.nativeElement.contains(target)) {
      return;
    }
    this.closeQuickActions();
  };

  private onQuickActionsKeyDown = (event: KeyboardEvent): void => {
    if (
      !this.quickActionsVisible() &&
      (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) &&
      event.target === this.canvasRef.nativeElement
    ) {
      event.preventDefault();
      const canvas = this.canvasRef.nativeElement;
      const rect = canvas.getBoundingClientRect();
      const width = rect.width || canvas.clientWidth || canvas.width;
      const height = rect.height || canvas.clientHeight || canvas.height;
      this.openQuickActionsAt(rect.left + width / 2, rect.top + height / 2, true);
      return;
    }

    if (event.key === 'Escape' && this.quickActionsVisible()) {
      event.preventDefault();
      if (
        this.selectedAction() !== null ||
        this.quickTimerMode() ||
        this.quickReminderMode() ||
        this.quickReadOutMode() ||
        this.quickMotivationMode() ||
        this.quickTaskMode() ||
        this.quickStashMode() ||
        this.quickNotesMode()
      ) {
        this.goBackToWheel();
      } else {
        this.closeQuickActions();
      }
    }
  };

  openQuickTimerOptions(): void {
    this.quickTimerMode.set(true);
    this.quickTimerLabelMode.set(false);
    this.quickCustomTimerMode.set(false);
    this.quickTimerControlsMode.set(false);
    this.quickTimerConfirmReset.set(false);
    this.quickTimerMinutes = 25;
    this.quickTimerError.set('');
  }

  openQuickReminderForm(): void {
    const suggestedTime = new Date(Date.now() + 31 * 60_000);
    suggestedTime.setSeconds(0, 0);
    this.quickTimerMode.set(false);
    this.quickTaskMode.set(false);
    this.quickReminderTitle = '';
    this.quickReminderDateTime = this.toLocalDateTimeInput(suggestedTime);
    this.quickReminderError.set('');
    this.quickReminderMode.set(true);
    setTimeout(() => {
      this.quickActionWheelRef?.nativeElement
        .querySelector<HTMLInputElement>('#quick-reminder-title')
        ?.focus();
    });
  }

  openQuickMotivationMenu(): void {
    this.quickTimerMode.set(false);
    this.quickReminderMode.set(false);
    this.quickTaskMode.set(false);
    this.quickReadOutMode.set(false);
    this.quickMotivationMode.set(true);
  }

  async selectMotivationalQuote(): Promise<void> {
    if (this.quickActionsOverlay) {
      await this.dispatchQuickAction({ action: 'motivate', content: 'quote' });
      return;
    }
    await this.speakMotivationalContent('quote');
  }

  async selectInterestingStory(): Promise<void> {
    if (this.quickActionsOverlay) {
      await this.dispatchQuickAction({ action: 'motivate', content: 'story' });
      return;
    }
    await this.speakMotivationalContent('story');
  }

  async replayMotivationalContent(): Promise<void> {
    if (this.quickActionsOverlay) {
      await this.dispatchQuickAction({ action: 'motivation-replay' });
      return;
    }
    const last = this.lastMotivationalContent;
    this.closeQuickActions();
    if (!last) {
      this.showBubble('Choose a quote or story first, then you can replay it.', 4000);
      return;
    }
    await this.enqueueSpeech(`${last.title}${last.title ? '. ' : ''}${last.text}`, 120000);
  }

  async saveMotivationalContent(): Promise<void> {
    if (this.quickActionsOverlay) {
      await this.dispatchQuickAction({ action: 'motivation-save' });
      return;
    }
    const last = this.lastMotivationalContent;
    this.closeQuickActions();
    if (!last) {
      this.showBubble('Choose a quote or story before saving it to Notes.', 4000);
      return;
    }
    const note = this.notesService.createNote();
    this.notesService.updateTitle(note.id, last.title || 'Motivational quote');
    this.notesService.updateContent(
      note.id,
      `${last.title ? `${last.title}\n\n` : ''}${last.text}`
    );
    const error = this.notesService.storageError();
    if (error) {
      this.showBubble(error, 4000);
      return;
    }
    this.showBubble('Saved to Quick Notes.', 3000);
  }

  async addQuickReminder(event: Event): Promise<void> {
    event.preventDefault();
    const title = this.quickReminderTitle.trim();
    const scheduledAt = new Date(this.quickReminderDateTime);
    this.quickReminderError.set('');

    if (!title) {
      this.quickReminderError.set('Enter what you want to be reminded about.');
      return;
    }
    if (!this.quickReminderDateTime || Number.isNaN(scheduledAt.getTime())) {
      this.quickReminderError.set('Choose a valid date and time.');
      return;
    }
    if (scheduledAt.getTime() <= Date.now()) {
      this.quickReminderError.set('Choose a time in the future.');
      return;
    }

    try {
      await this.reminderStore.create(title, scheduledAt.toISOString());
      try {
        await emit('reminders-updated');
      } catch (error) {
        console.error('Reminder was saved, but other windows were not notified:', error);
      }
      if (this.quickActionsOverlay) {
        await this.dispatchQuickAction({ action: 'reminder-added', title });
        return;
      }
      this.closeQuickActions();
      this.showBubble(`I’ll remind you: ${title}`, 3000);
    } catch (error) {
      console.error('Failed to add quick reminder:', error);
      this.quickReminderError.set('Could not save the reminder. Please try again.');
    }
  }

  private toLocalDateTimeInput(date: Date): string {
    const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
    return localDate.toISOString().slice(0, 16);
  }

  openQuickReadOutMenu(): void {
    this.quickTimerMode.set(false);
    this.quickReminderMode.set(false);
    this.quickTaskMode.set(false);
    this.quickReadOutMode.set(true);
  }

  async readOutTasks(): Promise<void> {
    if (this.quickActionsOverlay) {
      await this.dispatchQuickAction({ action: 'read-out', category: 'tasks' });
      return;
    }
    this.closeQuickActions();
    const generation = await this.replaceSpeechQueue();
    try {
      const tasks = (await this.taskStore.getAllTasks()).filter(task => !task.completed);
      if (tasks.length === 0) {
        await this.enqueueSpeech('You have no open tasks right now.', 3000, false, generation);
        return;
      }

      const entries = tasks.map((task, index) => {
        const dueDate = task.dueDate
          ? `, due ${new Date(task.dueDate).toLocaleString()}`
          : '';
        return `Task ${index + 1}: ${task.title}${dueDate}.`;
      });
      await this.speakOutList(`You have ${tasks.length} open tasks.`, entries, generation);
    } catch (error) {
      console.error('Failed to read tasks aloud:', error);
      if (generation === this.speechQueueGeneration) {
        this.showBubble('I could not read your tasks right now.', 3000);
      }
    }
  }

  async readOutNews(): Promise<void> {
    if (this.quickActionsOverlay) {
      await this.dispatchQuickAction({ action: 'read-out', category: 'news' });
      return;
    }
    this.closeQuickActions();
    const generation = await this.replaceSpeechQueue();
    await this.news.readNextOrLatestNews(
      () => generation === this.speechQueueGeneration,
      (message, onPlaybackStart) => this.enqueueSpeech(message, 120000, false, generation, {
        expandBubble: true,
        onPlaybackStart
      })
    );
    if (generation === this.speechQueueGeneration && this.news.error()) {
      this.showBubble(this.news.error(), 4000);
    }
  }

  private async readNewsArticle(article: NewsArticle): Promise<void> {
    const generation = await this.replaceSpeechQueue();
    if (generation !== this.speechQueueGeneration) return;
    await this.news.speakItem(article, (message, onPlaybackStart) =>
      this.enqueueSpeech(message, 120000, false, generation, {
        expandBubble: true,
        onPlaybackStart
      })
    );
    if (generation === this.speechQueueGeneration && this.news.error()) {
      this.showBubble(this.news.error(), 4000);
    }
  }

  async openNewsFeed(): Promise<void> {
    if (!this.isDesktopShell) {
      globalThis.location.hash = '#/news';
      return;
    }
    try {
      await invoke('news:open');
      this.closeQuickActions();
    } catch (error) {
      console.error('Could not open news feed:', error);
      this.quickActionError.set('Could not open the news feed. Please try again.');
    }
  }

  async readOutTimers(): Promise<void> {
    if (this.quickActionsOverlay) {
      await this.dispatchQuickAction({ action: 'read-out', category: 'timers' });
      return;
    }
    this.closeQuickActions();
    const generation = await this.replaceSpeechQueue();
    const timers = this.timerService.getState();
    if (timers.length === 0) {
      await this.enqueueSpeech('You do not have any timers.', 3000, false, generation);
      return;
    }

    const entries = timers.map((timer, index) =>
      `Timer ${index + 1}: ${timer.label}, ${this.describeDuration(timer.remaining)} remaining, currently ${timer.status}.`
    );
    await this.speakOutList(`You have ${timers.length} timers.`, entries, generation);
  }

  async readOutReminders(): Promise<void> {
    if (this.quickActionsOverlay) {
      await this.dispatchQuickAction({ action: 'read-out', category: 'reminders' });
      return;
    }
    this.closeQuickActions();
    const generation = await this.replaceSpeechQueue();
    try {
      const reminders = (await this.reminderStore.getAll())
        .filter(reminder => !reminder.completed)
        .sort((left, right) =>
          new Date(left.snoozedUntil ?? left.scheduledAt).getTime() -
          new Date(right.snoozedUntil ?? right.scheduledAt).getTime()
        );
      if (reminders.length === 0) {
        await this.enqueueSpeech('You have no upcoming reminders.', 3000, false, generation);
        return;
      }

      const entries = reminders.map((reminder, index) => {
        const scheduledAt = reminder.snoozedUntil ?? reminder.scheduledAt;
        const time = reminder.triggered
          ? 'is due now'
          : `is scheduled for ${new Date(scheduledAt).toLocaleString()}`;
        return `Reminder ${index + 1}: ${reminder.title}, ${time}.`;
      });
      await this.speakOutList(`You have ${reminders.length} reminders.`, entries, generation);
    } catch (error) {
      console.error('Failed to read reminders aloud:', error);
      if (generation === this.speechQueueGeneration) {
        this.showBubble('I could not read your reminders right now.', 3000);
      }
    }
  }

  async readOutAgenda(): Promise<void> {
    if (this.quickActionsOverlay) {
      await this.dispatchQuickAction({ action: 'read-out', category: 'agenda' });
      return;
    }
    this.closeQuickActions();
    const generation = await this.replaceSpeechQueue();
    try {
      const today = new Date();
      const todayKey = [
        today.getFullYear(),
        String(today.getMonth() + 1).padStart(2, '0'),
        String(today.getDate()).padStart(2, '0')
      ].join('-');
      const events = (await this.calendarStore.getAll())
        .filter(event => event.date === todayKey && !event.completed)
        .sort((left, right) => (left.time ?? '').localeCompare(right.time ?? ''));
      if (events.length === 0) {
        await this.enqueueSpeech('You have no calendar events or deadlines today.', 4000, false, generation);
        return;
      }

      const entries = events.map((event, index) => {
        const time = event.time
          ? `at ${new Date(`${event.date}T${event.time}`).toLocaleTimeString([], {
              hour: 'numeric',
              minute: '2-digit'
            })}`
          : 'all day';
        return `Event ${index + 1}: ${event.title}, ${time}.`;
      });
      await this.speakOutList(`You have ${events.length} items on today's agenda.`, entries, generation);
    } catch (error) {
      console.error('Failed to read today’s calendar agenda aloud:', error);
      if (generation === this.speechQueueGeneration) {
        this.showBubble('I could not read today’s agenda right now.', 3000);
      }
    }
  }

  async readTopTask(): Promise<void> {
    if (this.quickActionsOverlay) {
      await this.dispatchQuickAction({ action: 'task-top' });
      return;
    }
    this.closeQuickActions();
    try {
      const priorityRank: Record<Task['priority'], number> = {
        high: 0,
        medium: 1,
        low: 2
      };
      const task = (await this.taskStore.getAllTasks())
        .filter(candidate => !candidate.completed)
        .sort((left, right) =>
          priorityRank[left.priority] - priorityRank[right.priority] ||
          (left.dueDate ?? '9999').localeCompare(right.dueDate ?? '9999') ||
          left.createdAt.localeCompare(right.createdAt)
        )[0];
      await this.enqueueSpeech(
        task ? `Your top task is: ${task.title}. It has ${task.priority} priority.` :
          'You have no open tasks. Add one when you are ready.',
        6000
      );
    } catch (error) {
      console.error('Failed to load the top task:', error);
      this.showBubble('I could not load your top task. Please try again.', 3000);
    }
  }

  async toggleSpeechMute(): Promise<void> {
    const muted = !this.speech.muted();
    if (this.quickActionsOverlay) {
      await this.dispatchQuickAction({ action: 'speech-mute', muted });
      return;
    }
    try {
      await this.speech.setMuted(muted);
      this.showBubble(muted ? 'Voice is muted.' : 'Voice is on.', 2500);
    } catch (error) {
      console.error('Could not change the voice mute setting:', error);
      this.showBubble('Could not change the voice setting. Please try again.', 3000);
    }
  }

  get hasRunningQuickTimer(): boolean {
    return this.quickTimers().some(timer => timer.status === 'running');
  }

  formatQuickTimerRemaining(seconds: number): string {
    const remaining = Math.max(0, Math.floor(seconds));
    const hours = Math.floor(remaining / 3600);
    const minutes = Math.floor((remaining % 3600) / 60);
    const remainder = remaining % 60;
    return hours > 0
      ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
      : `${minutes}:${String(remainder).padStart(2, '0')}`;
  }

  async loadQuickTimers(): Promise<void> {
    this.quickActionError.set('');
    if (!this.quickActionsOverlay) {
      this.quickTimers.set(this.timerService.getState());
      this.quickTimerStatesLoaded.set(true);
      return;
    }

    this.quickTimers.set([]);
    this.quickTimerStatesLoaded.set(false);
    if (!this.unlistenQuickTimerTick) {
      this.quickTimerStatesLoaded.set(true);
      this.quickActionError.set('Could not listen for timer updates. Please try again.');
      return;
    }
    if (this.quickTimerLoadTimeout) clearTimeout(this.quickTimerLoadTimeout);
    try {
      await emit('timer-request-state');
      this.quickTimerLoadTimeout = setTimeout(() => {
        this.quickTimerLoadTimeout = undefined;
        if (!this.quickTimerStatesLoaded()) {
          this.quickTimerStatesLoaded.set(true);
          this.quickActionError.set('Could not load timers. Please try again.');
        }
      }, 1500);
    } catch (error) {
      console.error('Could not request the current timer states:', error);
      this.quickTimerLoadTimeout = undefined;
      this.quickTimerStatesLoaded.set(true);
      this.quickActionError.set('Could not load timers. Please try again.');
    }
  }

  async controlQuickTimer(
    timerId: string,
    control: 'start' | 'pause' | 'resume' | 'reset'
  ): Promise<void> {
    await this.sendTimerControl(control, timerId);
  }

  async controlQuickTimers(control: 'pause-all' | 'reset-all'): Promise<void> {
    await this.sendTimerControl(control);
  }

  private async sendTimerControl(
    control: 'start' | 'pause' | 'resume' | 'reset' | 'pause-all' | 'reset-all',
    timerId?: string
  ): Promise<void> {
    this.quickActionError.set('');
    if (this.quickActionsOverlay) {
      try {
        await emit('quick-action-command', { action: 'timer-control', control, timerId });
      } catch (error) {
        console.error('Could not send the timer control command:', error);
        this.quickActionError.set('Could not control that timer. Please try again.');
      }
      return;
    }
    this.applyQuickTimerControl(control, timerId);
  }

  private applyQuickTimerControl(
    control: 'start' | 'pause' | 'resume' | 'reset' | 'pause-all' | 'reset-all',
    timerId?: string
  ): void {
    if (
      control === 'start' ||
      control === 'pause' ||
      control === 'resume' ||
      control === 'reset'
    ) {
      if (!timerId) throw new Error(`A timer ID is required for ${control}.`);
      if (!this.timerService.getState().some(timer => timer.id === timerId)) {
        this.quickActionError.set('That timer is no longer available.');
        return;
      }
      if (control === 'start') this.timerService.start(timerId);
      else if (control === 'pause') this.timerService.pause(timerId);
      else if (control === 'resume') this.timerService.resume(timerId);
      else this.timerService.reset(timerId);
      this.quickTimers.set(this.timerService.getState());
      return;
    }

    const timers = this.timerService.getState();
    if (control === 'pause-all') {
      const runningTimers = timers.filter(timer => timer.status === 'running');
      if (runningTimers.length === 0) {
        this.showBubble('No timers are running.', 2500);
        return;
      }
      for (const timer of runningTimers) this.timerService.pause(timer.id);
      this.showBubble('All running timers paused.', 2500);
    } else {
      if (timers.length === 0) {
        this.showBubble('There are no timers to reset.', 2500);
        return;
      }
      for (const timer of timers) this.timerService.reset(timer.id);
      this.quickTimerConfirmReset.set(false);
      this.showBubble('All timers were reset.', 2500);
    }
    this.quickTimers.set(this.timerService.getState());
  }

  private async speakOutList(
    intro: string,
    entries: string[],
    generation: number
  ): Promise<void> {
    let message = intro;
    for (const entry of entries) {
      if (message.length + entry.length > 3000) {
        await this.enqueueSpeech(message, 4000, false, generation);
        if (generation !== this.speechQueueGeneration) return;
        message = '';
      }
      message += `${message ? ' ' : ''}${entry}`;
    }
    if (message) {
      await this.enqueueSpeech(message, 4000, false, generation);
    }
  }

  async stopSpeech(): Promise<void> {
    this.speechRequestMade = true;
    this.speechQueueGeneration += 1;
    this.clearSpeechProgress();
    this.speechPlaybackActive.set(false);
    for (const queuedItem of this.speechQueue.splice(0)) {
      queuedItem.resolve();
    }

    this.hideBubble();
    if (!this.isDesktopShell) return;
    try {
      await this.speech.stop();
    } catch (error) {
      console.error('Failed to stop Milly’s speech:', error);
      this.showBubble('I could not stop speaking. Please try again.', 3000);
    }
  }

  async previousSpeechSentence(): Promise<void> {
    await this.navigateSpeechSentence(-1);
  }

  async nextSpeechSentence(): Promise<void> {
    await this.navigateSpeechSentence(1);
  }

  private scheduleSpeechProgress(
    item: SpeechQueueItem,
    sentenceIndex: number
  ): void {
    this.clearSpeechProgress();
    item.sentenceIndex = sentenceIndex;
    this.activeSpeechSentenceIndex.set(sentenceIndex);
    this.currentSpeechSentence.set(item.sentences[sentenceIndex]);
    if (sentenceIndex >= item.sentences.length - 1) return;

    const wordCount = item.sentences[sentenceIndex].match(/\S+/g)?.length ?? 1;
    const sentenceDurationMs = Math.max(450, wordCount * 330 + 180);
    this.speechProgressTimeout = setTimeout(() => {
      if (
        this.activeSpeechItem === item &&
        this.speechPlaybackActive() &&
        item.sentenceIndex === sentenceIndex
      ) {
        this.scheduleSpeechProgress(item, sentenceIndex + 1);
      }
    }, sentenceDurationMs);
  }

  private clearSpeechProgress(): void {
    if (this.speechProgressTimeout) {
      clearTimeout(this.speechProgressTimeout);
      this.speechProgressTimeout = undefined;
    }
  }

  private async navigateSpeechSentence(direction: -1 | 1): Promise<void> {
    const item = this.activeSpeechItem;
    if (!item || !this.speechPlaybackActive()) return;

    const previousIndex = item.sentenceIndex;
    const nextIndex = previousIndex + direction;
    if (nextIndex < 0 || nextIndex >= item.sentences.length) return;

    this.clearSpeechProgress();
    item.sentenceIndex = nextIndex;
    item.navigationVersion += 1;
    this.activeSpeechSentenceIndex.set(nextIndex);
    this.currentSpeechSentence.set(item.sentences[nextIndex]);
    try {
      await this.speech.stop();
    } catch (error) {
      console.error('Failed to move through Milly’s speech:', error);
      if (this.activeSpeechItem === item) {
        item.sentenceIndex = previousIndex;
        this.activeSpeechSentenceIndex.set(previousIndex);
        this.currentSpeechSentence.set(item.sentences[previousIndex]);
        this.scheduleSpeechProgress(item, previousIndex);
      }
      this.showBubble('I could not move through the speech. Please try again.', 3000);
    }
  }

  private async replaceSpeechQueue(): Promise<number> {
    this.speechRequestMade = true;
    this.speechQueueGeneration += 1;
    this.clearSpeechProgress();
    this.speechPlaybackActive.set(false);
    const generation = this.speechQueueGeneration;
    for (const queuedItem of this.speechQueue.splice(0)) {
      queuedItem.resolve();
    }

    if (this.isDesktopShell) {
      try {
        await this.speech.stop();
      } catch (error) {
        console.error('Failed to stop the previous speech before reading a new list:', error);
      }
    }
    return generation;
  }

  private describeDuration(totalSeconds: number): string {
    const seconds = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainder = seconds % 60;
    const parts: string[] = [];

    if (hours) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
    if (minutes) parts.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
    if (remainder || parts.length === 0) {
      parts.push(`${remainder} ${remainder === 1 ? 'second' : 'seconds'}`);
    }

    return parts.join(' and ');
  }

  selectQuickTimer(minutes: number): void {
    this.quickTimerMinutes = minutes;
    this.quickTimerLabel = this.quickTimerName(minutes);
    this.quickTimerLabelMode.set(true);
    this.quickTimerError.set('');
    setTimeout(() => {
      this.quickActionWheelRef?.nativeElement
        .querySelector<HTMLInputElement>('#quick-timer-label')
        ?.select();
    });
  }

  beginCustomQuickTimer(): void {
    this.quickCustomTimerMode.set(true);
    this.quickTimerError.set('');
    setTimeout(() => {
      this.quickActionWheelRef?.nativeElement
        .querySelector<HTMLInputElement>('#quick-timer-minutes')
        ?.focus();
    });
  }

  startCustomQuickTimer(event: Event): void {
    event.preventDefault();
    const minutes = Number(this.quickTimerMinutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 5940) {
      this.quickTimerError.set('Enter a whole number from 1 to 5940 minutes.');
      return;
    }

    this.quickTimerMinutes = minutes;
    this.quickTimerLabel = this.quickTimerName(minutes);
    this.quickCustomTimerMode.set(false);
    this.quickTimerLabelMode.set(true);
    this.quickTimerError.set('');
    setTimeout(() => {
      this.quickActionWheelRef?.nativeElement
        .querySelector<HTMLInputElement>('#quick-timer-label')
        ?.select();
    });
  }

  private quickTimerName(minutes: number): string {
    if (minutes === 5) return 'Short break';
    if (minutes === 15) return 'Quick focus';
    if (minutes === 25) return 'Focus session';
    if (minutes === 45) return 'Deep work';
    if (minutes === 50) return 'Deep work sprint';
    return `${minutes}-minute timer`;
  }

  async startLabeledQuickTimer(event: Event): Promise<void> {
    event.preventDefault();
    const label = this.quickTimerLabel.trim();
    if (!label) return;

    const minutes = this.quickTimerMinutes;
    const duration = minutes * 60;
    if (this.quickActionsOverlay) {
      await this.dispatchQuickAction({ action: 'start-timer', duration, label });
      return;
    }
    try {
      this.timerService.startWithLabel(duration, label);
    } catch (error) {
      console.error(`Could not start the ${minutes}-minute timer:`, error);
      this.showBubble('I could not start that timer. Please try again.', 3000);
      this.closeQuickActions();
      return;
    }

    this.closeQuickActions();
    void this.enqueueSpeech(`Your ${label} timer has started.`, 3000);
  }

  async beginQuickTask(): Promise<void> {
    this.quickActionError.set('');
    try {
      this.quickTasks.set(await this.taskStore.getAllTasks());
      this.quickTaskError.set('');
      this.quickTaskAddMode.set(false);
      this.quickTaskCompleteMode.set(false);
      this.quickTaskDeleteMode.set(false);
      this.quickTaskConfirmClear.set(false);
      this.quickTaskMode.set(true);
    } catch (error) {
      console.error('Failed to load tasks for the Tasks menu:', error);
      if (this.quickActionsOverlay) {
        this.quickActionError.set('Could not load tasks. Please try again.');
        return;
      }
      this.showBubble('I could not load your tasks. Please try again.', 3000);
    }
    this.quickTaskTitle = '';
  }

  openQuickAddTask(): void {
    this.quickTaskError.set('');
    this.quickTaskTitle = '';
    this.quickTaskAddMode.set(true);
    this.quickTaskCompleteMode.set(false);
  }

  async openQuickCompleteTasks(): Promise<void> {
    this.quickTaskError.set('');
    this.quickTaskAddMode.set(false);
    this.quickTaskCompleteMode.set(true);
    this.quickTaskDeleteMode.set(false);
    try {
      this.quickTasks.set(await this.taskStore.getAllTasks());
    } catch (error) {
      console.error('Failed to load tasks to complete:', error);
      this.quickTaskError.set('Could not load tasks. Please try again.');
    }
  }

  backToQuickTaskMenu(): void {
    this.quickTaskAddMode.set(false);
    this.quickTaskCompleteMode.set(false);
    this.quickTaskError.set('');
  }

  async addQuickTask(event: Event): Promise<void> {
    event.preventDefault();
    const title = this.quickTaskTitle.trim();
    if (!title) return;

    this.quickTaskError.set('');
    let createdTask: Task;
    try {
      createdTask = await this.taskStore.createTask({ title, priority: 'medium' });
    } catch (error) {
      console.error('Failed to add quick task:', error);
      this.quickTaskError.set('Could not add that task. Please try again.');
      return;
    }

    this.quickTasks.update(tasks => [...tasks, createdTask]);
    this.quickTaskTitle = '';
    try {
      await emit('tasks-updated');
    } catch (error) {
      console.error('Task was saved, but other windows were not notified:', error);
    }
  }

  async toggleQuickTask(task: Task): Promise<void> {
    this.quickTaskError.set('');
    let updated: Task | null;
    try {
      updated = await this.taskStore.toggleComplete(task.id);
    } catch (error) {
      console.error('Failed to update a task from the Tasks menu:', error);
      this.quickTaskError.set('Could not update that task. Please try again.');
      return;
    }
    if (!updated) {
      this.quickTaskError.set('That task could not be updated. Please try again.');
      return;
    }

    const updatedTask = updated;
    this.quickTasks.update(tasks =>
      tasks.map(current => current.id === updatedTask.id ? updatedTask : current)
    );
    try {
      await emit('tasks-updated');
    } catch (error) {
      console.error('Task was updated, but other windows were not notified:', error);
    }
    if (updatedTask.completed) {
      try {
        await emit('task-completed', { title: updatedTask.title });
      } catch (error) {
        console.error('Task was completed, but the pet was not notified:', error);
      }
    }
  }

  async deleteQuickTask(task: Task): Promise<void> {
    this.quickTaskError.set('');
    try {
      await this.taskStore.deleteTask(task.id);
      this.quickTasks.update(tasks => tasks.filter(current => current.id !== task.id));
    } catch (error) {
      console.error('Failed to delete a task from Quick Actions:', error);
      this.quickTaskError.set('Could not delete that task. Please try again.');
      return;
    }
    try {
      await emit('tasks-updated');
    } catch (error) {
      console.error('Task was deleted, but other windows were not notified:', error);
    }
  }

  async clearCompletedQuickTasks(): Promise<void> {
    this.quickTaskError.set('');
    try {
      const tasks = await this.taskStore.getAllTasks();
      await this.taskStore.saveAllTasks(tasks.filter(task => !task.completed));
      this.quickTasks.update(tasks => tasks.filter(task => !task.completed));
      this.quickTaskConfirmClear.set(false);
    } catch (error) {
      console.error('Failed to clear completed tasks from Quick Actions:', error);
      this.quickTaskError.set('Could not clear completed tasks. Please try again.');
      return;
    }
    try {
      await emit('tasks-updated');
    } catch (error) {
      console.error('Completed tasks were cleared, but other windows were not notified:', error);
    }
  }

  private async dispatchQuickAction(command: QuickActionCommand): Promise<void> {
    this.quickActionError.set('');
    try {
      await emit('quick-action-command', command);
      this.closeQuickActions();
    } catch (error) {
      console.error('Failed to send a Quick Actions command:', error);
      this.quickActionError.set('Could not complete that action. Please try again.');
    }
  }

  private async handleQuickActionCommand(command: QuickActionCommand): Promise<void> {
    switch (command.action) {
      case 'start-timer':
        try {
          this.timerService.startWithLabel(command.duration, command.label);
        } catch (error) {
          console.error('Could not start the quick timer:', error);
          this.showBubble('I could not start that timer. Please try again.', 3000);
          return;
        }
        void this.enqueueSpeech(`Your ${command.label} timer has started.`, 3000);
        return;
      case 'timer-control':
        this.applyQuickTimerControl(command.control, command.timerId);
        return;
      case 'motivate':
        await this.speakMotivationalContent(command.content);
        return;
      case 'motivation-replay':
        await this.replayMotivationalContent();
        return;
      case 'motivation-save':
        await this.saveMotivationalContent();
        return;
      case 'task-top':
        await this.readTopTask();
        return;
      case 'read-out':
        if (command.category === 'tasks') await this.readOutTasks();
        else if (command.category === 'timers') await this.readOutTimers();
        else if (command.category === 'reminders') await this.readOutReminders();
        else if (command.category === 'news') await this.readOutNews();
        else await this.readOutAgenda();
        return;
      case 'news-article':
        await this.readNewsArticle(command.article);
        return;
      case 'history-bite': {
        const generation = await this.replaceSpeechQueue();
        await this.enqueueSpeech(command.text, 120000, false, generation, { expandBubble: true });
        return;
      }
      case 'speech-mute':
        try {
          await this.speech.setMuted(command.muted);
          this.showBubble(command.muted ? 'Voice is muted.' : 'Voice is on.', 2500);
        } catch (error) {
          console.error('Could not change the voice mute setting:', error);
          this.showBubble('Could not change the voice setting. Please try again.', 3000);
        }
        return;
      case 'reminder-added':
        this.showBubble(`I’ll remind you: ${command.title}`, 3000);
        return;
    }
  }

  async openDashboardFromWheel(): Promise<void> {
    if (this.quickActionsOverlay) {
      try {
        await invoke('open_dashboard');
      } catch (error) {
        console.error('Failed to open the Dashboard:', error);
        this.quickActionError.set('Could not open the Dashboard. Please try again.');
      }
      return;
    }

    try {
      await invoke('open_dashboard');
      this.closeQuickActions();
    } catch (error) {
      console.error('Failed to open the Dashboard:', error);
      this.showBubble('I could not open the Dashboard. Please try again.', 3000);
      this.closeQuickActions();
    }
  }

  private async speakMotivationalContent(content: 'quote' | 'story'): Promise<void> {
    this.closeQuickActions();
    const generation = await this.replaceSpeechQueue();
    try {
      if (content === 'story') {
        const story = await this.motivationalStories.next();
        if (generation !== this.speechQueueGeneration) return;
        if (!story) {
          this.showBubble('I could not find an interesting story right now.', 4000);
          return;
        }
        const takeaway = story.takeaway ? ` The takeaway: ${story.takeaway}` : '';
        this.lastMotivationalContent = {
          title: story.title,
          text: `${story.story}${takeaway}`
        };
        const speech = `${story.title}. ${story.story}${takeaway}`;
        await this.enqueueSpeech(speech, 120000, false, generation);
        return;
      }

      const quote = await this.motivationalQuotes.next();
      if (generation !== this.speechQueueGeneration) return;
      if (!quote) {
        this.showBubble('I could not find a motivational quote right now.', 4000);
        return;
      }
      this.lastMotivationalContent = { title: '', text: quote.text };
      await this.enqueueSpeech(quote.text, 4000, false, generation);
    } catch (error) {
      if (generation !== this.speechQueueGeneration) return;
      console.error('Failed to load motivational content:', error);
      const contentLabel = content === 'story' ? 'story' : 'quote';
      this.showBubble(`I could not load a motivational ${contentLabel} right now.`, 4000);
    }
  }


  /*
   * =========================================================
   * MOUSE MOVE
   * =========================================================
   */

  private onMouseMove = (
    event: MouseEvent
  ): void => {

    this.updateMousePassThrough(event);

    if (this.windowDragging) {
      this.petState.updateDragX(event.screenX);
      void getCurrentWindow().moveDragging(event.screenX, event.screenY).catch(error => {
        console.error('Failed to move the pet window:', error);
      });
      return;
    }

    if (!this.mouseDownPos) {
      return;
    }


    const dx =
      Math.abs(
        event.clientX -
        this.mouseDownPos.x
      );


    const dy =
      Math.abs(
        event.clientY -
        this.mouseDownPos.y
      );


    const moved =
      dx > this.DRAG_THRESHOLD ||
      dy > this.DRAG_THRESHOLD;


    if (!moved) {
      return;
    }


    this.mouseDownPos = null;

    if (!this.isDesktopShell) return;

    this.windowDragging = true;
    getCurrentWindow().startDragging().catch(error => {
      this.windowDragging = false;

      console.error('Failed to start window dragging:', error);
    });
  };

  private updateMousePassThrough(event: MouseEvent): void {
    if (!this.isDesktopShell) return;

    const target = event.target;
    const onInteractiveOverlay =
      target instanceof Element &&
      Boolean(target.closest('.quick-action-wheel, .speech-bubble, .health-banner, .clipboard-prompt, .clipboard-pill, .pocket-shelf'));
    const canvas = this.displayCanvasRef.nativeElement;
    const bounds = canvas.getBoundingClientRect();
    const x = Math.floor((event.clientX - bounds.left) * canvas.width / bounds.width);
    const y = Math.floor((event.clientY - bounds.top) * canvas.height / bounds.height);
    const insideCanvas = x >= 0 && y >= 0 && x < canvas.width && y < canvas.height;
    const alpha = insideCanvas
      ? canvas.getContext('2d')?.getImageData(x, y, 1, 1).data[3] ?? 0
      : 0;

    this.setMouseEventsIgnored(!onInteractiveOverlay && alpha <= 16);
  }

  private setMouseEventsIgnored(ignore: boolean): void {
    if (!this.isDesktopShell || this.mouseEventsIgnored === ignore) return;
    this.mouseEventsIgnored = ignore;
    void getCurrentWindow().setIgnoreMouseEvents(ignore).catch(error => {
      this.mouseEventsIgnored = !ignore;
      console.error('Failed to update pet mouse pass-through:', error);
    });
  }


  /*
   * =========================================================
   * MOUSE UP
   * =========================================================
   */

  private onMouseUp = (
    event: MouseEvent
  ): void => {

    if (event.button !== 0) {
      this.mouseDownPos = null;
      return;
    }

    if (this.windowDragging) {
      this.windowDragging = false;
      void getCurrentWindow().stopDragging().catch(error => {
        console.error('Failed to stop window dragging:', error);
      });
    }

    if (!this.mouseDownPos) {
      return;
    }


    const dx =
      Math.abs(
        event.clientX -
        this.mouseDownPos.x
      );


    const dy =
      Math.abs(
        event.clientY -
        this.mouseDownPos.y
      );


    const moved =
      dx > this.DRAG_THRESHOLD ||
      dy > this.DRAG_THRESHOLD;


    if (!moved) {

      this.onPetClick();
    }


    this.mouseDownPos = null;
  };


  /*
   * =========================================================
   * PET CLICK
   * =========================================================
   */

  private onPetClick(): void {

    if (this.health.activeHabit()) {
      this.health.completeActiveHabitFromPet();
      return;
    }

    if (this.petState.getState() === 'sleeping') {
      this.petRules.setTemporaryOverride(false);
      this.petState.resetToIdle();
    }

    console.log(
      'PET CLICKED'
    );

    this.sound.play('click');


    /*
     * Animation
     */

    if (this.dizzyTrigger) {

      console.log(
        'Firing DizzyTrigger'
      );

      this.dizzyTrigger.fire();

    } else {

      console.warn(
        'DizzyTrigger is not ready yet'
      );
    }


    /*
     * Message
     */

    const message = this.dialogue.getMessage('click');


    console.log(
      'Pet message:',
      message
    );


    void this.enqueueSpeech(message, 2500, true);
  }


  private async onTaskCompleted(
    taskTitle: string
  ): Promise<void> {

    console.log('Entered onTaskCompleted:', taskTitle);
    const win = getCurrentWindow();
    console.log('Showing pet after task completion:', taskTitle);
    void win.show()
      .then(() => console.log('Pet window shown without taking focus'))
      .catch(error => console.error('Failed to show pet window:', error));

    console.log(
      'dizzyTrigger before fire:',
      this.dizzyTrigger === undefined ? 'undefined' : this.dizzyTrigger
    );

    this.petRules.setTemporaryOverride(true);
    this.petState.setState('celebrating', true);
    this.sound.play('taskComplete');

    const generation = await this.replaceSpeechQueue();
    const completionMessage =
      `Task ${taskTitle} complete! ${this.dialogue.getMessage('taskCompleted')}`;
    void this.enqueueSpeech(completionMessage, 3000, false, generation);
    setTimeout(() => {
      this.petState.resetToIdle();
      this.petRules.setTemporaryOverride(false);
    }, 3000);
  }

  private async onTimerCompleted(timer: TimerState): Promise<void> {
    if (
      timer.duration === 25 * 60 &&
      this.health.settings().microBreaksEnabled
    ) {
      const exercise = this.health.startMicroBreak();
      if (exercise) {
        let breakTimer = this.timerService.getState().find(item => item.duration === 5 * 60);
        if (!breakTimer) {
          this.timerService.add('Short break', 5 * 60);
          breakTimer = this.timerService.getState().find(item => item.duration === 5 * 60);
        }
        if (breakTimer) {
          this.timerService.start(breakTimer.id);
          const win = getCurrentWindow();
          void win.show()
            .catch(error => console.error('Failed to show pet after timer completion:', error));
          return;
        }
        console.error('Could not start the five-minute micro-break timer.');
        this.health.finishMicroBreak(false);
      }
    }

    if (timer.duration === 5 * 60 && this.health.microBreakActive()) {
      this.health.finishMicroBreak();
      return;
    }

    const win = getCurrentWindow();
    await win.show();

    this.petRules.setTemporaryOverride(true);
    this.petState.setState('celebrating', true);
    this.sound.play('timerComplete');

    const completionMessage =
      `Focus timer "${timer.label}" complete! ${this.dialogue.getMessage('timerCompleted')}`;
    const generation = await this.replaceSpeechQueue();
    void this.enqueueSpeech(completionMessage, 3500, false, generation);
    setTimeout(() => {
      this.petState.resetToIdle();
      this.petRules.setTemporaryOverride(false);
    }, 3500);
  }

  private onHealthHabitStarted(habit: ActiveHealthHabit): void {
    const visualKind: 'eye-rest' | 'hydration' | 'posture' = habit.kind === 'stretch'
      ? habit.countsAs === 'hydration' ? 'hydration' : 'posture'
      : habit.kind;
    const triggerByKind: Record<'eye-rest' | 'hydration' | 'posture', HealthHabitTrigger> = {
      'eye-rest': 'triggerEyeRest',
      hydration: 'triggerHydrate',
      posture: 'triggerPosture'
    };

    this.petRules.setTemporaryOverride(true);
    this.petState.setState(visualKind);
    this.petState.fireHealthTrigger(triggerByKind[visualKind]);
    if (this.health.settings().healthChimesEnabled) this.sound.play('health');
    void getCurrentWindow().show().catch(error => {
      console.error('Failed to show Milly for a health reminder:', error);
    });
    void this.enqueueSpeech(habit.message, habit.durationSeconds * 1000);
  }

  private showClipboardPrompt(text: string): void {
    this.clipboardStash.evaluateNewClipboardText(text);
    if (this.clipboardStash.activePill()) this.startClipboardPillTimeout();
    if (isDndActive()) return;

    const suggestion = analyzeClipboard(text);
    if (!suggestion) return;
    this.clipboardSuggestion.set(suggestion);
    if (this.clipboardPromptTimeout) clearTimeout(this.clipboardPromptTimeout);
    this.clipboardPromptTimeout = setTimeout(() => this.dismissClipboardPrompt(), 10_000);
  }

  private async showClipboardQrPrompt(dataUrl: string | null): Promise<void> {
    const version = ++this.clipboardEventVersion;
    this.dismissClipboardPill();
    if (isDndActive() || dataUrl === null) return;
    try {
      const payload = await this.clipboardQr.decode(dataUrl);
      if (version !== this.clipboardEventVersion || isDndActive()) return;
      this.clipboardStash.evaluateQrText(payload);
      if (this.clipboardStash.activePill()) this.startClipboardPillTimeout(payload === null ? 8_000 : 5_000);
    } catch (error) {
      console.error('Could not decode the clipboard image:', error);
    }
  }

  private startClipboardPillTimeout(duration = 5_000): void {
    if (this.clipboardPillTimeout) clearTimeout(this.clipboardPillTimeout);
    this.clipboardPillTimeout = setTimeout(() => {
      this.dismissClipboardPill();
      this.clipboardPillTimeout = undefined;
    }, duration);
  }

  pauseClipboardPillTimeout(): void {
    if (this.clipboardPillTimeout) {
      clearTimeout(this.clipboardPillTimeout);
      this.clipboardPillTimeout = undefined;
    }
  }

  resumeClipboardPillTimeout(): void {
    this.startClipboardPillTimeout(4_000);
  }

  async executeClipboardPill(): Promise<void> {
    const pill = this.clipboardStash.activePill();
    if (!pill) return;
    if (pill.kind === 'ocr') {
      this.dismissClipboardPill();
      await this.grabImageText();
      return;
    }
    if (pill.kind === 'read-aloud') {
      if (isDndActive() || this.speech.muted()) {
        this.showBubble('Turn off Do Not Disturb and unmute voice to read aloud.', 4000);
        return;
      }
      this.dismissClipboardPill();
      await this.readClipboardAloud(pill.outputText);
      return;
    }
    try {
      await this.clipboardStash.executeActivePill();
      this.sound.play('clipboardCopy');
      if (this.clipboardPillTimeout) clearTimeout(this.clipboardPillTimeout);
      this.clipboardPillTimeout = undefined;
    } catch (error) {
      console.error('Could not execute the clipboard action:', error);
    }
  }

  private async readClipboardAloud(text: string): Promise<void> {
    if (!this.isDesktopShell) {
      this.showBubble('Read Aloud is available in the desktop app.', 4000);
      return;
    }
    const selectedModel = this.speech.model();
    const model: SpeechModel = selectedModel === 'en_US-amy-medium'
      ? selectedModel : 'en_GB-alba-medium';
    const chunks: string[] = [];
    for (const sentence of splitSpeechText(text, 3500)) {
      const last = chunks.length - 1;
      if (last >= 0 && chunks[last].length + 1 + sentence.length <= 3500) {
        chunks[last] += ` ${sentence}`;
      } else {
        chunks.push(sentence);
      }
    }
    const generation = await this.replaceSpeechQueue();
    for (const chunk of chunks) {
      if (generation !== this.speechQueueGeneration || isDndActive() || this.speech.muted()) return;
      let interrupted = false;
      let failure: unknown;
      await this.enqueueSpeech(chunk, 4000, false, generation, {
        expandBubble: true,
        model,
        onUnavailable: () => { interrupted = true; },
        onCancelled: () => { interrupted = true; },
        onFailure: error => { failure = error; }
      });
      if (generation !== this.speechQueueGeneration) return;
      if (failure || this.speech.status() === 'error') {
        const message = failure instanceof Error ? failure.message : this.speech.errorMessage();
        this.showBubble(`Could not read aloud: ${message || 'Speech is unavailable.'}`, 5000);
        return;
      }
      if (interrupted) {
        if (!isDndActive() && !this.speech.muted()) {
          this.showBubble('Speech is unavailable or was stopped.', 4000);
        }
        return;
      }
    }
  }

  dismissClipboardPill(): void {
    if (this.clipboardPillTimeout) clearTimeout(this.clipboardPillTimeout);
    this.clipboardPillTimeout = undefined;
    this.clipboardStash.dismissActivePill();
  }

  dismissClipboardPrompt(): void {
    if (this.clipboardPromptTimeout) clearTimeout(this.clipboardPromptTimeout);
    this.clipboardPromptTimeout = undefined;
    this.clipboardSuggestion.set(null);
  }

  saveClipboardToStash(): void {
    const suggestion = this.clipboardSuggestion();
    if (!suggestion) return;
    try {
      this.clipboardStash.saveText(suggestion.text);
      this.sound.play('clipboardGrab');
      this.showBubble('Saved to your Clipboard Stash.', 2500);
    } catch (error) {
      this.showBubble(error instanceof Error ? error.message : 'Could not save to the stash.', 3500);
    }
    this.dismissClipboardPrompt();
  }

  saveClipboardToNotes(): void {
    const suggestion = this.clipboardSuggestion();
    if (!suggestion) return;
    const note = this.notesService.createNote();
    this.notesService.updateTitle(note.id, suggestion.kind === 'link' ? 'Saved link' : 'Saved date');
    this.notesService.updateContent(note.id, suggestion.text);
    this.sound.play('noteSaved');
    this.showBubble(this.notesService.storageError() || 'Saved to Quick Notes.', 2500);
    this.dismissClipboardPrompt();
  }

  async setClipboardReminder(): Promise<void> {
    const suggestion = this.clipboardSuggestion();
    if (!suggestion?.scheduledAt) return;
    try {
      await this.reminderStore.create(suggestion.text.slice(0, 80), suggestion.scheduledAt.toISOString());
      await emit('reminders-updated');
      this.sound.play('taskComplete');
      this.showBubble(`I’ll remind you at ${suggestion.scheduledAt.toLocaleString([], {
        dateStyle: 'medium',
        timeStyle: 'short'
      })}.`, 3500);
    } catch (error) {
      console.error('Failed to add a reminder from the clipboard:', error);
      this.showBubble('I could not save that reminder. Please try again.', 3500);
    }
    this.dismissClipboardPrompt();
  }

  private readonly onPocketDragOver = (event: DragEvent): void => {
    if (!event.dataTransfer) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    this.pocketDragOver.set(true);
  };

  private readonly onPocketDragLeave = (event: DragEvent): void => {
    if (!event.relatedTarget) this.pocketDragOver.set(false);
  };

  private readonly onPocketDrop = (event: DragEvent): void => {
    event.preventDefault();
    this.pocketDragOver.set(false);
    if (!event.dataTransfer) return;
    const droppedImages = Array.from(event.dataTransfer.files).filter(file => file.type.startsWith('image/'));
    void this.scanDroppedQr(droppedImages);
    void this.pocket.addFromDrop(event.dataTransfer).then(result => {
      if (result.added > 0) {
        this.sound.play('clipboardGrab');
        this.openPocket();
        this.showBubble(
          result.added === 1 ? 'Tucked that into my pocket!' : `Tucked ${result.added} things into my pocket!`,
          2500
        );
      } else {
        this.showBubble('I can only pocket files, screenshots, and web links.', 3500);
      }
      if (result.skipped > 0 && result.added > 0) {
        this.showBubble(`${result.skipped} item(s) could not be added (folders or files over 100 MB).`, 4000);
      }
    }).catch(error => {
      console.error('Pocket drop failed:', error);
      this.showBubble('I could not pocket that. Please try again.', 3500);
    });
  };

  private async scanDroppedQr(files: File[]): Promise<void> {
    if (!files.length || isDndActive()) return;
    const version = ++this.clipboardEventVersion;
    for (const file of files) {
      try {
        const payload = await this.clipboardQr.decodeFile(file);
        if (version !== this.clipboardEventVersion || isDndActive()) return;
        if (payload === null) continue;
        this.clipboardStash.evaluateQrText(payload);
        if (this.clipboardStash.activePill()) this.startClipboardPillTimeout();
        return;
      } catch (error) {
        console.error('Could not scan the dropped image for a QR code:', error);
      }
    }
  }

  togglePocket(): void {
    if (this.pocketOpen()) this.closePocket();
    else this.openPocket(false);
  }

  openPocket(autoHide = true): void {
    this.pocketOpen.set(true);
    if (this.pocketHideTimeout) clearTimeout(this.pocketHideTimeout);
    this.pocketHideTimeout = autoHide
      ? setTimeout(() => this.closePocket(), 15_000)
      : undefined;
  }

  closePocket(): void {
    if (this.pocketHideTimeout) clearTimeout(this.pocketHideTimeout);
    this.pocketHideTimeout = undefined;
    this.pocketOpen.set(false);
  }

  pocketIcon(item: PocketItem): string {
    if (item.kind === 'link') return '🔗';
    switch (item.category) {
      case 'Screenshots':
      case 'Images': return '🖼️';
      case 'PDFs': return '📕';
      case 'Documents': return '📄';
      default: return '📦';
    }
  }

  onPocketItemDragStart(event: DragEvent, item: PocketItem): void {
    if (item.kind !== 'file') return;
    event.preventDefault();
    void this.pocket.startDrag(item.id).catch(error => console.error('Pocket drag failed:', error));
  }

  openPocketItem(item: PocketItem): void {
    void this.pocket.open(item.id).catch(error => {
      console.error('Could not open the Pocket item:', error);
      this.showBubble('I could not open that item.', 3000);
    });
  }

  revealPocketItem(item: PocketItem): void {
    void this.pocket.reveal(item.id).catch(error => console.error('Could not show the Pocket item:', error));
  }

  removePocketItem(item: PocketItem): void {
    void this.pocket.remove(item.id).catch(error => console.error('Could not remove the Pocket item:', error));
  }

  private onDistractionNudge(): void {
    this.petRules.setTemporaryOverride(true);
    this.petState.setState('excited');
    const messages = [
      'Your focus timer is still running, but it looks like you got distracted. Let’s get back to it!',
      'Hey, your focus timer is on and you’ve drifted away. Ready to jump back in?',
      'Psst, your timer is still counting down. Time to refocus!',
      'Distraction alert! Your focus session isn’t over yet.'
    ];
    const candidates = messages.filter(message => message !== this.lastNudgeMessage);
    this.lastNudgeMessage = candidates[Math.floor(Math.random() * candidates.length)];
    void this.enqueueSpeech(this.lastNudgeMessage, 7000);
    setTimeout(() => {
      this.petState.resetToIdle();
      this.petRules.setTemporaryOverride(false);
    }, 4000);
  }

  private onHealthHabitCompleted(habit: ActiveHealthHabit, completed: boolean): void {
    if (!completed) {
      this.petState.resetToIdle();
      if (habit.kind !== 'stretch') this.petRules.setTemporaryOverride(false);
      return;
    }

    this.petState.fireHealthTrigger('triggerCelebrate');
    this.petState.setState('celebrating');
    if (this.health.settings().healthChimesEnabled) this.sound.play('health');
    const completionMessage = habit.countsAs === 'hydration'
      ? 'Wonderful! Thanks for refilling your water.'
      : habit.kind === 'eye-rest'
      ? 'Lovely! Your eyes will thank you for that little rest.'
      : habit.kind === 'hydration'
        ? 'Wonderful! Thanks for taking a moment to hydrate.'
        : habit.kind === 'posture'
          ? 'Great stretch! Your shoulders are feeling better already.'
          : `Nice work! ${habit.title} complete.`;
    void this.enqueueSpeech(completionMessage, 3500);

    if (habit.kind !== 'stretch') {
      setTimeout(() => {
        this.petState.resetToIdle();
        this.petRules.setTemporaryOverride(false);
      }, 3500);
    } else {
      setTimeout(() => this.petState.resetToIdle(), 3500);
    }
  }

  formatHealthTime(seconds: number): string {
    const wholeSeconds = Math.max(0, Math.ceil(seconds));
    const minutes = Math.floor(wholeSeconds / 60).toString().padStart(2, '0');
    const remainder = (wholeSeconds % 60).toString().padStart(2, '0');
    return `${minutes}:${remainder}`;
  }

  private async onReminderDue(reminder: Reminder): Promise<void> {
    const win = getCurrentWindow();
    await win.show();

    this.petRules.setTemporaryOverride(true);
    this.petState.setState('waiting');
    this.sound.play('reminder');

    this.showBubble(
      `${this.dialogue.getMessage('reminderDue')} ${reminder.title}`,
      4000
    );
    setTimeout(() => {
      this.petState.resetToIdle();
      this.petRules.setTemporaryOverride(false);
    }, 4000);
  }

  private renderPetWithTransparentBackground = (): void => {
    const source = this.canvasRef.nativeElement;
    const display = this.displayCanvasRef.nativeElement;
    const context = display.getContext('2d');

    if (!context || source.width === 0 || source.height === 0) {
      this.backgroundRemovalFrame = requestAnimationFrame(
        this.renderPetWithTransparentBackground
      );
      return;
    }

    if (display.width !== source.width || display.height !== source.height) {
      display.width = source.width;
      display.height = source.height;
    }

    context.clearRect(0, 0, display.width, display.height);
    context.drawImage(source, 0, 0);

    const frame = context.getImageData(0, 0, display.width, display.height);
    const pixels = frame.data;
    const background = [
      [0, 0],
      [display.width - 1, 0],
      [0, display.height - 1],
      [display.width - 1, display.height - 1]
    ].map(([x, y]) => {
      const offset = (y * display.width + x) * 4;
      return [pixels[offset], pixels[offset + 1], pixels[offset + 2]];
    }).find(([red, green, blue]) => red !== undefined && green !== undefined && blue !== undefined);

    if (background) {
      const [red, green, blue] = background;
      const pixelCount = display.width * display.height;
      const queue = new Int32Array(pixelCount);
      let head = 0;
      let tail = 0;

      const enqueue = (index: number): void => {
        const offset = index * 4;
        if (pixels[offset + 3] === 0) return;
        if (
          Math.abs(pixels[offset] - red) > 24 ||
          Math.abs(pixels[offset + 1] - green) > 24 ||
          Math.abs(pixels[offset + 2] - blue) > 24
        ) return;
        pixels[offset + 3] = 0;
        queue[tail++] = index;
      };

      for (let x = 0; x < display.width; x++) {
        enqueue(x);
        enqueue((display.height - 1) * display.width + x);
      }
      for (let y = 1; y < display.height - 1; y++) {
        enqueue(y * display.width);
        enqueue(y * display.width + display.width - 1);
      }

      while (head < tail) {
        const index = queue[head++];
        const x = index % display.width;
        if (x > 0) enqueue(index - 1);
        if (x + 1 < display.width) enqueue(index + 1);
        if (index >= display.width) enqueue(index - display.width);
        if (index + display.width < pixelCount) enqueue(index + display.width);
      }

      context.putImageData(frame, 0, 0);
    }

    this.backgroundRemovalFrame = requestAnimationFrame(
      this.renderPetWithTransparentBackground
    );
  };

  /*
   * =========================================================
   * CLEANUP
   * =========================================================
   */

  ngOnDestroy(): void {
    if (this.quickStashCopiedTimeout) {
      clearTimeout(this.quickStashCopiedTimeout);
      this.quickStashCopiedTimeout = undefined;
    }

    if (this.backgroundRemovalFrame !== undefined) {
      cancelAnimationFrame(this.backgroundRemovalFrame);
      this.backgroundRemovalFrame = undefined;
    }

    if (this.mouseEventsIgnored) {
      this.setMouseEventsIgnored(false);
    }

    if (this.windowDragging && this.isDesktopShell) {
      void getCurrentWindow().stopDragging();
    }

    const canvas =
      this.canvasRef.nativeElement;


    canvas.removeEventListener(
      'mousedown',
      this.onMouseDown
    );

    canvas.removeEventListener(
      'contextmenu',
      this.onContextMenu
    );

    window.removeEventListener(
      'mousemove',
      this.onMouseMove
    );


    window.removeEventListener(
      'mouseup',
      this.onMouseUp
    );

    window.removeEventListener(
      'pointerdown',
      this.onGlobalPointerDown
    );

    window.removeEventListener(
      'keydown',
      this.onQuickActionsKeyDown
    );

    if (this.bubbleTimeout) {

      clearTimeout(
        this.bubbleTimeout
      );
    }


    if (this.unlistenMoved) {

      this.unlistenMoved();

      this.unlistenMoved =
        undefined;
    }


    if (this.unlistenSizeChanged) {

      this.unlistenSizeChanged();

      this.unlistenSizeChanged =
        undefined;
    }

    if (this.unlistenTaskComplete) {

      this.unlistenTaskComplete();

      this.unlistenTaskComplete =
        undefined;
    }

    this.unlistenTimerCommand?.();
    this.unlistenTimerRequestState?.();
    this.unlistenQuickTimerTick?.();
    if (this.quickTimerLoadTimeout) clearTimeout(this.quickTimerLoadTimeout);
    this.unlistenQuickActionCommand?.();
    this.unlistenSoundsToggled?.();
    this.unlistenPetBodyColorChanged?.();
    this.unlistenPetBodyDesignsChanged?.();
    this.unlistenPetFocus?.();
    this.unlistenClipboard?.();
    this.unlistenClipboardImage?.();
    this.clipboardEventVersion += 1;
    this.unlistenPocketToggle?.();
    this.unlistenOcr?.();
    if (this.pocketHideTimeout) clearTimeout(this.pocketHideTimeout);
    window.removeEventListener('dragover', this.onPocketDragOver);
    window.removeEventListener('dragleave', this.onPocketDragLeave);
    window.removeEventListener('drop', this.onPocketDrop);
    if (this.clipboardPromptTimeout) clearTimeout(this.clipboardPromptTimeout);
    if (this.clipboardPillTimeout) clearTimeout(this.clipboardPillTimeout);
    this.unlistenGlobalCursor?.();
    this.health.stop();
    this.health.onHabitStarted = undefined;
    this.activityTracker.onDistractionNudge = undefined;
    this.activityTracker.stopDistractionWatch();
    this.health.onHabitCompleted = undefined;
    this.health.onMicroBreakFinished = undefined;
    this.timerService.onComplete = undefined;
    this.reminderScheduler.onReminderDue = undefined;
    this.reminderScheduler.stop();
    this.petRules.stop();


    this.rive?.cleanup();


    this.rive =
      undefined;


    this.dizzyTrigger =
      undefined;


    this.mouseDownPos =
      null;


    this.store =
      undefined;
  }
}