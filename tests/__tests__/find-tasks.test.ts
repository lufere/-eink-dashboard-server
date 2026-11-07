import { promises as fs } from 'fs';
import { execFile } from 'child_process';
import path from 'path';
import { findTasks, FindTasksInput } from '../../src/services/find-tasks';
import {
	MASTER_TASKLIST_PATH,
	ROUTE_TO_OBSIDIAN,
} from '../../src/constants/constants';
import { FILE_PATHS } from '../../src/constants/File-path-mappings';
import { getDailyNotePath } from '../../src/utils/task-day';

jest.mock('fs', () => ({
	promises: { readFile: jest.fn(), writeFile: jest.fn() },
}));
jest.mock('child_process', () => ({ execFile: jest.fn() }));

const readFile = fs.readFile as jest.Mock;
let files: Map<string, string>;

beforeEach(() => {
	jest.resetAllMocks();
	jest.useFakeTimers().setSystemTime(new Date('2026-11-07T12:00:00'));
	files = new Map([
		[
			MASTER_TASKLIST_PATH,
			[
				'---',
				'- [ ] YAML example Milk',
				'---',
				'# Master tasks',
				'- [ ] #todo Call dentist #Health 📅 2026-11-10',
				'- [ ] #todo Pay insurance #home/finance 🔁 every year 📅 2026-12-01',
				'- [ ] #todo Review budget #home/finance #work 📅 2026-11-06',
				'- [x] #todo Completed master #health 📅 2026-11-07 ✅ 2026-11-07',
				'- [ ] #todo Capture idea',
				'- [ ] #todo Buy milk 📅 2026-11-07',
				'- [ ] #todo Buy milk 📅 2026-11-07',
				'```markdown',
				'- [ ] #todo Code example Milk 📅 2026-11-07',
				'```',
			].join('\n'),
		],
		[
			getDailyNotePath(),
			[
				'> - [ ] #todo #daily #req 🌞 Brush teeth 📅 2026-11-07',
				'* [ ] #todo #daily Read #HEALTH 📅 2026-11-07',
				'## Day planner',
				'- [ ] 09:00 - 09:30 Walk #cal #health',
				'- [X] #todo #daily Completed habit 📅 2026-11-07 ✅ 2026-11-07',
			].join('\n'),
		],
		[
			path.join(ROUTE_TO_OBSIDIAN, FILE_PATHS.grocery),
			'- [ ] Milk\n* [ ] Milk chocolate\n- [X] Eggs',
		],
	]);
	readFile.mockImplementation(async (file) => {
		if (!files.has(file))
			throw Object.assign(new Error('Missing file'), { code: 'ENOENT' });
		return files.get(file);
	});
});

afterEach(() => {
	expect(fs.writeFile).not.toHaveBeenCalled();
	expect(execFile).not.toHaveBeenCalled();
	jest.useRealTimers();
});

it('searches incomplete tasks across all destinations without dashboard date restrictions', async () => {
	const result = await findTasks();
	expect(result.count).toBe(11);
	expect(result.tasks.every((task) => !task.completed)).toBe(true);
	expect(result.tasks.map((task) => task.title)).toEqual(
		expect.arrayContaining([
			'Call dentist',
			'Pay insurance',
			'Review budget',
			'Capture idea',
			'Milk',
			'Brush teeth',
		]),
	);
	expect(result.taskDate).toBe('2026-11-07');
	expect(result.timezone).toEqual(expect.any(String));
});

it('uses case-insensitive title text while returning the exact canonical title and date', async () => {
	const result = await findTasks({
		query: '  CALL   DENTIST  ',
		destinations: ['master'],
	});
	expect(result.tasks).toEqual([
		expect.objectContaining({
			title: 'Call dentist',
			date: '2026-11-10',
			type: 'tasksToday',
			destination: 'master',
			file: 'Master Task List.md',
			tags: ['todo', 'health'],
		}),
	]);
	expect(readFile).toHaveBeenCalledTimes(1);
});

it('combines destination, tag and inclusive due-date bounds', async () => {
	const result = await findTasks({
		destinations: ['master', 'daily'],
		tags: ['#HEALTH'],
		dueFrom: '2026-11-07',
		dueTo: '2026-11-10',
	});
	expect(result.tasks.map((task) => task.title)).toEqual([
		'Call dentist',
		'Read',
	]);
});

it('requires every requested tag and allows parent tags to match their descendants', async () => {
	expect(
		(await findTasks({ tags: ['home'] })).tasks.map((task) => task.title),
	).toEqual(['Pay insurance', 'Review budget']);
	expect(
		(await findTasks({ tags: ['#HOME', 'WORK'] })).tasks.map(
			(task) => task.title,
		),
	).toEqual(['Review budget']);
});

it('preserves duplicate task entries but does not scan a destination twice', async () => {
	const result = await findTasks({
		query: 'Buy milk',
		destinations: ['master', 'master'],
	});
	expect(result.count).toBe(2);
	expect(result.tasks[0]).toEqual(result.tasks[1]);
	expect(readFile).toHaveBeenCalledTimes(1);
});

it('returns completion-compatible types and calendar messages for daily tasks', async () => {
	const result = await findTasks({ destinations: ['daily'] });
	expect(result.tasks).toEqual([
		expect.objectContaining({
			title: 'Brush teeth',
			type: 'tasksDailies',
			date: '2026-11-07',
		}),
		expect.objectContaining({
			title: 'Read',
			type: 'tasksHabits',
			date: '2026-11-07',
		}),
		expect.objectContaining({
			title: 'Walk',
			type: 'calendar',
			date: '',
			start: '09:00',
			end: '09:30',
		}),
	]);
});

it('finds undated shopping tasks, including partial text matches, without changing returned titles', async () => {
	const result = await findTasks({
		query: 'milk',
		destinations: ['shopping'],
	});
	expect(result.tasks.map((task) => task.title)).toEqual([
		'Milk',
		'Milk chocolate',
	]);
	expect(
		result.tasks.every(
			(task) =>
				task.type === 'grocery' &&
				task.date === '' &&
				task.file === 'Shopping/Super.md',
		),
	).toBe(true);
});

it('excludes undated tasks only when a due-date bound is supplied', async () => {
	expect((await findTasks({ query: 'Capture idea' })).count).toBe(1);
	expect(
		(await findTasks({ query: 'Capture idea', dueTo: '2026-12-31' })).count,
	).toBe(0);
});

it('returns recurrence metadata and supports a future-only range', async () => {
	const result = await findTasks({
		dueFrom: '2026-12-01',
		dueTo: '2026-12-01',
	});
	expect(result.tasks).toEqual([
		expect.objectContaining({
			title: 'Pay insurance',
			date: '2026-12-01',
			recurrence: 'every year',
		}),
	]);
});

it('supports completed-only and all-status searches', async () => {
	expect((await findTasks({ completed: true })).count).toBe(3);
	expect((await findTasks({ completed: null })).count).toBe(14);
});

it('uses the previous daily note and task date before 01:00', async () => {
	jest.setSystemTime(new Date('2026-11-08T00:30:00'));
	const result = await findTasks({ destinations: ['daily'] });
	expect(result.taskDate).toBe('2026-11-07');
	expect(result.count).toBe(3);
	expect(result.tasks[0].file).toBe('Daily Notes/2026/Nov/2026-11-07.md');
});

it('treats a missing daily note as empty', async () => {
	files.delete(getDailyNotePath());
	expect((await findTasks({ destinations: ['daily'] })).tasks).toEqual([]);
});

it.each(['master', 'shopping', 'daily'])(
	'propagates read errors for %s',
	async (destination) => {
		const error = Object.assign(new Error('Permission denied'), {
			code: 'EACCES',
		});
		readFile.mockRejectedValue(error);
		await expect(
			findTasks({ destinations: [destination] } as FindTasksInput),
		).rejects.toBe(error);
	},
);

it.each([
	{ query: 123 },
	{ destinations: [] },
	{ destinations: null },
	{ destinations: ['other'] },
	{ destinations: ['../../private'] },
	{ tags: 'home' },
	{ tags: ['#'] },
	{ tags: ['two tags'] },
	{ dueFrom: 'tomorrow' },
	{ dueTo: '2026-02-30' },
	{ dueFrom: '2026-12-01', dueTo: '2026-11-01' },
	{ completed: 'false' },
	null,
	[],
])('rejects invalid filters before reading files: %j', async (input) => {
	await expect(
		findTasks(input as unknown as FindTasksInput),
	).rejects.toMatchObject({ status: 400 });
	expect(readFile).not.toHaveBeenCalled();
});
