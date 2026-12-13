import { Injectable, OnDestroy, signal } from '@angular/core';
import { invoke, isDndActive, listen, UnlistenFn } from './desktop-bridge';

type SpeechStatus =
  | 'idle'
  | 'loading'
  | 'downloading'
  | 'synthesizing'
  | 'playing'
  | 'error';

export type SpeechModel = 'kokoro' | 'en_GB-alba-medium' | 'en_US-amy-medium'
  | 'linnet-female' | 'linnet-male';

export function isSpeechModel(value: unknown): value is SpeechModel {
  return value === 'kokoro'
    || value === 'en_GB-alba-medium'
    || value === 'en_US-amy-medium'
    || value === 'linnet-female'
    || value === 'linnet-male';
}

function normalizeSpeechModel(value: unknown): SpeechModel {
  if (value === 'piper') return 'en_GB-alba-medium';
  return isSpeechModel(value) ? value : 'kokoro';
}

interface SpeechEvent {
  status: string;
  model?: string;
  request_id?: number;
  message?: string;
  file?: string;
  downloaded_bytes?: number;
  total_bytes?: number;
  initialization_ms?: number;
  first_chunk_ms?: number;
  first_audio_ms?: number;
  request_to_first_audio_ms?: number;
  generation_ms?: number;
  request_to_playback_end_ms?: number;
}

const SPEECH_MUTED_STORAGE_KEY = 'milly.speech-muted.v1';
const SPEECH_MODEL_STORAGE_KEY = 'milly.speech-model.v1';

function getSavedSpeechModel(): SpeechModel {
  const savedModel = globalThis.localStorage.getItem(SPEECH_MODEL_STORAGE_KEY);
  return normalizeSpeechModel(savedModel);
}

export function splitSpeechText(text: string, maxSentenceLength = 900): string[] {
  const normalized = text.trim();
  if (!normalized) return [];

  const sentenceParts =
    normalized.match(/(?:[^.!?]|(?<=\d)\.(?=\d))+[.!?]+["')\]]*|(?:[^.!?]|(?<=\d)\.(?=\d))+$/g)
      ?.map(sentence => sentence.trim())
      .filter(Boolean) ?? [normalized];
  const chunks: string[] = [];

  for (const sentence of sentenceParts) {
    let remaining = sentence;
    while (remaining.length > maxSentenceLength) {
      const preferredCut = remaining.lastIndexOf(' ', maxSentenceLength);
      const cut = preferredCut > maxSentenceLength / 2
        ? preferredCut
        : maxSentenceLength;
      chunks.push(remaining.slice(0, cut).trim());
      remaining = remaining.slice(cut).trim();
    }
    if (remaining) chunks.push(remaining);
  }

  return chunks;
}

export interface SpeechPlaybackCallbacks {
  onPlaybackStart?: () => void;
  onPlaybackEnd?: () => void;
  onPlaybackUnavailable?: () => void;
  onPlaybackCancelled?: () => void;
}

@Injectable({ providedIn: 'root' })
export class SpeechService implements OnDestroy {
  readonly status = signal<SpeechStatus>('idle');
  readonly errorMessage = signal('');
  readonly activeRequest = signal(false);
  readonly muted = signal(globalThis.localStorage.getItem(SPEECH_MUTED_STORAGE_KEY) === 'true');
  readonly model = signal<SpeechModel>(getSavedSpeechModel());
  private activeRequestId?: number;
  private requestSerial = 0;
  private readonly pendingEvents = new Map<number, SpeechEvent[]>();
  private readonly playbackCallbacks = new Map<
    number,
    SpeechPlaybackCallbacks
  >();
  private readonly playbackStartedRequests = new Set<number>();
  private listener?: Promise<UnlistenFn>;
  private warmRequested = false;

  constructor() {
    globalThis.addEventListener('storage', this.onStorageChange);
  }

  ngOnDestroy(): void {
    globalThis.removeEventListener('storage', this.onStorageChange);
  }

  async setMuted(muted: boolean): Promise<void> {
    const previousMuted = this.muted();
    this.muted.set(muted);
    try {
      globalThis.localStorage.setItem(SPEECH_MUTED_STORAGE_KEY, String(muted));
    } catch (error) {
      this.muted.set(previousMuted);
      throw error;
    }
    if (muted && this.activeRequest()) await this.stop();
  }

  setModel(model: SpeechModel): void {
    if (!isSpeechModel(model)) {
      throw new Error('Unsupported speech model.');
    }
    const previousModel = this.model();
    this.model.set(model);
    try {
      globalThis.localStorage.setItem(SPEECH_MODEL_STORAGE_KEY, model);
    } catch (error) {
      this.model.set(previousModel);
      throw error;
    }
    this.errorMessage.set('');
    if (!this.activeRequest()) this.status.set('idle');
    if (this.warmRequested) {
      void invoke('speech_warm', { model }).catch(error => {
        console.warn('Could not warm the selected speech model:', error);
      });
    }
  }

  async initialize(): Promise<void> {
    this.listener ??= listen<SpeechEvent>('speech-event', ({ payload }) => {
      if (
        payload.request_id !== undefined &&
        this.activeRequestId === undefined &&
        this.activeRequest()
      ) {
        const requestEvents = this.pendingEvents.get(payload.request_id) ?? [];
        requestEvents.push(payload);
        this.pendingEvents.set(payload.request_id, requestEvents);
        return;
      }
      if (
        payload.request_id !== undefined &&
        payload.request_id !== this.activeRequestId
      ) {
        return;
      }

      this.applyEvent(payload);
    });

    try {
      await this.listener;
    } catch (error) {
      this.listener = undefined;
      throw error;
    }

    if (!this.warmRequested) {
      this.warmRequested = true;
      void invoke('speech_warm', { model: this.model() }).catch(error => {
        console.warn('Could not warm the local speech engine:', error);
      });
    }
  }

  async speak(
    text: string,
    callbacks?: SpeechPlaybackCallbacks,
    model?: SpeechModel
  ): Promise<void> {
    if (this.muted() || isDndActive()) {
      callbacks?.onPlaybackUnavailable?.();
      return;
    }
    const normalizedText = text.trim();
    if (!normalizedText) {
      throw new Error('Speech text cannot be empty.');
    }

    await this.initialize();
    if (this.muted()) {
      callbacks?.onPlaybackUnavailable?.();
      return;
    }
    const requestSerial = ++this.requestSerial;
    if (this.activeRequestId !== undefined) {
      this.playbackCallbacks
        .get(this.activeRequestId)
        ?.onPlaybackCancelled?.();
      this.clearPlaybackCallbacks(this.activeRequestId);
    }
    this.activeRequestId = undefined;
    this.pendingEvents.clear();
    this.errorMessage.set('');
    this.status.set('loading');
    this.activeRequest.set(true);
    try {
      const requestId = await invoke<number>('speech_speak', {
        text: normalizedText,
        model: model ?? this.model()
      });
      if (requestSerial !== this.requestSerial) {
        callbacks?.onPlaybackCancelled?.();
        return;
      }
      this.activeRequestId = requestId;
      if (callbacks) {
        this.playbackCallbacks.set(requestId, callbacks);
      }
      const requestEvents = this.pendingEvents.get(requestId) ?? [];
      this.pendingEvents.clear();
      for (const pendingEvent of requestEvents) {
        this.applyEvent(pendingEvent);
      }
      if (this.muted() && this.activeRequestId === requestId) {
        await this.stop();
      }
    } catch (error) {
      if (requestSerial !== this.requestSerial) {
        return;
      }
      this.status.set('error');
      this.activeRequest.set(false);
      this.errorMessage.set(String(error));
      throw error;
    }
  }

  async speakAndWait(
    text: string,
    callbacks?: SpeechPlaybackCallbacks,
    model?: SpeechModel
  ): Promise<void> {
    if (this.muted()) {
      callbacks?.onPlaybackUnavailable?.();
      return;
    }
    let resolvePlayback!: () => void;
    const playbackComplete = new Promise<void>(resolve => {
      resolvePlayback = resolve;
    });
    const wrappedCallbacks: SpeechPlaybackCallbacks = {
      onPlaybackStart: callbacks?.onPlaybackStart,
      onPlaybackEnd: () => {
        callbacks?.onPlaybackEnd?.();
        resolvePlayback();
      },
      onPlaybackUnavailable: () => {
        callbacks?.onPlaybackUnavailable?.();
        resolvePlayback();
      },
      onPlaybackCancelled: () => {
        callbacks?.onPlaybackCancelled?.();
        resolvePlayback();
      }
    };

    try {
      await this.speak(text, wrappedCallbacks, model);
      await playbackComplete;
    } catch (error) {
      resolvePlayback();
      throw error;
    }
  }

  async stop(): Promise<void> {
    const stoppedRequestId = this.activeRequestId;
    this.requestSerial += 1;
    this.pendingEvents.clear();
    try {
      await invoke('speech_stop');
      this.activeRequestId = undefined;
      this.status.set('idle');
      this.activeRequest.set(false);
      if (stoppedRequestId !== undefined) {
        this.playbackCallbacks
          .get(stoppedRequestId)
          ?.onPlaybackCancelled?.();
        this.clearPlaybackCallbacks(stoppedRequestId);
      }
    } catch (error) {
      const requestStillActive =
        stoppedRequestId !== undefined &&
        this.playbackCallbacks.has(stoppedRequestId);
      this.activeRequestId = requestStillActive ? stoppedRequestId : undefined;
      this.status.set('error');
      this.activeRequest.set(requestStillActive);
      this.errorMessage.set(String(error));
      throw error;
    }
  }

  isSpeaking(): Promise<boolean> {
    return invoke<boolean>('speech_is_speaking');
  }

  private applyEvent(payload: SpeechEvent): void {
    if (
      payload.request_id === undefined &&
      payload.status !== 'warm_ready' && payload.status !== 'warm_error'
    ) return;
    if (
      payload.request_id === undefined && payload.model !== undefined &&
      payload.model !== this.model()
    ) return;
    const requestId = payload.request_id;
    const callbacks =
      requestId === undefined
        ? undefined
        : this.playbackCallbacks.get(requestId);

    switch (payload.status) {
      case 'loading':
        this.status.set('loading');
        this.errorMessage.set('');
        break;
      case 'warm_ready':
        if (!this.activeRequest()) {
          this.status.set('idle');
          this.errorMessage.set('');
        }
        break;
      case 'warm_error':
        if (!this.activeRequest()) {
          this.status.set('error');
          this.errorMessage.set(payload.message ?? 'Voice model could not be loaded.');
        }
        break;
      case 'downloading':
        this.status.set('downloading');
        break;
      case 'model_ready':
      case 'synthesizing':
        this.status.set('synthesizing');
        break;
      case 'first_audio':
        if (requestId !== undefined) {
          this.playbackStartedRequests.add(requestId);
        }
        callbacks?.onPlaybackStart?.();
        this.status.set('playing');
        break;
      case 'finished':
        this.status.set('idle');
        this.activeRequest.set(false);
        if (requestId !== undefined) {
          if (this.playbackStartedRequests.has(requestId)) {
            callbacks?.onPlaybackEnd?.();
          } else {
            callbacks?.onPlaybackUnavailable?.();
          }
          this.clearPlaybackCallbacks(requestId);
        }
        break;
      case 'stopped':
        this.status.set('idle');
        this.activeRequest.set(false);
        if (requestId !== undefined) {
          callbacks?.onPlaybackCancelled?.();
          this.clearPlaybackCallbacks(requestId);
        }
        break;
      case 'error':
        this.status.set('error');
        this.activeRequest.set(false);
        this.errorMessage.set(payload.message ?? 'Speech could not be played.');
        if (requestId !== undefined) {
          if (this.playbackStartedRequests.has(requestId)) {
            callbacks?.onPlaybackEnd?.();
          } else {
            callbacks?.onPlaybackUnavailable?.();
          }
          this.clearPlaybackCallbacks(requestId);
        }
        break;
    }
  }

  private clearPlaybackCallbacks(requestId: number): void {
    this.playbackCallbacks.delete(requestId);
    this.playbackStartedRequests.delete(requestId);
  }

  private onStorageChange = (event: StorageEvent): void => {
    if (event.key === SPEECH_MODEL_STORAGE_KEY) {
      this.model.set(normalizeSpeechModel(event.newValue));
      return;
    }
    if (event.key !== SPEECH_MUTED_STORAGE_KEY) return;
    const muted = event.newValue === 'true';
    this.muted.set(muted);
    if (muted && this.activeRequest()) {
      void this.stop().catch(error => {
        console.error('Could not stop speech after voice was muted:', error);
      });
    }
  };
}
