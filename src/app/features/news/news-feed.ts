import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, Input, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { emit, invoke, isDesktopRuntime } from '../../core/desktop-bridge';
import { NewsArticle, NewsService } from '../../core/news.service';

@Component({
  selector: 'app-news-feed',
  imports: [DatePipe, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './news-feed.html',
  styleUrl: './news-feed.css'
})
export class NewsFeedComponent implements OnInit, OnDestroy {
  @Input() embedded = false;
  readonly news = inject(NewsService);
  readonly customTopic = signal('');
  readonly keywordMessage = signal('');
  readonly today = signal(new Date());
  readonly desktop = isDesktopRuntime();
  private midnightTimer?: ReturnType<typeof setTimeout>;

  ngOnInit(): void {
    const items = this.news.items();
    if (!items.length || items.every(item => !item.link)) void this.news.refreshTodayNews();
    this.scheduleMidnightRefresh();
  }

  ngOnDestroy(): void {
    clearTimeout(this.midnightTimer);
  }

  private scheduleMidnightRefresh(): void {
    const nextDay = new Date();
    nextDay.setHours(24, 0, 0, 0);
    this.midnightTimer = setTimeout(() => {
      this.today.set(new Date());
      void this.news.refreshTodayNews();
      this.scheduleMidnightRefresh();
    }, nextDay.getTime() - Date.now());
  }

  addTopic(): void {
    const topic = this.customTopic().trim();
    if (!topic) {
      this.keywordMessage.set('Enter a keyword to add it.');
      return;
    }
    if (this.news.keywords().some(keyword => keyword.toLowerCase() === topic.toLowerCase())) {
      this.keywordMessage.set(`“${topic}” is already in your keywords.`);
      return;
    }
    this.news.addKeyword(topic);
    if (this.news.keywords().includes(topic)) {
      this.customTopic.set('');
      this.keywordMessage.set(`Added “${topic}”. Select My Keywords to see matching stories.`);
    }
  }

  updateTopic(value: string): void {
    this.customTopic.set(value);
    this.keywordMessage.set('');
  }

  async openArticle(event: MouseEvent, link: string): Promise<void> {
    if (!this.desktop) return;
    event.preventDefault();
    try {
      await invoke('news:open-article', { url: link });
    } catch (error) {
      console.error('Could not open news article:', error);
      this.news.error.set('Could not open the article. Please try again.');
    }
  }

  async tellOut(article: NewsArticle): Promise<void> {
    if (!this.desktop) {
      await this.news.readArticle(article);
      return;
    }
    try {
      await emit('quick-action-command', { action: 'news-article', article });
    } catch (error) {
      console.error('Could not send news to Milly:', error);
      this.news.error.set('Could not send this headline to Milly.');
    }
  }
}
