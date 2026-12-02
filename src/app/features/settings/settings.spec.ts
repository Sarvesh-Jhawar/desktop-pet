import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { SpeechService } from '../../core/speech.service';
import { Settings } from './settings';

describe('Settings custom body color', () => {
  const storageKey = 'desktop-pet:settings.json';

  beforeEach(async () => {
    localStorage.removeItem(storageKey);
    const muted = signal(false);
    await TestBed.configureTestingModule({
      imports: [Settings],
      providers: [
        {
          provide: SpeechService,
          useValue: {
            initialize: vi.fn().mockResolvedValue(undefined),
            muted,
            setMuted: vi.fn(async (value: boolean) => muted.set(value)),
            model: signal('kokoro'),
            setModel: vi.fn(),
            status: signal('idle'),
            errorMessage: signal(''),
            speak: vi.fn().mockResolvedValue(undefined),
            stop: vi.fn().mockResolvedValue(undefined)
          }
        }
      ]
    }).compileComponents();
  });

  afterEach(() => {
    localStorage.removeItem(storageKey);
    delete window.desktopPet;
  });

  it('saves and selects a custom six-digit hex color', async () => {
    const settings = TestBed.createComponent(Settings).componentInstance;
    settings.customColor.set('#12abef');

    await settings.applyCustomColor();

    expect(settings.currentBodyColor()).toBe('#12ABEF');
    expect(JSON.parse(localStorage.getItem(storageKey) ?? '{}').millyBodyColor)
      .toBe('#12ABEF');
  });

  it('rejects invalid hex colors without saving them', async () => {
    const settings = TestBed.createComponent(Settings).componentInstance;
    settings.customColor.set('#12ABC');

    await settings.applyCustomColor();

    expect(settings.colorError()).toContain('6-digit hex color');
    expect(localStorage.getItem(storageKey)).toBeNull();
  });

  it('supports keyboard adjustments in the spectrum picker', () => {
    const settings = TestBed.createComponent(Settings).componentInstance;
    settings.spectrumHue.set(0);
    settings.spectrumSaturation.set(100);
    settings.lightness.set(50);

    const event = new KeyboardEvent('keydown', { key: 'ArrowRight' });
    settings.onSpectrumKeydown(event);

    expect(settings.spectrumHue()).toBe(5);
    expect(settings.customColor()).toBe('#FF1500');
  });

  it('keeps wheel and interface sounds enabled by default', async () => {
    const settings = TestBed.createComponent(Settings).componentInstance;
    await settings.ngOnInit();

    expect(settings.soundsEnabled()).toBe(true);
  });

  it('lets the user turn voice back on from Settings', async () => {
    const settings = TestBed.createComponent(Settings).componentInstance;
    const speech = TestBed.inject(SpeechService);
    speech.muted.set(true);

    await settings.toggleVoiceOutput();

    expect(speech.setMuted).toHaveBeenCalledWith(false);
  });

  it('explains why the voice test cannot run while muted', async () => {
    const settings = TestBed.createComponent(Settings).componentInstance;
    const speech = TestBed.inject(SpeechService);
    speech.muted.set(true);

    await settings.testVoice();

    expect(settings.voiceSettingError()).toContain('Voice is muted');
    expect(speech.speak).not.toHaveBeenCalled();
  });

  it('lets the user select Amy from Settings', () => {
    const fixture = TestBed.createComponent(Settings);
    fixture.detectChanges();
    const select = fixture.nativeElement.querySelector(
      'select[aria-label="Voice model"]'
    ) as HTMLSelectElement;
    select.value = 'en_US-amy-medium';
    select.dispatchEvent(new Event('change'));

    expect(TestBed.inject(SpeechService).setModel).toHaveBeenCalledWith('en_US-amy-medium');
  });

  it('offers both Linnet voices in Settings', () => {
    const fixture = TestBed.createComponent(Settings);
    fixture.detectChanges();
    const select = fixture.nativeElement.querySelector(
      'select[aria-label="Voice model"]'
    ) as HTMLSelectElement;
    for (const voice of ['linnet-female', 'linnet-male']) {
      select.value = voice;
      select.dispatchEvent(new Event('change'));
      expect(TestBed.inject(SpeechService).setModel).toHaveBeenCalledWith(voice);
    }
  });
});
