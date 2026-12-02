import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { NewsService } from './news.service';
import { SpeechService } from './speech.service';

describe('NewsService', () => {
  let service: NewsService;
  const speech = { speak: vi.fn(), muted: vi.fn() };
  const topicKey = 'milly.news.topics.v1';
  const itemsKey = 'milly.news.items.v1';

  const item = (id: string, title: string, date: Date) =>
    `<item><guid>${id}</guid><title>${title}</title><pubDate>${date.toUTCString()}</pubDate></item>`;

  beforeEach(() => {
    localStorage.removeItem(topicKey);
    localStorage.removeItem(itemsKey);
    speech.speak.mockReset().mockResolvedValue(undefined);
    speech.muted.mockReset().mockReturnValue(false);
    TestBed.configureTestingModule({
      providers: [{ provide: SpeechService, useValue: speech }]
    });
    service = TestBed.inject(NewsService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.removeItem(topicKey);
    localStorage.removeItem(itemsKey);
  });

  it('filters to today, deduplicates, sorts, and preserves spoken state on refresh', async () => {
    const now = new Date();
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12);
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12);
    const xml = `<rss><channel>
      ${item('a', 'AI headline - Example', now)}
      ${item('a', 'Duplicate - Example', now)}
      ${item('old', 'Old - Example', yesterday)}
      ${item('future', 'Future - Example', tomorrow)}
      ${item('b', 'Another headline', new Date(now.getFullYear(), now.getMonth(), now.getDate()))}
    </channel></rss>`;
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => xml });
    vi.stubGlobal('fetch', fetchMock);

    await service.refreshTodayNews();
    expect(service.items().map(article => article.id)).toEqual(['a', 'b']);
    expect(service.items()[1].title).toBe('Another headline');
    expect(decodeURIComponent(fetchMock.mock.calls[0][0])).toContain('when:1d');
    await service.readNextOrLatestNews();
    expect(speech.speak).toHaveBeenCalledWith(
      'AI news from Example: AI headline. Another news: AI news from News: Another headline.'
    );
    await service.refreshTodayNews();
    expect(service.items().every(article => article.spoken)).toBe(true);
    await service.readNextOrLatestNews();
    expect(speech.speak).toHaveBeenCalledTimes(2);
  });

  it('reads only the five latest headlines, separated by another news', async () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const xml = `<rss><channel>${[0, 1, 2, 3, 4, 5]
      .map(i => item(`${i}`, `AI headline ${i} - Source`, new Date(today.getTime() + i * 1000)))
      .join('')}</channel></rss>`;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: async () => xml }));

    await service.readNextOrLatestNews();

    expect(speech.speak).toHaveBeenCalledWith(
      [5, 4, 3, 2, 1].map(i => `AI news from Source: AI headline ${i}`).join('. Another news: ') + '.'
    );
    expect(service.items().filter(article => article.spoken).map(article => article.id))
      .toEqual(['5', '4', '3', '2', '1']);
    expect(service.items()[5].spoken).toBe(false);
  });

  it('ignores stale requests after topics change', async () => {
    let resolveFirst!: (value: { ok: boolean; text: () => Promise<string> }) => void;
    const first = new Promise<{ ok: boolean; text: () => Promise<string> }>(resolve => resolveFirst = resolve);
    const latest = `<rss><channel>${item('new', 'Cricket - Source', new Date())}</channel></rss>`;
    vi.stubGlobal('fetch', vi.fn()
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce({ ok: true, text: async () => latest }));
    const oldRequest = service.refreshTodayNews();
    service.saveTopics(['Cricket']);
    await vi.waitFor(() => expect(service.loading()).toBe(false));
    resolveFirst({ ok: true, text: async () => `<rss><channel>${item('old', 'AI - Source', new Date())}</channel></rss>` });
    await oldRequest;
    expect(service.items().map(article => article.id)).toEqual(['new']);
    expect(JSON.parse(localStorage.getItem(topicKey)!)).toEqual(['Cricket']);
  });

  it('reports fetch failures and does not mark headlines spoken while muted', async () => {
    const xml = `<rss><channel>${item('a', 'AI - Source', new Date())}</channel></rss>`;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, text: async () => xml })
      .mockRejectedValueOnce(new Error('offline')));
    await service.refreshTodayNews();
    speech.muted.mockReturnValue(true);
    await service.readNextOrLatestNews();
    expect(service.items()[0].spoken).toBe(false);
    expect(service.error()).toContain('muted');
    await service.refreshTodayNews();
    expect(service.error()).toContain('Could not refresh');
    expect(service.items()).toHaveLength(1);
  });

  it('does not interrupt a newer read-out after a delayed news fetch', async () => {
    let resolveFetch!: (value: { ok: boolean; text: () => Promise<string> }) => void;
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(resolve => resolveFetch = resolve)));
    let active = true;
    const reading = service.readNextOrLatestNews(() => active);
    active = false;
    resolveFetch({
      ok: true,
      text: async () => `<rss><channel>${item('a', 'AI - Source', new Date())}</channel></rss>`
    });
    await reading;
    expect(speech.speak).not.toHaveBeenCalled();
    expect(service.items()[0].spoken).toBe(false);
  });

  it('marks delivered headlines spoken only when playback starts', async () => {
    const xml = `<rss><channel>${item('a', 'AI headline - Source', new Date())}</channel></rss>`;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: async () => xml }));
    await service.readNextOrLatestNews(() => true, async () => {});
    expect(service.items()[0].spoken).toBe(false);

    await service.readNextOrLatestNews(() => true, async (message, onPlaybackStart) => {
      expect(message).toContain('AI headline');
      onPlaybackStart();
    });
    expect(service.items()[0].spoken).toBe(true);
    expect(speech.speak).not.toHaveBeenCalled();
  });
});
