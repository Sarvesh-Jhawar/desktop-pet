import { vi } from 'vitest';
import { SpeechService, splitSpeechText } from './speech.service';

describe('SpeechService', () => {
  let service: SpeechService;
  const invoke = vi.fn();
  const listen = vi.fn();
  let dispatchSpeechEvent:
    | ((event: { payload: { status: string; request_id?: number; model?: string; message?: string } }) => void)
    | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.removeItem('milly.speech-muted.v1');
    localStorage.removeItem('milly.speech-model.v1');
    dispatchSpeechEvent = undefined;
    listen.mockImplementation(
      async (
        _eventName: string,
        handler: (event: { payload: { status: string; request_id?: number; model?: string; message?: string } }) => void
      ) => {
        dispatchSpeechEvent = handler;
        return () => {};
      }
    );
    window.desktopPet = {
      invoke,
      emit: vi.fn().mockResolvedValue(undefined),
      listen,
      onWindowFocus: vi.fn(() => () => {}),
      onWindowMoved: vi.fn(() => () => {}),
      onGlobalCursorMove: vi.fn(() => () => {}),
      onCloseRequested: vi.fn(() => () => {}),
      setIgnoreMouseEvents: vi.fn().mockResolvedValue(undefined),
      moveDragging: vi.fn().mockResolvedValue(undefined),
      getPathForFile: vi.fn().mockReturnValue('')
    };
    service = new SpeechService();
  });

  afterEach(() => {
    service.ngOnDestroy();
    localStorage.removeItem('milly.speech-muted.v1');
    localStorage.removeItem('milly.speech-model.v1');
    delete window.desktopPet;
  });

  it('splits stories into individual speech sentences', () => {
    expect(
      splitSpeechText(
        'The first event happened. The second event followed! What came next?'
      )
    ).toEqual([
      'The first event happened.',
      'The second event followed!',
      'What came next?',
    ]);
    expect(splitSpeechText('Paid $2.50. Then left.'))
      .toEqual(['Paid $2.50.', 'Then left.']);
  });

  it('keeps muted speech silent while preserving the visible-text fallback', async () => {
    invoke.mockResolvedValue(12);
    await service.setMuted(true);
    const onPlaybackUnavailable = vi.fn();

    await service.speakAndWait('Visible but not spoken', { onPlaybackUnavailable });

    expect(onPlaybackUnavailable).toHaveBeenCalledOnce();
    expect(invoke).not.toHaveBeenCalled();
    expect(service.muted()).toBe(true);
  });

  it('persists and uses the selected Piper voice', async () => {
    invoke.mockResolvedValue(13);
    service.setModel('en_US-amy-medium');

    await service.speak('Hello Milly');

    expect(service.model()).toBe('en_US-amy-medium');
    expect(localStorage.getItem('milly.speech-model.v1')).toBe('en_US-amy-medium');
    expect(invoke).toHaveBeenCalledWith('speech_speak', {
      text: 'Hello Milly',
      model: 'en_US-amy-medium'
    });
  });

  it('uses a per-request Piper voice without changing the saved voice', async () => {
    invoke.mockResolvedValue(13);
    await service.speak('Read this text', undefined, 'en_GB-alba-medium');

    expect(invoke).toHaveBeenCalledWith('speech_speak', {
      text: 'Read this text',
      model: 'en_GB-alba-medium'
    });
    expect(service.model()).toBe('kokoro');
    expect(localStorage.getItem('milly.speech-model.v1')).toBeNull();
  });

  it('persists and sends the selected Linnet voice', async () => {
    invoke.mockResolvedValue(14);
    service.setModel('linnet-male');
    await service.speak('First sentence. Second sentence.');

    expect(localStorage.getItem('milly.speech-model.v1')).toBe('linnet-male');
    expect(invoke).toHaveBeenCalledWith('speech_speak', {
      text: 'First sentence. Second sentence.',
      model: 'linnet-male'
    });
  });

  it('shows a Linnet warm-up error and ignores stale voice errors', async () => {
    invoke.mockResolvedValue(undefined);
    service.setModel('linnet-female');
    await service.initialize();
    dispatchSpeechEvent?.({ payload: {
      status: 'warm_error', model: 'linnet-male', message: 'Old error'
    } });
    expect(service.errorMessage()).toBe('');
    dispatchSpeechEvent?.({ payload: {
      status: 'warm_error', model: 'linnet-female', message: 'Runtime missing'
    } });
    expect(service.status()).toBe('error');
    expect(service.errorMessage()).toBe('Runtime missing');
  });

  it('migrates the previous generic Piper preference to Alba', () => {
    service.ngOnDestroy();
    localStorage.setItem('milly.speech-model.v1', 'piper');
    service = new SpeechService();

    expect(service.model()).toBe('en_GB-alba-medium');
    expect(localStorage.getItem('milly.speech-model.v1')).toBe('piper');
  });

  it('waits for first audio before reporting playback start', async () => {
    let resolveSpeak!: (requestId: number) => void;
    invoke.mockReturnValue(
      new Promise<number>(resolve => {
        resolveSpeak = resolve;
      })
    );
    const onPlaybackStart = vi.fn();
    const onPlaybackEnd = vi.fn();
    const speakPromise = service.speakAndWait('Hello Milly', {
      onPlaybackStart,
      onPlaybackEnd
    });

    await new Promise(resolve => setTimeout(resolve, 0));
    dispatchSpeechEvent?.({ payload: { status: 'first_audio', request_id: 7 } });
    resolveSpeak(7);
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(onPlaybackStart).toHaveBeenCalledOnce();
    expect(onPlaybackEnd).not.toHaveBeenCalled();

    dispatchSpeechEvent?.({ payload: { status: 'finished', request_id: 7 } });
    await speakPromise;
    expect(onPlaybackEnd).toHaveBeenCalledOnce();
  });

  it('reports cancellation without marking playback as unavailable', async () => {
    invoke.mockResolvedValue(11);
    const onPlaybackUnavailable = vi.fn();
    const onPlaybackCancelled = vi.fn();
    const speakPromise = service.speakAndWait('Cancel me', {
      onPlaybackUnavailable,
      onPlaybackCancelled
    });

    await new Promise(resolve => setTimeout(resolve, 0));
    dispatchSpeechEvent?.({ payload: { status: 'stopped', request_id: 11 } });
    await speakPromise;

    expect(onPlaybackCancelled).toHaveBeenCalledOnce();
    expect(onPlaybackUnavailable).not.toHaveBeenCalled();
  });
});
