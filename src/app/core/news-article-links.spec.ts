import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { NewsService } from './news.service';
import { SpeechService } from './speech.service';

describe('News article links', () => {
  const cacheKey = 'milly.news.category.items.v1.All';
  const categoryKey = 'milly.news.category.v1';
  const spokenKey = 'milly.news.spoken.v1';

  beforeEach(() => {
    localStorage.removeItem(cacheKey);
    localStorage.removeItem(categoryKey);
    localStorage.removeItem(spokenKey);
    TestBed.configureTestingModule({
      providers: [{ provide: SpeechService, useValue: { muted: () => false, speak: vi.fn() } }]
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem(cacheKey);
    localStorage.removeItem(categoryKey);
    localStorage.removeItem(spokenKey);
  });

  it('extracts and caches safe article links while omitting unsafe links', async () => {
    const now = new Date().toUTCString();
    const item = (id: string, link: string) =>
      `<item><guid>${id}</guid><title>${id} - Source</title><link>${link}</link><pubDate>${now}</pubDate></item>`;
    const xml = `<rss><channel>
      ${item('safe', 'https://news.google.com/rss/articles/abc?hl=en&amp;gl=IN')}
      ${item('script', 'javascript:alert(1)')}
      ${item('spoof', 'https://news.google.com.example.org/rss/articles/abc')}
    </channel></rss>`;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: async () => xml }));
    const service = TestBed.inject(NewsService);
    await service.refreshTodayNews();

    expect(service.items().find(article => article.id === 'safe')?.link)
      .toBe('https://news.google.com/rss/articles/abc?hl=en&gl=IN');
    expect(service.items().find(article => article.id === 'script')?.link).toBeUndefined();
    expect(service.items().find(article => article.id === 'spoof')?.link).toBeUndefined();

    const reloaded = new NewsService(TestBed.inject(SpeechService));
    try {
      expect(reloaded.items().find(article => article.id === 'safe')?.link)
        .toBe('https://news.google.com/rss/articles/abc?hl=en&gl=IN');
    } finally {
      reloaded.ngOnDestroy();
    }
  });

  it('rejects unsafe links in the existing cache', () => {
    localStorage.setItem(cacheKey, JSON.stringify([{
      id: 'old', title: 'Cached', source: 'Source', topic: 'All',
      pubDate: new Date().toISOString(), spoken: false, link: 'javascript:alert(1)'
    }]));
    expect(TestBed.inject(NewsService).items()[0].link).toBeUndefined();
  });
});
