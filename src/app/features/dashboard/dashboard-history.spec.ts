import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { Dashboard } from './dashboard';

describe('Dashboard history bite', () => {
  let fixture: ComponentFixture<Dashboard>;
  let component: Dashboard;
  const fetchMock = vi.fn();

  beforeEach(async () => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        events: [
          { year: 1969, text: 'An event from history.' },
          { year: 1901, text: 'Another event from history.' },
          { year: 'invalid', text: 'Invalid event.' }
        ]
      })
    });
    vi.stubGlobal('fetch', fetchMock);
    await TestBed.configureTestingModule({ imports: [Dashboard] }).compileComponents();
    fixture = TestBed.createComponent(Dashboard);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('loads a short event for the local date and offers a different event', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    fixture.detectChanges();
    await vi.waitFor(() => expect(component.historyLoading()).toBe(false));
    fixture.detectChanges();

    const today = new Date();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    expect(fetchMock).toHaveBeenCalledWith(
      `https://en.wikipedia.org/api/rest_v1/feed/onthisday/events/${month}/${day}`,
      expect.any(Object)
    );
    expect(fixture.nativeElement.querySelector('.history-event').textContent).toContain('1969');
    expect(fixture.nativeElement.querySelector('.history-event').textContent).toContain('An event from history.');
    expect(fixture.nativeElement.querySelector('.history-footer').textContent).toContain('Wikipedia contributors');

    await component.loadHistoryBite();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.history-event').textContent).toContain('Another event from history.');
  });

  it('shows an error for an invalid feed and can retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ events: [] }) });
    fixture.detectChanges();
    await vi.waitFor(() => expect(component.historyLoading()).toBe(false));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('Could not load');
    expect(component.historyLoading()).toBe(false);

    await component.loadHistoryBite();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.history-event')).toBeTruthy();
    expect(component.historyError()).toBe('');
  });

  it('sends the displayed event to Milly without adding a menu action', async () => {
    fixture.detectChanges();
    await vi.waitFor(() => expect(component.historyLoading()).toBe(false));
    Object.defineProperty(component, 'desktopAvailable', { value: true, configurable: true });
    component.historyBite.set({
      year: -44,
      text: 'An ancient event.',
      sourceUrl: 'https://en.wikipedia.org/wiki/March_15#Events'
    });
    const listener = vi.fn();
    window.addEventListener('desktop-pet:quick-action-command', listener);
    try {
      await component.tellHistoryBite();
      expect(listener).toHaveBeenCalledOnce();
      expect((listener.mock.calls[0][0] as CustomEvent).detail).toEqual({
        action: 'history-bite',
        text: 'On this day in 44 BCE: An ancient event.'
      });
    } finally {
      window.removeEventListener('desktop-pet:quick-action-command', listener);
    }
  });
});
