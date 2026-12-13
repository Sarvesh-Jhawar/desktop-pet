import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { Pet } from './pet';
import { Task } from '../../shared/task.model';
import { MotivationalQuoteService } from '../../core/motivational-quote.service';
import { MotivationalStoryService } from '../../core/motivational-story.service';
import { PetStateService } from '../../core/pet-state.service';
import { SpeechService } from '../../core/speech.service';
import { SoundService } from '../../core/sound.service';
import { ClipboardQrService } from '../../core/clipboard-qr.service';
import { setManualDnd } from '../../core/desktop-bridge';
import { TaskStoreService } from '../../core/task-store.service';
import { CalendarStoreService } from '../../core/calendar-store.service';
import { NewsService } from '../../core/news.service';
import { TimerService } from '../../core/timer.service';
import type { MotivationalQuote } from '../../core/motivational-quote.service';
import type { MotivationalStory } from '../../core/motivational-story.service';

describe('Pet', () => {
  let component: Pet;
  let fixture: ComponentFixture<Pet>;
  const motivationalQuotes = {
    next: vi.fn<() => Promise<MotivationalQuote | null>>()
  };
  const motivationalStories = {
    next: vi.fn<() => Promise<MotivationalStory | null>>()
  };

  beforeEach(async () => {
    motivationalQuotes.next.mockReset();
    motivationalStories.next.mockReset();
    motivationalQuotes.next.mockResolvedValue({
      id: 'test_001',
      text: 'A little progress is still progress. Keep going!',
      category: 'small_wins'
    });
    motivationalStories.next.mockResolvedValue({
      id: 'story_001',
      title: 'A Small Beginning',
      category: 'perseverance',
      story: 'A person kept learning after a setback.',
      takeaway: 'Small steps matter.',
      readingTimeMinutes: 1,
      sources: []
    });
    await TestBed.configureTestingModule({
      imports: [Pet],
      providers: [
        { provide: MotivationalQuoteService, useValue: motivationalQuotes },
        { provide: MotivationalStoryService, useValue: motivationalStories }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(Pet);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('clipboard read aloud sends all text to Piper in bounded chunks without copying', async () => {
    Object.defineProperty(component, 'isDesktopShell', { value: true, configurable: true });
    const speech = TestBed.inject(SpeechService);
    vi.spyOn(speech, 'stop').mockResolvedValue();
    vi.spyOn(speech, 'isSpeaking').mockResolvedValue(false);
    const speak = vi.spyOn(speech, 'speakAndWait').mockImplementation(async (_text, callbacks) => {
      callbacks?.onPlaybackStart?.();
      callbacks?.onPlaybackEnd?.();
    });
    const copy = vi.spyOn(component.clipboardStash, 'executeActivePill');
    const text = Array(600).fill('longword').join(' ');

    component.clipboardStash.evaluateNewClipboardText(text);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.clipboard-pill').textContent).toContain('Read Aloud');
    await component.executeClipboardPill();

    expect(speak.mock.calls.length).toBeGreaterThan(1);
    expect(speak.mock.calls.map(call => call[0]).join(' ')).toBe(text);
    expect(speak.mock.calls.every(call => call[0].length <= 4000 && call[2] === 'en_GB-alba-medium')).toBe(true);
    expect(copy).not.toHaveBeenCalled();
    expect(component.clipboardStash.activePill()).toBeNull();
  });

  it('clipboard read aloud respects muted voice', async () => {
    const speech = TestBed.inject(SpeechService);
    speech.muted.set(true);
    const speak = vi.spyOn(speech, 'speakAndWait');
    component.clipboardStash.evaluateNewClipboardText(Array(121).fill('word').join(' '));

    await component.executeClipboardPill();

    expect(speak).not.toHaveBeenCalled();
    expect(component.bubbleMessage()).toContain('unmute');
    expect(component.clipboardStash.activePill()?.kind).toBe('read-aloud');
    speech.muted.set(false);
  });

  it('clipboard read aloud stops after a speech failure', async () => {
    Object.defineProperty(component, 'isDesktopShell', { value: true, configurable: true });
    const speech = TestBed.inject(SpeechService);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(speech, 'stop').mockResolvedValue();
    vi.spyOn(speech, 'isSpeaking').mockResolvedValue(false);
    const speak = vi.spyOn(speech, 'speakAndWait').mockRejectedValue(new Error('Piper unavailable'));
    component.clipboardStash.evaluateNewClipboardText(Array(600).fill('longword').join(' '));

    await component.executeClipboardPill();

    expect(speak).toHaveBeenCalledOnce();
    expect(component.bubbleMessage()).toContain('Piper unavailable');
  });

  it('shows a decoded QR action in the clipboard pill', async () => {
    vi.spyOn(TestBed.inject(ClipboardQrService), 'decode').mockResolvedValue('https://example.com/a');
    await component['showClipboardQrPrompt']('data:image/png;base64,cG5n');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.clipboard-pill').textContent).toContain('example.com');
    expect(fixture.nativeElement.querySelector('.clipboard-pill-action').textContent).toContain('Copy Link');
  });

  it('ignores stale QR results and does not decode while DND is on', async () => {
    let resolve!: (value: string | null) => void;
    const decode = vi.spyOn(TestBed.inject(ClipboardQrService), 'decode').mockReturnValue(
      new Promise(result => { resolve = result; })
    );
    const pending = component['showClipboardQrPrompt']('data:image/png;base64,cG5n');
    await component['showClipboardQrPrompt'](null);
    resolve('https://example.com');
    await pending;
    expect(component.clipboardStash.activePill()).toBeNull();

    setManualDnd(true);
    try {
      await component['showClipboardQrPrompt']('data:image/png;base64,cG5n');
      expect(decode).toHaveBeenCalledOnce();
    } finally {
      setManualDnd(false);
    }
  });

  it('shows a dashboard history bite in Milly’s expanded bubble', async () => {
    await component['handleQuickActionCommand']({
      action: 'history-bite',
      text: 'On this day in 1969: An event from history.'
    });
    expect(component.bubbleVisible()).toBe(true);
    expect(component.speechBubbleMinimized()).toBe(false);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.speech-bubble-text').textContent).toContain(
      'An event from history.'
    );
  });

  it('offers news actions in the read-out wheel and reads a headline', async () => {
    const news = TestBed.inject(NewsService);
    const read = vi.spyOn(news, 'readNextOrLatestNews').mockResolvedValue();
    component.quickActionsVisible.set(true);
    await component.activateQuickAction(2);
    fixture.detectChanges();
    const options = Array.from(fixture.nativeElement.querySelectorAll('.quick-wheel-sub-action')) as HTMLButtonElement[];
    expect(options.map(button => button.textContent?.trim())).toContain('Tell News');
    expect(options.map(button => button.textContent?.trim())).toContain('News Feed');
    await component.runQuickWheelSubAction(5);
    expect(read).toHaveBeenCalledOnce();
  });

  it('shows news in the expanded speech bubble during playback', async () => {
    localStorage.setItem('milly.news.items.v1', JSON.stringify([{
      id: 'news-1', title: 'A new discovery', source: 'Example',
      topic: 'AI', pubDate: new Date().toISOString(), spoken: false
    }]));
    Object.defineProperty(component, 'isDesktopShell', { value: true, configurable: true });
    const speech = TestBed.inject(SpeechService);
    vi.spyOn(speech, 'stop').mockResolvedValue();
    vi.spyOn(speech, 'isSpeaking').mockResolvedValue(false);
    let displayedText = '';
    let visible = false;
    let minimized = true;
    const speak = vi.spyOn(speech, 'speakAndWait').mockImplementation(async (_text, callbacks) => {
      callbacks?.onPlaybackStart?.();
      await new Promise(resolve => setTimeout(resolve, 220));
      fixture.detectChanges();
      visible = component.bubbleVisible();
      minimized = component.speechBubbleMinimized();
      displayedText = fixture.nativeElement.querySelector('.speech-bubble-text')?.textContent ?? '';
      callbacks?.onPlaybackEnd?.();
    });

    try {
      await component.readOutNews();
      expect(speak).toHaveBeenCalledOnce();
      expect(visible).toBe(true);
      expect(minimized).toBe(false);
      expect(displayedText).toContain('A new discovery');
      expect(TestBed.inject(NewsService).items()[0].spoken).toBe(true);
    } finally {
      localStorage.removeItem('milly.news.items.v1');
    }
  });

  it('keeps quick actions at Medium size as the pet changes size', () => {
    const canvases = Array.from(
      fixture.nativeElement.querySelectorAll('canvas')
    ) as HTMLCanvasElement[];
    component.quickActionsVisible.set(true);
    const sizes = [
      ['small', 150],
      ['medium', 250],
      ['large', 350]
    ] as const;

    for (const [size, pixels] of sizes) {
      component['applyPetSize'](size);
      fixture.detectChanges();

      expect(component.quickActionDiameter).toBe(220);
      const quickActionWheel = fixture.nativeElement.querySelector(
        '.quick-action-wheel'
      ) as HTMLElement;
      expect(quickActionWheel.style.width).toBe('220px');
      for (const canvas of canvases) {
        expect(canvas.width).toBe(pixels);
        expect(canvas.height).toBe(pixels);
        expect(canvas.style.width).toBe(`${pixels}px`);
        expect(canvas.style.height).toBe(`${pixels}px`);
      }
    }
  });

  it('keeps the design overlay aligned with each avatar size', () => {
    const overlay = fixture.nativeElement.querySelector(
      '.pet-design-overlay'
    ) as SVGElement;

    for (const [size, pixels] of [
      ['small', 150],
      ['medium', 250],
      ['large', 350]
    ] as const) {
      component['applyPetSize'](size);
      fixture.detectChanges();

      expect(overlay.style.width).toBe(`${pixels}px`);
      expect(overlay.style.height).toBe(`${pixels}px`);
    }
  });

  it('includes every pending task in utterances within the engine text limit', () => {
    const tasks: Task[] = Array.from({ length: 30 }, (_, index) => ({
      id: `${index}`,
      title: `Task ${index + 1} ${'x'.repeat(120)}`,
      completed: false,
      priority: 'medium',
      createdAt: new Date(0).toISOString()
    }));

    const messages = component['createStartupGreeting'](tasks);
    const completeGreeting = messages.join(' ');

    for (const task of tasks) {
      expect(completeGreeting).toContain(task.title);
    }
    expect(messages.every(message => message.length <= 4000)).toBe(true);
  });

  it('opens the quick-action wheel on right-click and closes it with Escape', async () => {
    const sound = TestBed.inject(SoundService);
    const playWheelOpen = vi.spyOn(sound, 'playWheelOpen');
    const playWheelClose = vi.spyOn(sound, 'playWheelClose');
    const canvas = fixture.nativeElement.querySelector('canvas') as HTMLCanvasElement;
    const contextMenu = new MouseEvent('contextmenu', {
      button: 2,
      clientX: 100,
      clientY: 75,
      bubbles: true,
      cancelable: true
    });

    canvas.dispatchEvent(contextMenu);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(contextMenu.defaultPrevented).toBe(true);
    expect(component.quickActionsVisible()).toBe(true);
    const quickActionWheel = fixture.nativeElement.querySelector(
      '[role="dialog"]'
    ) as HTMLElement;
    expect(quickActionWheel).toBeTruthy();
    expect(quickActionWheel.style.left).toBe('40%');
    expect(quickActionWheel.style.top).toBe('30%');
    expect(quickActionWheel.querySelectorAll('.quick-wheel-slice')).toHaveLength(8);
    expect(playWheelOpen).toHaveBeenCalledOnce();

    await component.activateQuickAction(0);
    fixture.detectChanges();
    expect(quickActionWheel.classList.contains('is-focused')).toBe(true);
    expect(quickActionWheel.querySelector('.quick-wheel')?.classList.contains('hide-slices'))
      .toBe(true);
    expect(quickActionWheel.querySelector('.quick-wheel-connectors path')).toBeTruthy();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();

    expect(component.quickActionsVisible()).toBe(true);
    expect(component.selectedAction()).toBeNull();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();

    expect(component.quickActionsVisible()).toBe(false);
    expect(playWheelClose).toHaveBeenCalledTimes(2);
  });

  it('updates the wheel hub on slice changes and confirms selected actions', async () => {
    const sound = TestBed.inject(SoundService);
    const playHoverTick = vi.spyOn(sound, 'playHoverTick');
    const playWheelConfirm = vi.spyOn(sound, 'playWheelConfirm');

    component.quickActionsVisible.set(true);
    fixture.detectChanges();
    component.setActiveQuickAction(0);
    component.setActiveQuickAction(0);
    fixture.detectChanges();

    expect(playHoverTick).toHaveBeenCalledOnce();
    expect(fixture.nativeElement.querySelector('.quick-wheel-center').textContent)
      .toContain('Start timer');

    const svg = fixture.nativeElement.querySelector('.quick-wheel') as SVGSVGElement;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 220,
      bottom: 220,
      width: 220,
      height: 220,
      toJSON: () => ({})
    });
    component.onQuickWheelMouseMove(new MouseEvent('mousemove', { clientX: 110, clientY: 110 }));
    fixture.detectChanges();

    expect(component.activeQuickActionIndex()).toBeNull();
    expect(fixture.nativeElement.querySelector('.quick-wheel-center').textContent)
      .toContain('Quick actions');

    await component.activateQuickAction(0);
    fixture.detectChanges();

    expect(playWheelConfirm).toHaveBeenCalledOnce();
    expect(component.selectedAction()?.id).toBe('timer');
    expect(fixture.nativeElement.querySelectorAll('.quick-wheel-sub-action')).toHaveLength(5);

    await component.runQuickWheelSubAction(0);

    expect(playWheelConfirm).toHaveBeenCalledTimes(2);
    expect(component.quickTimerMode()).toBe(true);
    expect(component.quickTimerLabelMode()).toBe(true);
  });

  it('offers five timer actions and individual controls alongside Pause All', async () => {
    const timerService = TestBed.inject(TimerService);
    timerService.start('timer-1');
    component.quickActionsVisible.set(true);
    fixture.detectChanges();

    await component.activateQuickAction(0);
    fixture.detectChanges();
    const timerOptions = Array.from(
      fixture.nativeElement.querySelectorAll('.quick-wheel-sub-action')
    ) as HTMLButtonElement[];
    expect(timerOptions.map(option => option.textContent?.trim())).toEqual([
      '25 min',
      '5 min',
      '50 min',
      'Custom',
      'Timer controls'
    ]);

    await component.runQuickWheelSubAction(2);
    expect(component.quickTimerMinutes).toBe(50);
    expect(component.quickTimerLabel).toBe('Deep work sprint');

    component.goBackToWheel();
    await component.activateQuickAction(0);
    await component.runQuickWheelSubAction(4);
    fixture.detectChanges();
    expect(component.quickTimers().map(timer => timer.label)).toEqual(['Timer 1', 'Timer 2']);
    expect(fixture.nativeElement.textContent).toContain('Pause all running');
    expect(fixture.nativeElement.textContent).toContain('Reset all timers');
    expect(fixture.nativeElement.querySelector('.quick-timer-list').textContent)
      .toContain('Timer 1');
    expect(fixture.nativeElement.querySelector('.quick-timer-list').textContent)
      .toContain('running');

    await component.controlQuickTimer('timer-1', 'pause');
    expect(timerService.getState()[0].status).toBe('paused');
    expect(component.quickTimers()[0].status).toBe('paused');

    await component.controlQuickTimer('timer-2', 'start');
    await component.controlQuickTimers('pause-all');
    expect(timerService.getState().every(timer => timer.status !== 'running')).toBe(true);

    await component.controlQuickTimers('reset-all');
    expect(timerService.getState().every(timer => timer.status === 'idle')).toBe(true);
  });

  it('uses an opaque panel while showing timer and task controls', () => {
    component.quickActionsVisible.set(true);
    component.quickTimerMode.set(true);
    fixture.detectChanges();

    const wheel = fixture.nativeElement.querySelector('.quick-action-wheel') as HTMLElement;
    expect(getComputedStyle(wheel).backgroundColor).toBe('rgb(15, 23, 42)');

    component.quickTimerMode.set(false);
    component.quickTaskMode.set(true);
    fixture.detectChanges();

    expect(getComputedStyle(wheel).backgroundColor).toBe('rgb(15, 23, 42)');
  });

  it('reads only today’s open calendar items from the Read Out branch', async () => {
    const calendarStore = TestBed.inject(CalendarStoreService);
    const today = new Date();
    const date = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, '0'),
      String(today.getDate()).padStart(2, '0')
    ].join('-');
    vi.spyOn(calendarStore, 'getAll').mockResolvedValue([
      { id: 'today', title: 'Project review', date, time: '14:30', type: 'meeting' },
      { id: 'done', title: 'Finished item', date, completed: true, type: 'deadline' },
      { id: 'tomorrow', title: 'Future item', date: '2999-01-01', type: 'exam' }
    ]);

    await component.readOutAgenda();

    expect(component.bubbleMessage()).toContain('Project review');
    expect(component.bubbleMessage()).not.toContain('Finished item');
    expect(component.bubbleMessage()).not.toContain('Future item');
  });

  it('lets a newer timer readout discard a story that is still loading', async () => {
    let resolveStory!: (story: MotivationalStory) => void;
    motivationalStories.next.mockReturnValue(
      new Promise(resolve => {
        resolveStory = resolve;
      })
    );

    const storyRead = component.selectInterestingStory();
    await Promise.resolve();
    await component.readOutTimers();

    expect(component.bubbleMessage()).toContain('Timer');
    resolveStory({
      id: 'late-story',
      title: 'Late story',
      category: 'test',
      story: 'This story should not take over.',
      takeaway: null,
      readingTimeMinutes: 1,
      sources: []
    });
    await storyRead;

    expect(component.bubbleMessage()).toContain('Timer');
    expect(component.bubbleMessage()).not.toContain('Late story');
  });

  it('clears only completed tasks after the user confirms the action', async () => {
    const taskStore = TestBed.inject(TaskStoreService);
    const openTask: Task = {
      id: 'open-task',
      title: 'Keep this task',
      completed: false,
      priority: 'medium',
      createdAt: new Date(0).toISOString()
    };
    const doneTask: Task = {
      ...openTask,
      id: 'done-task',
      title: 'Remove this completed task',
      completed: true
    };
    vi.spyOn(taskStore, 'getAllTasks').mockResolvedValue([openTask, doneTask]);
    const saveTasks = vi.spyOn(taskStore, 'saveAllTasks').mockResolvedValue();

    component.quickActionsVisible.set(true);
    fixture.detectChanges();
    await component.activateQuickAction(1);
    await component.runQuickWheelSubAction(2);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Keep this task');
    expect(fixture.nativeElement.textContent).toContain('Remove this completed task');
    expect(saveTasks).not.toHaveBeenCalled();

    await component.clearCompletedQuickTasks();

    expect(saveTasks).toHaveBeenCalledWith([openTask]);
    expect(component.quickTasks()).toEqual([openTask]);
  });

  it('reads the highest-priority open task as the quick focus', async () => {
    const taskStore = TestBed.inject(TaskStoreService);
    vi.spyOn(taskStore, 'getAllTasks').mockResolvedValue([
      {
        id: 'medium',
        title: 'Medium priority item',
        completed: false,
        priority: 'medium',
        createdAt: new Date(0).toISOString()
      },
      {
        id: 'high',
        title: 'High priority item',
        completed: false,
        priority: 'high',
        createdAt: new Date(1).toISOString()
      },
      {
        id: 'completed-high',
        title: 'Completed high priority item',
        completed: true,
        priority: 'high',
        createdAt: new Date(2).toISOString()
      }
    ]);

    await component.readTopTask();

    expect(component.bubbleMessage()).toContain('High priority item');
    expect(component.bubbleMessage()).not.toContain('Medium priority item');
    expect(component.bubbleMessage()).not.toContain('Completed high priority item');
  });

  it('shows separate add and complete task screens with back navigation', async () => {
    const taskStore = TestBed.inject(TaskStoreService);
    const task: Task = {
      id: 'task-1',
      title: 'Prepare the dashboard',
      completed: false,
      priority: 'medium',
      createdAt: new Date(0).toISOString()
    };
    const addedTask: Task = {
      ...task,
      id: 'task-2',
      title: 'Review the dashboard'
    };
    vi.spyOn(taskStore, 'getAllTasks')
      .mockResolvedValueOnce([task])
      .mockResolvedValue([task, addedTask]);
    vi.spyOn(taskStore, 'createTask').mockResolvedValue(addedTask);
    vi.spyOn(taskStore, 'toggleComplete').mockResolvedValue({
      ...task,
      completed: true
    });

    component.quickActionsVisible.set(true);
    await component.beginQuickTask();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Add Task');
    expect(fixture.nativeElement.textContent).toContain('Complete Task');

    component.openQuickAddTask();
    fixture.detectChanges();
    component.quickTaskTitle = 'Review the dashboard';
    await component.addQuickTask(new Event('submit'));
    fixture.detectChanges();

    expect(component.quickTaskMode()).toBe(true);
    expect(component.quickTaskAddMode()).toBe(true);
    expect(component.quickTasks().some(candidate => candidate.id === addedTask.id)).toBe(true);

    component.backToQuickTaskMenu();
    await component.openQuickCompleteTasks();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Review the dashboard');

    await component.toggleQuickTask(task);
    fixture.detectChanges();

    const checkbox = fixture.nativeElement.querySelector(
      '[aria-label="Reopen Prepare the dashboard"]'
    ) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect(component.quickTaskMode()).toBe(true);
    expect(component.quickTaskCompleteMode()).toBe(true);
  });

  it('clears the task loading error when a retry succeeds', async () => {
    const taskStore = TestBed.inject(TaskStoreService);
    vi.spyOn(taskStore, 'getAllTasks').mockResolvedValue([]);
    component.quickActionError.set('Could not load tasks. Please try again.');

    await component.beginQuickTask();

    expect(component.quickActionError()).toBe('');
    expect(component.quickTaskMode()).toBe(true);
  });

  it('shows a quote from the motivational quote library', async () => {
    await component.selectMotivationalQuote();

    expect(motivationalQuotes.next).toHaveBeenCalledOnce();
    expect(motivationalStories.next).not.toHaveBeenCalled();
    expect(component.bubbleVisible()).toBe(true);
    expect(component.bubbleMessage()).toBe(
      'A little progress is still progress. Keep going!'
    );
  });

  it('speaks the selected inspirational story with its takeaway', async () => {
    await component.selectInterestingStory();

    expect(motivationalStories.next).toHaveBeenCalledOnce();
    expect(motivationalQuotes.next).not.toHaveBeenCalled();
    expect(component.bubbleMessage()).toContain('A Small Beginning.');
    expect(component.bubbleMessage()).toContain('The takeaway: Small steps matter.');
  });

  it('speaks stories without adding a takeaway when none is provided', async () => {
    motivationalStories.next.mockResolvedValue({
      id: 'story_002',
      title: 'A Curious Discovery',
      category: 'discovery',
      story: 'A researcher noticed an unexpected result.',
      takeaway: null,
      readingTimeMinutes: 1,
      sources: []
    });

    await component.selectInterestingStory();

    expect(component.bubbleMessage()).toBe(
      'A Curious Discovery. A researcher noticed an unexpected result.'
    );
  });

  it('uses the speaking animation during playback and returns to idle', async () => {
    const petState = TestBed.inject(PetStateService);
    const speech = TestBed.inject(SpeechService);
    vi.spyOn(speech, 'isSpeaking').mockResolvedValue(false);
    vi.spyOn(speech, 'speakAndWait').mockImplementation(
      async (_text, callbacks) => {
        callbacks?.onPlaybackStart?.();
        expect(petState.getState()).toBe('talking');
        callbacks?.onPlaybackEnd?.();
      }
    );

    await component['enqueueSpeech']('Hello there.', 1000);

    expect(petState.getState()).toBe('idle');
  });

  it('returns to idle when speech playback is cancelled', async () => {
    const petState = TestBed.inject(PetStateService);
    const speech = TestBed.inject(SpeechService);
    vi.spyOn(speech, 'isSpeaking').mockResolvedValue(false);
    vi.spyOn(speech, 'speakAndWait').mockImplementation(
      async (_text, callbacks) => {
        callbacks?.onPlaybackStart?.();
        callbacks?.onPlaybackCancelled?.();
      }
    );

    await component['enqueueSpeech']('Hello there.', 1000);

    expect(petState.getState()).toBe('idle');
  });

  it('keeps an active pet state while speech plays', async () => {
    const petState = TestBed.inject(PetStateService);
    const speech = TestBed.inject(SpeechService);
    petState.setState('celebrating');
    vi.spyOn(speech, 'isSpeaking').mockResolvedValue(false);
    vi.spyOn(speech, 'speakAndWait').mockImplementation(
      async (_text, callbacks) => {
        callbacks?.onPlaybackStart?.();
        expect(petState.getState()).toBe('celebrating');
        callbacks?.onPlaybackEnd?.();
      }
    );

    await component['enqueueSpeech']('Well done!', 1000);

    expect(petState.getState()).toBe('celebrating');
  });

  it('shows quote and story choices in the focused Motivation state', async () => {
    component.quickActionsVisible.set(true);
    fixture.detectChanges();

    await component.activateQuickAction(5);
    fixture.detectChanges();

    expect(component.selectedAction()?.id).toBe('motivation');
    expect(fixture.nativeElement.querySelector('.quick-wheel-sub-controls').textContent)
      .toContain('Quote');
    expect(fixture.nativeElement.querySelector('.quick-wheel-sub-controls').textContent)
      .toContain('Story');
    expect(fixture.nativeElement.querySelectorAll('.quick-wheel-sub-action')).toHaveLength(5);
  });

  it('uses opaque wheel styling for the focused task choices', async () => {
    component.quickActionsVisible.set(true);
    fixture.detectChanges();

    await component.activateQuickAction(1);
    fixture.detectChanges();

    const choices = Array.from(
      fixture.nativeElement.querySelectorAll('.quick-wheel-sub-action')
    ) as HTMLButtonElement[];
    const focusedWheel = fixture.nativeElement.querySelector('.quick-action-wheel') as HTMLElement;
    expect(choices.map(choice => choice.textContent?.trim())).toEqual([
      'Add Task',
      'Complete Task',
      'Delete / clear done',
      "Today's top task",
      'Open task list'
    ]);
    expect(getComputedStyle(choices[0]).backgroundColor).toBe('rgb(18, 22, 30)');
    expect(getComputedStyle(focusedWheel).backgroundColor).toBe('rgb(18, 22, 30)');
  });

  it('opens Quick Stash from the new wheel slice and returns with Escape', async () => {
    component.quickActionsVisible.set(true);
    fixture.detectChanges();

    await component.activateQuickAction(6);
    fixture.detectChanges();

    expect(component.quickStashMode()).toBe(true);
    expect(fixture.nativeElement.querySelector('.quick-stash-panel')).toBeTruthy();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();

    expect(component.quickStashMode()).toBe(false);
    expect(component.quickActionsVisible()).toBe(true);
  });

  it('opens the opaque Quick Notes panel and persists edits', async () => {
    component.quickActionsVisible.set(true);
    fixture.detectChanges();

    await component.activateQuickAction(7);
    fixture.detectChanges();
    expect(component.quickNotesMode()).toBe(true);
    expect(fixture.nativeElement.querySelector('.quick-notes-panel')).toBeTruthy();
    expect(
      fixture.nativeElement.querySelector('.quick-action-wheel')
        .classList.contains('quick-notes-open')
    ).toBe(true);

    component.createQuickNote();
    fixture.detectChanges();
    const note = component.notesService.activeNote();
    expect(note).toBeTruthy();
    component.updateQuickNoteContent(note!.id, 'Meeting notes\nFollow up tomorrow');
    fixture.detectChanges();

    expect(component.notesService.getTitle(component.notesService.activeNote()!))
      .toBe('Meeting notes');
    expect(localStorage.getItem('milly.quick-notes.v1'))
      .toContain('Meeting notes\\nFollow up tomorrow');
    localStorage.removeItem('milly.quick-notes.v1');
  });

  it('lets the dialogue expand and minimize without moving', () => {
    component.bubbleMessage.set('Hello from Milly.');
    component.bubbleVisible.set(true);
    component.speechBubbleMinimized.set(true);
    fixture.detectChanges();

    fixture.nativeElement.querySelector('[aria-label="Expand dialogue"]').click();
    fixture.detectChanges();

    expect(component.speechBubbleMinimized()).toBe(false);
    expect(fixture.nativeElement.querySelector('.speech-bubble-text').textContent)
      .toContain('Hello from Milly.');

    fixture.nativeElement.querySelector('[aria-label="Minimize dialogue"]').click();
    fixture.detectChanges();
    expect(component.speechBubbleMinimized()).toBe(true);
  });

  it('moves speech to the selected previous or next sentence', async () => {
    const speech = TestBed.inject(SpeechService);
    const stop = vi.spyOn(speech, 'stop').mockResolvedValue();
    const item = {
      message: 'First. Second.',
      sentences: ['First.', 'Second.'],
      sentenceIndex: 0,
      navigationVersion: 0,
      fallbackDurationMs: 4000,
      generation: 0,
      resolve: vi.fn()
    };
    component['activeSpeechItem'] = item;
    component.speechPlaybackActive.set(true);
    component.speechSentences.set(item.sentences);
    component.activeSpeechSentenceIndex.set(0);

    await component.nextSpeechSentence();
    expect(item.sentenceIndex).toBe(1);
    expect(component.currentSpeechSentence()).toBe('Second.');

    await component.previousSpeechSentence();
    expect(item.sentenceIndex).toBe(0);
    expect(component.currentSpeechSentence()).toBe('First.');
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('speaks the welcome before waiting for saved tasks', async () => {
    const taskStore = TestBed.inject(TaskStoreService);
    let resolveTasks!: (tasks: Task[]) => void;
    vi.spyOn(taskStore, 'getAllTasks').mockReturnValue(
      new Promise(resolve => {
        resolveTasks = resolve;
      })
    );

    const greeting = component['loadStartupGreeting']();
    expect(component.bubbleMessage()).toContain('Hi Sarvesh! Good to see you.');

    await Promise.resolve();
    resolveTasks([]);
    await greeting;
  });

  it('lets a newer timer readout replace the startup greeting and pending task readout', async () => {
    const taskStore = TestBed.inject(TaskStoreService);
    let resolveTasks!: (tasks: Task[]) => void;
    vi.spyOn(taskStore, 'getAllTasks').mockReturnValue(
      new Promise(resolve => {
        resolveTasks = resolve;
      })
    );

    const greeting = component['greetOnFirstShow']();
    await Promise.resolve();
    await component.readOutTimers();
    resolveTasks([{
      id: 'pending-task',
      title: 'This task should not be read',
      completed: false,
      priority: 'high',
      createdAt: new Date().toISOString()
    }]);
    await greeting;

    expect(component.bubbleMessage()).toContain('Timer 1');
    expect(component.bubbleMessage()).not.toContain('This task should not be read');
  });

  it('does not start a delayed startup greeting after a user speech request', async () => {
    const taskStore = TestBed.inject(TaskStoreService);
    const getTasks = vi.spyOn(taskStore, 'getAllTasks');

    await component.readOutTimers();
    const timerReadout = component.bubbleMessage();
    await component['greetOnFirstShow']();

    expect(component.bubbleMessage()).toBe(timerReadout);
    expect(component.bubbleMessage()).not.toContain('Hi Sarvesh');
    expect(getTasks).not.toHaveBeenCalled();
  });

});
