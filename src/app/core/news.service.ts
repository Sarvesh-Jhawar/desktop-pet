import { Injectable, OnDestroy, signal } from '@angular/core';
import { invoke, isDesktopRuntime, isDndActive } from './desktop-bridge';
import { SpeechService } from './speech.service';

export interface NewsArticle {
  id: string;
  title: string;
  source: string;
  topic: string;
  pubDate: string;
  spoken: boolean;
  link?: string;
}

function newsArticleLink(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 8192 || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.hostname !== 'news.google.com' ||
      url.port || url.username || url.password || !/^\/(?:rss\/)?articles\/[^/]+/.test(url.pathname)) {
    return undefined;
  }
  return url.href;
}

export type NewsCategory =
  | 'All' | 'Tech' | 'Business & Markets' | 'India' | 'World'
  | 'Sports' | 'Science' | 'Entertainment' | 'Health' | 'My Keywords';

const CATEGORIES: NewsCategory[] = [
  'All', 'Tech', 'Business & Markets', 'India', 'World',
  'Sports', 'Science', 'Entertainment', 'Health', 'My Keywords'
];
const TOPIC_CODES: Partial<Record<NewsCategory, string>> = {
  Tech: 'TECHNOLOGY', 'Business & Markets': 'BUSINESS', India: 'NATION',
  World: 'WORLD', Sports: 'SPORTS', Science: 'SCIENCE',
  Entertainment: 'ENTERTAINMENT', Health: 'HEALTH'
};
const TOPICS_KEY = 'milly.news.topics.v1';
const CATEGORY_KEY = 'milly.news.category.v1';
const CACHE_PREFIX = 'milly.news.category.items.v1.';
const SPOKEN_KEY = 'milly.news.spoken.v1';

type NewsDelivery = (text: string, onPlaybackStart: () => void) => Promise<void>;

@Injectable({ providedIn: 'root' })
export class NewsService implements OnDestroy {
  readonly categories = CATEGORIES;
  readonly keywords = signal<string[]>(this.loadKeywords());
  readonly activeCategory = signal<NewsCategory>(this.loadCategory());
  readonly items = signal<NewsArticle[]>(this.loadItems(this.activeCategory()));
  readonly loading = signal(false);
  readonly error = signal('');

  private refreshId = 0;

  constructor(private readonly speech: SpeechService) {
    window.addEventListener('storage', this.onStorageChange);
  }

  ngOnDestroy(): void {
    window.removeEventListener('storage', this.onStorageChange);
  }

  private readonly onStorageChange = (event: StorageEvent): void => {
    if (event.key === CATEGORY_KEY) {
      this.refreshId++;
      this.loading.set(false);
      this.activeCategory.set(this.loadCategory());
      this.items.set(this.loadItems(this.activeCategory()));
    } else if (event.key === TOPICS_KEY) {
      this.keywords.set(this.loadKeywords());
      if (this.activeCategory() === 'My Keywords') {
        this.refreshId++;
        this.loading.set(false);
        this.items.set([]);
      }
    } else if (event.key === `${CACHE_PREFIX}${this.activeCategory()}` || event.key === SPOKEN_KEY) {
      this.items.set(this.loadItems(this.activeCategory()));
    }
  };

  private loadKeywords(): string[] {
    try {
      const raw = localStorage.getItem(TOPICS_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every(t => typeof t === 'string')) {
        return Array.from(new Set(parsed.map(t => t.trim()).filter(Boolean)));
      }
      throw new Error('Invalid saved news keywords.');
    } catch (error) {
      console.error('Could not load news keywords:', error);
      return [];
    }
  }

  private loadCategory(): NewsCategory {
    const saved = localStorage.getItem(CATEGORY_KEY);
    return CATEGORIES.find(category => category === saved) ?? 'All';
  }

  private isToday(date: Date): boolean {
    const now = new Date();
    return !Number.isNaN(date.getTime()) &&
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  }

  private loadSpoken(): Set<string> {
    try {
      const raw = localStorage.getItem(SPOKEN_KEY);
      if (!raw) return new Set();
      const saved: unknown = JSON.parse(raw);
      if (typeof saved !== 'object' || saved === null ||
          !('date' in saved) || typeof saved.date !== 'string' ||
          !('ids' in saved) || !Array.isArray(saved.ids) ||
          !saved.ids.every(id => typeof id === 'string')) {
        throw new Error('Invalid saved news reading status.');
      }
      return this.isToday(new Date(saved.date)) ? new Set(saved.ids) : new Set();
    } catch (error) {
      console.error('Could not load news reading status:', error);
      return new Set();
    }
  }

  private loadItems(category: NewsCategory): NewsArticle[] {
    try {
      const raw = localStorage.getItem(`${CACHE_PREFIX}${category}`);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error('Invalid saved news items.');
      const spoken = this.loadSpoken();
      return parsed.filter((item): item is NewsArticle =>
        item && typeof item.id === 'string' && typeof item.title === 'string' &&
        typeof item.source === 'string' && typeof item.topic === 'string' &&
        typeof item.pubDate === 'string' && this.isToday(new Date(item.pubDate))
      ).map(item => ({ ...item, link: newsArticleLink(item.link), spoken: spoken.has(item.id) }));
    } catch (error) {
      console.error('Could not load saved news:', error);
      return [];
    }
  }

  selectCategory(category: NewsCategory): void {
    if (category === this.activeCategory()) return;
    try {
      localStorage.setItem(CATEGORY_KEY, category);
      this.activeCategory.set(category);
      this.items.set(this.loadItems(category));
      void this.refreshTodayNews();
    } catch (error) {
      console.error('Could not select news category:', error);
      this.error.set('Could not select the news category.');
    }
  }

  addKeyword(raw: string): void {
    const keyword = raw.trim();
    if (!keyword || this.keywords().some(item => item.toLowerCase() === keyword.toLowerCase())) return;
    this.saveKeywords([...this.keywords(), keyword]);
  }

  removeKeyword(keyword: string): void {
    this.saveKeywords(this.keywords().filter(item => item !== keyword));
  }

  saveTopics(topics: string[]): void {
    this.saveKeywords(Array.from(new Set(topics.map(topic => topic.trim()).filter(Boolean))));
  }

  private saveKeywords(keywords: string[]): void {
    try {
      localStorage.setItem(TOPICS_KEY, JSON.stringify(keywords));
      localStorage.removeItem(`${CACHE_PREFIX}My Keywords`);
      this.keywords.set(keywords);
      if (this.activeCategory() === 'My Keywords') {
        this.items.set([]);
        void this.refreshTodayNews();
      }
    } catch (error) {
      console.error('Could not save news keywords:', error);
      this.error.set('Could not save news keywords.');
    }
  }

  async refreshTodayNews(): Promise<void> {
    const requestId = ++this.refreshId;
    const category = this.activeCategory();
    const keywords = [...this.keywords()];
    this.items.set(this.loadItems(category));
    this.error.set('');
    if (category === 'My Keywords' && !keywords.length) {
      this.items.set([]);
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    try {
      const xml = await this.fetchXml(category, keywords);
      const doc = new DOMParser().parseFromString(xml, 'text/xml');
      if (doc.querySelector('parsererror')) throw new Error('Invalid news feed XML.');
      const spoken = this.loadSpoken();
      const articles = new Map<string, NewsArticle>();
      for (const node of Array.from(doc.querySelectorAll('item'))) {
        const rawTitle = (node.querySelector('title')?.textContent ?? '').trim();
        const date = new Date((node.querySelector('pubDate')?.textContent ?? '').trim());
        const id = (node.querySelector('guid')?.textContent || rawTitle).trim();
        if (!rawTitle || !id || !this.isToday(date) || articles.has(id)) continue;
        const parts = rawTitle.split(' - ');
        const suffix = parts.length > 1 ? parts.pop()!.trim() : '';
        const source = (node.querySelector('source')?.textContent ?? '').trim() || suffix || 'News';
        const title = parts.join(' - ').trim();
        if (!title) continue;
        articles.set(id, {
          id, title, source, topic: category, pubDate: date.toISOString(),
          spoken: spoken.has(id), link: newsArticleLink(node.querySelector('link')?.textContent?.trim())
        });
      }
      if (requestId !== this.refreshId) return;
      const items = Array.from(articles.values()).sort((a, b) => Date.parse(b.pubDate) - Date.parse(a.pubDate));
      localStorage.setItem(`${CACHE_PREFIX}${category}`, JSON.stringify(items));
      this.items.set(items);
    } catch (error) {
      if (requestId !== this.refreshId) return;
      console.error('Could not refresh today’s news:', error);
      this.error.set(isDesktopRuntime()
        ? 'Could not refresh news. Check your connection and try again.'
        : 'Could not refresh news. Browser preview may be blocked by CORS.');
    } finally {
      if (requestId === this.refreshId) this.loading.set(false);
    }
  }

  async speakNextNews(
    shouldSpeak: () => boolean = () => true,
    deliver?: NewsDelivery
  ): Promise<void> {
    this.items.set(this.loadItems(this.activeCategory()));
    if (!this.items().length) await this.refreshTodayNews();
    if (!shouldSpeak() || isDndActive()) return;
    const list = this.items().filter(item => this.isToday(new Date(item.pubDate)))
      .sort((a, b) => Date.parse(b.pubDate) - Date.parse(a.pubDate))
      .slice(0, 5);
    if (list.length) {
      const headlines = list.map(article =>
        `${article.topic} news from ${article.source}: ${article.title.replace(/[.!?]+$/, '')}`
      );
      await this.deliverNews(`${headlines.join('. Another news: ')}.`, list.map(article => article.id), deliver);
    } else if (!this.error()) {
      const message = this.activeCategory() === 'My Keywords' && !this.keywords().length
        ? 'Add a keyword to see your news.' : 'No news fetched for today yet.';
      if (deliver) await deliver(message, () => {});
      else await this.speak(message);
    }
  }

  async readNextOrLatestNews(
    shouldSpeak: () => boolean = () => true,
    deliver?: NewsDelivery
  ): Promise<void> {
    await this.speakNextNews(shouldSpeak, deliver);
  }

  async speakItem(article: NewsArticle, deliver?: NewsDelivery): Promise<void> {
    if (!this.isToday(new Date(article.pubDate))) {
      this.error.set('That headline is no longer from today. Refresh the feed.');
      return;
    }
    const message = `${article.topic} news from ${article.source}: ${article.title}`;
    await this.deliverNews(message, [article.id], deliver);
  }

  private async deliverNews(message: string, ids: string[], deliver?: NewsDelivery): Promise<void> {
    this.error.set('');
    if (deliver) {
      let marked = false;
      await deliver(message, () => {
        if (!marked) {
          marked = true;
          this.markSpoken(ids);
        }
      });
    } else if (await this.speak(message)) {
      this.markSpoken(ids);
    }
  }

  async readArticle(article: NewsArticle): Promise<void> {
    await this.speakItem(article);
  }

  private markSpoken(ids: string[]): void {
    try {
      const spoken = this.loadSpoken();
      for (const id of ids) spoken.add(id);
      localStorage.setItem(SPOKEN_KEY, JSON.stringify({ date: new Date().toISOString(), ids: [...spoken] }));
      this.items.set(this.loadItems(this.activeCategory()));
    } catch (error) {
      console.error('Could not save spoken news:', error);
      this.error.set('Could not save news reading status.');
    }
  }

  private async speak(text: string): Promise<boolean> {
    try {
      if (this.speech.muted()) {
        this.error.set('Voice is muted. Turn it on to hear news.');
        return false;
      }
      await this.speech.speak(text);
      return true;
    } catch (error) {
      console.error('Could not speak news:', error);
      this.error.set('Could not speak news. Please try again.');
      return false;
    }
  }

  private async fetchXml(category: NewsCategory, keywords: string[]): Promise<string> {
    const params = 'hl=en-IN&gl=IN&ceid=IN:en';
    let url: string;
    if (category === 'My Keywords') {
      const query = `(${keywords.map(keyword => `"${keyword.replace(/"/g, '')}"`).join(' OR ')}) when:1d`;
      if (isDesktopRuntime()) return invoke<string>('news:fetch', { query });
      url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&${params}`;
    } else {
      const code = TOPIC_CODES[category];
      if (isDesktopRuntime()) return invoke<string>('news:fetch', { topic: code ?? 'ALL' });
      url = code
        ? `https://news.google.com/rss/headlines/section/topic/${code}?${params}`
        : `https://news.google.com/rss?${params}`;
    }
    const response = await fetch(url);
    if (!response.ok) throw new Error(`News fetch failed: ${response.status}`);
    return response.text();
  }
}
