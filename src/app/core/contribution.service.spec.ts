import { TestBed } from '@angular/core/testing';
import { ContributionService } from './contribution.service';

describe('ContributionService', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [ContributionService]
    });
  });

  afterEach(() => localStorage.clear());

  it('counts tasks and focus sessions by local date', async () => {
    const service = TestBed.inject(ContributionService);
    const date = new Date(2026, 10, 21, 12);

    await service.recordTask('task-1', date);
    await service.recordFocusSession('timer-1', date);
    await service.recordFocusSession('timer-2', date);

    const days = await service.getDailyContributions(2026);
    expect(days).toEqual([
      {
        date: '2026-11-21',
        tasks: 1,
        focusSessions: 2,
        total: 3
      }
    ]);
    expect(await service.getRecordedYears()).toEqual([2026]);
  });

  it('removes task contribution when the task is completed again incorrectly', async () => {
    const service = TestBed.inject(ContributionService);
    await service.recordTask('task-1');
    await service.removeTask('task-1');

    expect(await service.getEntries()).toEqual([]);
  });
});
