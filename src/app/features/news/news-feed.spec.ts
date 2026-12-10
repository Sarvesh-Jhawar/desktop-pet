import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { NewsService } from '../../core/news.service';
import type { NewsArticle } from '../../core/news.service';
import { NewsFeedComponent } from './news-feed';

describe('NewsFeedComponent', () => {
  let fixture: ComponentFixture<NewsFeedComponent>;
  const article = {
    id: 'one',
    title: 'A new discovery',
    source: 'Example',
    topic: 'All',
    pubDate: new Date().toISOString(),
    spoken: false,
    link: 'https://news.google.com/rss/articles/example'
  };
  const news = {
    categories: ['All', 'My Keywords'],
    activeCategory: signal('All'),
    keywords: signal<string[]>([]),
    items: signal<NewsArticle[]>([article]),
    loading: signal(false),
    error: signal(''),
    addKeyword: vi.fn((keyword: string) => news.keywords.update(items => [...items, keyword])),
    removeKeyword: vi.fn(),
    selectCategory: vi.fn(),
    refreshTodayNews: vi.fn().mockResolvedValue(undefined),
    readArticle: vi.fn().mockResolvedValue(undefined)
  };

  beforeEach(async () => {
    news.activeCategory.set('All');
    news.keywords.set([]);
    news.items.set([article]);
    news.loading.set(false);
    news.error.set('');
    vi.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [NewsFeedComponent],
      providers: [{ provide: NewsService, useValue: news }]
    }).compileComponents();
    fixture = TestBed.createComponent(NewsFeedComponent);
    fixture.detectChanges();
  });

  it('shows headline details and sends Tell Out to the existing speech action', () => {
    const card = fixture.nativeElement.querySelector('.news-card') as HTMLElement;
    expect(card.textContent).toContain('A new discovery');
    expect(card.textContent).toContain('Example');
    (card.querySelector('button') as HTMLButtonElement).click();
    expect(news.readArticle).toHaveBeenCalledWith(article);
  });

  it('links to the article and keeps Tell Out separate', () => {
    const link = fixture.nativeElement.querySelector('.news-card a') as HTMLAnchorElement;
    expect(link.href).toBe(article.link);
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
    expect(link.getAttribute('aria-label')).toContain(article.title);

    news.items.set([{ ...article, link: undefined }]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.news-card a')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Article link unavailable');
  });

  it('opens article links through the desktop bridge', async () => {
    const previous = Object.getOwnPropertyDescriptor(window, 'desktopPet');
    const invoke = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, 'desktopPet', { configurable: true, value: { invoke } });
    Object.defineProperty(fixture.componentInstance, 'desktop', { configurable: true, value: true });
    try {
      const event = new MouseEvent('click', { cancelable: true });
      await fixture.componentInstance.openArticle(event, article.link);
      expect(event.defaultPrevented).toBe(true);
      expect(invoke).toHaveBeenCalledWith('news:open-article', { url: article.link });
    } finally {
      if (previous) Object.defineProperty(window, 'desktopPet', previous);
      else Reflect.deleteProperty(window, 'desktopPet');
    }
  });

  it('refreshes older cached headlines that do not have links', () => {
    news.items.set([{ ...article, link: undefined }]);
    const olderFeed = TestBed.createComponent(NewsFeedComponent);
    olderFeed.detectChanges();
    expect(news.refreshTodayNews).toHaveBeenCalledOnce();
    olderFeed.destroy();
  });

  it('guides users when adding a keyword and prevents duplicates', () => {
    fixture.componentInstance.updateTopic('ISRO');
    fixture.componentInstance.addTopic();
    fixture.detectChanges();
    expect(news.keywords()).toEqual(['ISRO']);
    expect(fixture.nativeElement.textContent).toContain('Select My Keywords');

    fixture.componentInstance.updateTopic('isro');
    fixture.componentInstance.addTopic();
    fixture.detectChanges();
    expect(news.addKeyword).toHaveBeenCalledTimes(1);
    expect(fixture.nativeElement.textContent).toContain('already in your keywords');
  });

  it('explains empty keyword results and offers a retry for an error', () => {
    news.items.set([]);
    news.activeCategory.set('My Keywords');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Add a keyword above');

    news.error.set('Connection failed.');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('Connection failed.');
    (fixture.nativeElement.querySelector('.news-error button') as HTMLButtonElement).click();
    expect(news.refreshTodayNews).toHaveBeenCalledOnce();
  });
});
