import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { Dashboard } from './dashboard';
import { ContributionService } from '../../core/contribution.service';
import { NewsService } from '../../core/news.service';

describe('Dashboard Notes and Stash sections', () => {
  let component: Dashboard;
  let fixture: ComponentFixture<Dashboard>;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [Dashboard],
    }).compileComponents();

    fixture = TestBed.createComponent(Dashboard);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('creates and edits a note from the dashboard Notes tab', async () => {
    component.activeTab.set('notes');
    fixture.detectChanges();

    component.createNote();
    const note = component.notesService.activeNote();
    expect(note).toBeTruthy();
    component.updateNoteContent(note!.id, 'Dashboard note\nSaved automatically');
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('#dashboard-notes-title').textContent).toContain(
      'Quick Notes',
    );
    expect((fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement).value).toBe(
      'Dashboard note\nSaved automatically',
    );
    expect(localStorage.getItem('milly.quick-notes.v1')).toContain(
      'Dashboard note\\nSaved automatically',
    );
  });

  it('opens the Stash section from a dashboard tab', () => {
    component.activeTab.set('stash');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('#dashboard-stash-title').textContent).toContain(
      'Quick Stash',
    );
    expect(fixture.nativeElement.querySelector('.dashboard-empty').textContent).toContain(
      'Grab current clipboard',
    );
  });

  it('opens the news feed from the dashboard and can read an article', () => {
    localStorage.setItem('milly.news.items.v1', JSON.stringify([{
      id: 'news-1', title: 'News from the dashboard', source: 'Example',
      topic: 'AI', pubDate: new Date().toISOString(), spoken: false
    }]));
    fixture.detectChanges();
    const buttons = Array.from(fixture.nativeElement.querySelectorAll('.dashboard-tabs button')) as HTMLButtonElement[];
    buttons.find(button => button.textContent?.trim() === 'News')!.click();
    fixture.detectChanges();

    expect(component.activeTab()).toBe('news');
    expect(fixture.nativeElement.querySelector('app-news-feed h2').textContent).toContain("Today's News");
    expect(fixture.nativeElement.querySelector('.news-card').textContent).toContain('News from the dashboard');
    expect(fixture.nativeElement.querySelector('app-news-feed a')).toBeNull();
    const read = vi.spyOn(TestBed.inject(NewsService), 'readArticle').mockResolvedValue();
    (fixture.nativeElement.querySelector('.news-card button') as HTMLButtonElement).click();
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ id: 'news-1' }));
  });

  it('shows every exported note file rather than only the newest one', () => {
    component.activeTab.set('notes');
    component.notesService.exportFiles.set([
      { name: 'meeting.md', size: 120, modifiedAt: new Date().toISOString() },
      { name: 'shopping.txt', size: 80, modifiedAt: new Date().toISOString() },
    ]);
    fixture.detectChanges();

    const fileElements = fixture.nativeElement.querySelectorAll(
      '.dashboard-exported-file strong',
    ) as NodeListOf<HTMLElement>;
    const files = Array.from(fileElements).map((element) => element.textContent?.trim());
    expect(files).toEqual(['meeting.md', 'shopping.txt']);
  });

  it('shows the activity heatmap card and empty guidance before activity exists', () => {
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('#activity-heading')?.textContent
    ).toContain('Daily momentum');
    expect(
      fixture.nativeElement.querySelector('.activity-empty')?.textContent
    ).toContain('Complete a task');
  });

  it('renders a continuous GitHub-style yearly grid', async () => {
    const contributions = TestBed.inject(ContributionService);
    await contributions.recordTask('test-task', new Date(2026, 10, 21));
    await component.refreshContributions();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelectorAll('.activity-cell').length).toBe(371);
    expect(fixture.nativeElement.querySelectorAll('.month-labels span').length).toBe(12);
  });
});
