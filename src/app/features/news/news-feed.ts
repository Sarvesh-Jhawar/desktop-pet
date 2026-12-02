import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, Input, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { emit, isDesktopRuntime } from '../../core/desktop-bridge';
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
  readonly desktop = isDesktopRuntime();
  private midnightTimer?: ReturnType<typeof setTimeout>;

  ngOnInit(): void {
    if (!this.news.items().length) void this.news.refreshTodayNews();
    this.scheduleMidnightRefresh();
  }

  ngOnDestroy(): void {
    clearTimeout(this.midnightTimer);
  }

  private scheduleMidnightRefresh(): void {
    const nextDay = new Date();
    nextDay.setHours(24, 0, 0, 0);
    this.midnightTimer = setTimeout(() => {
      void this.news.refreshTodayNews();
      this.scheduleMidnightRefresh();
    }, nextDay.getTime() - Date.now());
  }

  addTopic(): void {
    const topic = this.customTopic().trim();
    if (!topic) return;
    this.news.addKeyword(topic);
    this.customTopic.set('');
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
