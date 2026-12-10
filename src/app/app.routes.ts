import { Routes } from '@angular/router';
import { Pet } from './features/pet/pet';
import { Settings } from './features/settings/settings';
import { TaskList } from './features/task-list/task-list';

import { Reminders } from './features/reminders/reminders';
import { Dashboard } from './features/dashboard/dashboard';
import { Timer } from './features/timer/timer';
import { QuickCapture } from './features/quick-capture/quick-capture';

export const routes: Routes = [
	{ path: '', component: Pet },
	{ path: 'quick-actions', component: Pet },
	{ path: 'dashboard', component: Dashboard },
	{ path: 'news', loadComponent: () => import('./features/news/news-feed').then(m => m.NewsFeedComponent) },
	{ path: 'settings', component: Settings },
	{ path: 'tasks', component: TaskList },
	{ path: 'timer', component: Timer },
	{ path: 'reminders', component: Reminders },
	{ path: 'quick-capture', component: QuickCapture }
];
