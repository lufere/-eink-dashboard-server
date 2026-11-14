import express from 'express';
import { Server } from 'http';
import { promises as fs } from 'fs';
import { execFile } from 'child_process';
import { createScheduledTaskPost } from '../../src/controller/create-scheduled-task';
import { completeTaskPost } from '../../src/controller/complete-task';
import { prependNotePost } from '../../src/controller/prepend-note';
import { expiredTaskPost } from '../../src/controller/expired-task';
import { createDailyNotePost } from '../../src/controller/create-daily';
import { moveTaskForwardPost } from '../../src/controller/move-task-forward';
import { findTasksPost } from '../../src/controller/find-tasks';
import { taskTagsGet } from '../../src/controller/task-tags';
import { deleteTaskPost } from '../../src/controller/delete-task';
import { moveTaskBacklogPost } from '../../src/controller/move-task-backlog';
import {
	girlfriendIdeasGet,
	girlfriendIdeasPost,
	girlfriendIdeasPatch,
} from '../../src/controller/girlfriend-ideas';
import { errorHandler } from '../../src/utils/http-error';
import { MASTER_TASKLIST_PATH } from '../../src/constants/constants';
import { completeTaskLinesWithPlugin } from '../../src/services/tasks-api';
import { markTaskDone } from '../../src/model/task-markdown';
import { format } from 'date-fns';

jest.mock('fs', () => ({
	promises: { readFile: jest.fn(), writeFile: jest.fn() },
}));
jest.mock('child_process', () => ({ execFile: jest.fn() }));
jest.mock('../../src/model/quote.model', () => ({
	getCurrentQuote: jest.fn(),
}));
jest.mock('../../src/services/tasks-api', () => ({
	completeTaskLinesWithPlugin: jest.fn(),
}));

let server: Server;
let base: string;
const readFile = fs.readFile as jest.Mock;
const writeFile = fs.writeFile as jest.Mock;
const runFile = execFile as unknown as jest.Mock;

beforeAll(async () => {
	const app = express();
	app.use(express.json());
	app.post('/create-scheduled-task', createScheduledTaskPost);
	app.post('/complete-task', completeTaskPost);
	app.post('/prepend-note', prependNotePost);
	app.post('/expired-task', expiredTaskPost);
	app.post('/create-daily', createDailyNotePost);
	app.post('/move-task-forward', moveTaskForwardPost);
	app.post('/find-tasks', findTasksPost);
	app.get('/task-tags', taskTagsGet);
	app.post('/delete-task', deleteTaskPost);
	app.post('/move-task-backlog', moveTaskBacklogPost);
	app.get('/girlfriend-ideas', girlfriendIdeasGet);
	app.post('/girlfriend-ideas', girlfriendIdeasPost);
	app.patch('/girlfriend-ideas', girlfriendIdeasPatch);
	app.use(errorHandler);
	await new Promise<void>((resolve, reject) => {
		server = app.listen(0, '127.0.0.1', () => resolve());
		server.on('error', reject);
	});
	base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

beforeEach(() => {
	jest.resetAllMocks();
	jest.spyOn(console, 'error').mockImplementation(() => {});
	jest.spyOn(console, 'log').mockImplementation(() => {});
	writeFile.mockResolvedValue(undefined);
	(completeTaskLinesWithPlugin as jest.Mock).mockImplementation(
		async (tasks, timestamp) =>
			tasks.map(
				({ line }: { line: string }) =>
					`${markTaskDone(line)} ✅ ${format(new Date(timestamp), 'yyyy-MM-dd')}`,
			),
	);
	runFile.mockImplementation((_file, _args, _options, callback) =>
		callback(null, { stdout: '', stderr: '' }),
	);
});

afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
	if (server)
		await new Promise<void>((resolve, reject) =>
			server.close((error) => (error ? reject(error) : resolve())),
		);
});

const post = (route: string, body: unknown) =>
	fetch(`${base}${route}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
	});

it('gets creation tag choices without returning task text or excluded tags', async () => {
	readFile.mockResolvedValue('- [ ] Private title #URGENTE #car #health #xs');
	const response = await fetch(`${base}/task-tags`);
	expect(response.status).toBe(200);
	const data = await response.json();
	expect(data.tags.map((tag: { tag: string }) => tag.tag)).toEqual([
		'important',
		'blocker',
		'bl',
		'morning',
		'work',
		'car',
	]);
	expect(JSON.stringify(data)).not.toContain('Private title');
	expect(data.taskDate).toEqual(expect.any(String));
	expect(writeFile).not.toHaveBeenCalled();
});

it('adds a girlfriend idea under its category and retrieves only unchecked items from that category', async () => {
	let note =
		'## Restaurant\n- [ ] Café\n\n## Activity\n- [x] Done\n\n## Travel\n\n## Other\n';
	readFile.mockImplementation(async () => note);
	writeFile.mockImplementation(async (_file, text) => {
		note = text;
	});
	const added = await post('/girlfriend-ideas', {
		type: 'Activity',
		items: ['Painting classes', 'Bowling'],
	});
	expect(added.status).toBe(200);
	expect(await added.json()).toMatchObject({
		type: 'activity',
		changedCount: 2,
	});
	const fetched = await fetch(`${base}/girlfriend-ideas?type=activity`);
	expect(fetched.status).toBe(200);
	expect(await fetched.json()).toEqual({
		type: 'activity',
		count: 2,
		items: [
			{ title: 'Painting classes', markdown: '- [ ] Painting classes' },
			{ title: 'Bowling', markdown: '- [ ] Bowling' },
		],
	});
	expect(note).toContain(
		'## Restaurant\n- [ ] Café\n\n## Activity\n- [x] Done\n- [ ] Painting classes\n- [ ] Bowling\n\n## Travel',
	);
	expect(writeFile).toHaveBeenCalledTimes(1);
});

it('reclassifies an exact girlfriend idea using PATCH and returns it under the target type', async () => {
	let note =
		'## Activity\n- [ ] Painting\n- [ ] Painting class\n\n## Other\n';
	readFile.mockImplementation(async () => note);
	writeFile.mockImplementation(async (_file, content) => {
		note = content;
	});
	const response = await fetch(`${base}/girlfriend-ideas`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			task: 'Painting',
			type: 'activity',
			targetType: 'other',
		}),
	});
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		type: 'other',
		previousType: 'activity',
		changedCount: 1,
	});
	expect(note).toBe(
		'## Activity\n- [ ] Painting class\n\n## Other\n- [ ] Painting\n',
	);
	const target = await fetch(`${base}/girlfriend-ideas?type=other`);
	expect(await target.json()).toMatchObject({
		count: 1,
		items: [{ title: 'Painting' }],
	});
	expect(writeFile).toHaveBeenCalledTimes(1);
});

it('rejects missing/invalid girlfriend types on GET and POST before reading the note', async () => {
	for (const query of ['', '?type=unknown', '?type=activity&type=travel']) {
		const response = await fetch(`${base}/girlfriend-ideas${query}`);
		expect(response.status).toBe(400);
	}
	expect(
		(await post('/girlfriend-ideas', { type: 'unknown', items: 'Idea' }))
			.status,
	).toBe(400);
	expect(readFile).not.toHaveBeenCalled();
});

describe.each(['/delete-task', '/move-task-backlog'])('%s', (route) => {
	it.each([
		{ title: 'Milk', date: '2026-11-12' },
		[{ title: 'Milk', date: '2026-11-12' }],
		{ tasks: [{ title: 'Milk', date: '2026-11-12' }] },
	])('accepts single and batch requests: %j', async (body) => {
		readFile.mockResolvedValue('- [ ] #todo Milk 📅 2026-11-12\n');
		const response = await post(route, body);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			changedCount: 1,
			updatedTasks: [{ title: 'Milk' }],
		});
		expect(writeFile).toHaveBeenCalledWith(
			MASTER_TASKLIST_PATH,
			route === '/delete-task' ? '' : '- [ ] #bl #todo Milk\n',
		);
	});

	it('rejects daily-note types without reading any files', async () => {
		const response = await post(route, {
			title: 'Milk',
			date: '2026-11-12',
			type: 'daily',
		});
		expect(response.status).toBe(400);
		expect(readFile).not.toHaveBeenCalled();
	});

	it('reports missing selections and leaves the master list unchanged', async () => {
		readFile.mockResolvedValue('- [ ] #todo Milk 📅 2026-11-12');
		const response = await post(route, {
			title: 'Milk chocolate',
			date: '2026-11-12',
		});
		expect(response.status).toBe(404);
		expect((await response.json()).details.missingTasks).toHaveLength(1);
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('returns save failures as JSON errors', async () => {
		readFile.mockResolvedValue('- [ ] #todo Milk 📅 2026-11-12');
		writeFile.mockRejectedValue(new Error('Disk full'));
		const response = await post(route, {
			title: 'Milk',
			date: '2026-11-12',
		});
		expect(response.status).toBe(500);
		expect((await response.json()).error).toBe('Disk full');
	});
});

it('moves an unclassified undated task into backlog and returns it from backlog search', async () => {
	let note = '- [ ] #todo Milk\n- [ ] #todo Milk chocolate\n';
	readFile.mockImplementation(async () => note);
	writeFile.mockImplementation(async (_file, content) => {
		note = content;
	});
	const request = { title: 'Milk', date: '' };
	const response = await post('/move-task-backlog', request);
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		changedCount: 1,
		updatedTasks: [
			{ title: 'Milk', date: '', previousDate: '', tags: ['bl', 'todo'] },
		],
	});
	const search = await post('/find-tasks', {
		destinations: ['master'],
		tags: ['bl'],
	});
	expect(await search.json()).toMatchObject({
		count: 1,
		tasks: [{ title: 'Milk', date: '' }],
	});
	expect(note).toBe('- [ ] #bl #todo Milk\n- [ ] #todo Milk chocolate\n');
	const repeated = await post('/move-task-backlog', request);
	expect(repeated.status).toBe(200);
	expect(await repeated.json()).toMatchObject({
		changedCount: 0,
		updatedTasks: [],
	});
	expect(writeFile).toHaveBeenCalledTimes(1);
	expect(writeFile.mock.calls[0][0]).toBe(MASTER_TASKLIST_PATH);
});

it.each([
	{ task: 'Milk', date: '2026-11-07' },
	[
		{ task: 'Milk', date: '2026-11-07' },
		{ task: 'Bread', date: '2026-11-08' },
	],
	{
		tasks: [
			{ task: 'Milk', date: '2026-11-07' },
			{ task: 'Bread', date: '2026-11-08' },
		],
	},
])(
	'accepts legacy and batch creation and returns actual results: %j',
	async (body) => {
		const response = await post('/create-scheduled-task', body);
		expect(response.status).toBe(200);
		const result = await response.json();
		expect(result.changedCount).toBe(
			Array.isArray(body) || 'tasks' in body ? 2 : 1,
		);
		expect(result.updatedTasks).toHaveLength(result.changedCount);
		expect(runFile).toHaveBeenCalledTimes(1);
	},
);

it('accepts a completion batch across master and shopping destinations', async () => {
	readFile.mockImplementation(async (file) =>
		file === MASTER_TASKLIST_PATH
			? '- [ ] #todo Call dentist 📅 2026-11-07'
			: '- [ ] Milk\n- [ ] Bread',
	);
	const response = await post('/complete-task', {
		tasks: [
			{ title: 'Call dentist', date: '2026-11-07', type: 'tasksToday' },
			{ title: 'Milk', type: 'grocery' },
			{ title: 'Bread', type: 'grocery' },
		],
	});
	expect(response.status).toBe(200);
	expect((await response.json()).changedCount).toBe(3);
	expect(readFile).toHaveBeenCalledTimes(2);
	expect(writeFile).toHaveBeenCalledTimes(2);
});

it.each(['daily', 'optional', 'tasksDailies', 'tasksHabits'])(
	'completes an exact daily-note task using frontend type %s',
	async (type) => {
		const date = format(new Date(), 'yyyy-MM-dd');
		const line = `> - [ ] #todo #daily Read 📅 ${date}`;
		const similar = `> - [ ] #todo #daily Read more 📅 ${date}`;
		readFile.mockResolvedValue(`${line}\n${line}\n${similar}`);
		const response = await post('/complete-task', {
			title: 'Read',
			date,
			type,
		});
		expect(response.status).toBe(200);
		const result = await response.json();
		expect(result.changedCount).toBe(2);
		expect(result.updatedTasks).toEqual([
			expect.objectContaining({ title: 'Read', date, type }),
			expect.objectContaining({ title: 'Read', date, type }),
		]);
		expect(readFile).toHaveBeenCalledTimes(1);
		expect(readFile.mock.calls[0][0]).toContain('Daily Notes/');
		expect(completeTaskLinesWithPlugin).toHaveBeenCalledTimes(1);
		expect(completeTaskLinesWithPlugin).toHaveBeenCalledWith(
			[
				{ line, path: expect.stringContaining('Daily Notes/') },
				{ line, path: expect.stringContaining('Daily Notes/') },
			],
			expect.any(Number),
		);
		expect(writeFile).toHaveBeenCalledTimes(1);
		const output = writeFile.mock.calls[0][1].split('\n');
		expect(output[0]).toContain('> - [x] #todo #daily Read');
		expect(output[1]).toContain('> - [x] #todo #daily Read');
		expect(output[2]).toBe(similar);
	},
);

it('accepts a note batch and returns every inserted line', async () => {
	const response = await post('/prepend-note', {
		notes: [
			{ file: 'ideas', textLine: ['Idea one', 'Idea two'] },
			{ file: 'grocery', textLine: '- [ ] Milk', position: 'append' },
		],
	});
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		changedCount: 3,
		updatedTasks: [
			{ file: 'ideas', textLine: '- [ ] Idea one', position: 'prepend' },
			{ file: 'ideas', textLine: '- [ ] Idea two', position: 'prepend' },
			{ file: 'grocery', textLine: '- [ ] Milk', position: 'append' },
		],
	});
	expect(runFile.mock.calls[0][1]).toContain(
		'content=- [ ] Idea one\n- [ ] Idea two',
	);
	expect(runFile.mock.calls[1][1]).toContain('content=- [ ] Milk');
});

it.each([
	{ file: 'ideas', position: 'prepend' },
	{ file: 'grocery', position: 'append' },
])(
	'creates checklist items from plain text and bullets for $file',
	async ({ file, position }) => {
		const response = await post('/prepend-note', {
			file,
			position,
			textLine: '- First item\nSecond item',
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			changedCount: 1,
			updatedTasks: [
				{
					file,
					position,
					textLine: '- [ ] First item\n- [ ] Second item',
				},
			],
		});
		expect(runFile).toHaveBeenCalledTimes(1);
		expect(runFile.mock.calls[0][1]).toContain(position);
		expect(runFile.mock.calls[0][1]).toContain(
			'content=- [ ] First item\n- [ ] Second item',
		);
	},
);

it('returns a JSON 400 for an unknown type without reading a daily note', async () => {
	const response = await post('/complete-task', {
		title: 'Milk',
		type: 'typo',
	});
	expect(response.status).toBe(400);
	expect((await response.json()).error).toContain('Unsupported task type');
	expect(readFile).not.toHaveBeenCalled();
});

it.each([
	'/create-scheduled-task',
	'/complete-task',
	'/prepend-note',
	'/delete-task',
	'/move-task-backlog',
])('rejects empty batches at %s', async (route) => {
	const response = await post(route, []);
	expect(response.status).toBe(400);
	expect(runFile).not.toHaveBeenCalled();
	expect(writeFile).not.toHaveBeenCalled();
});

it.each(['/expired-task', '/create-daily'])(
	'returns a failure status instead of a success message at %s',
	async (route) => {
		readFile.mockRejectedValue(
			Object.assign(new Error('Permission denied'), { code: 'EACCES' }),
		);
		const response = await post(route, {});
		expect(response.status).toBe(500);
		expect((await response.json()).error).toBe('Permission denied');
		expect(writeFile).not.toHaveBeenCalled();
	},
);

it('returns 502 for a CLI failure with exit code zero', async () => {
	runFile.mockImplementation((_file, _args, _options, callback) =>
		callback(null, { stdout: 'Error: Vault not found.', stderr: '' }),
	);
	const response = await post('/create-scheduled-task', {
		task: 'Milk',
		date: '2026-11-07',
	});
	expect(response.status).toBe(502);
	expect((await response.json()).error).toContain('Vault not found');
});

it('accepts the recurrence field through the creation endpoint', async () => {
	const response = await post('/create-scheduled-task', {
		task: 'Replace filter',
		date: '2026-11-10',
		recurrence: 'every month when done',
	});
	expect(response.status).toBe(200);
	const result = await response.json();
	expect(result.updatedTasks[0].recurrence).toBe('every month when done');
	expect(runFile.mock.calls[0][1]).toContain(
		'content=- [ ] #todo Replace filter 🔁 every month when done 📅 2026-11-10',
	);
});

it('schedules a task returned to backlog using exact values from search', async () => {
	let note = '- [ ] #todo Buy milk 🔁 every week 📅 2026-11-12\n';
	readFile.mockImplementation(async () => note);
	writeFile.mockImplementation(async (_file, content) => {
		note = content;
	});
	const backlog = await post('/move-task-backlog', {
		tasks: [{ title: 'Buy milk', date: '2026-11-12' }],
	});
	expect(backlog.status).toBe(200);
	const search = await post('/find-tasks', {
		destinations: ['master'],
		tags: ['bl'],
	});
	const found = await search.json();
	expect(found.count).toBe(1);
	const { title, date } = found.tasks[0];
	expect(date).toBe('');
	const scheduled = await post('/move-task-forward', {
		tasks: [{ text: title, date }],
		targetDate: '2026-11-21',
	});
	expect(scheduled.status).toBe(200);
	expect(await scheduled.json()).toMatchObject({
		changedCount: 1,
		updatedTasks: [
			{ title: 'Buy milk', previousDate: '', date: '2026-11-21' },
		],
		skippedTasks: [],
	});
	expect(note).toBe('- [ ] #todo Buy milk 🔁 every week 📅 2026-11-21\n');
	const backlogSearch = await post('/find-tasks', {
		destinations: ['master'],
		tags: ['bl'],
	});
	expect((await backlogSearch.json()).count).toBe(0);
	expect(writeFile).toHaveBeenCalledTimes(2);
	for (const [file] of writeFile.mock.calls)
		expect(file).toBe(MASTER_TASKLIST_PATH);
});

it.each(['/move-task-forward', '/expired-task'])(
	'accepts targetDate at %s',
	async (route) => {
		readFile.mockResolvedValue('- [ ] #todo Task 📅 2000-01-01');
		const response = await post(route, {
			tasks: [{ text: 'Task', date: '2000-01-01' }],
			targetDate: '2030-03-15',
		});
		expect(response.status).toBe(200);
		expect((await response.json()).updatedTasks[0].date).toBe('2030-03-15');
	},
);

it.each(['/move-task-forward', '/expired-task'])(
	'rejects conflicting target parameters at %s',
	async (route) => {
		const response = await post(route, {
			tasks: [{ text: 'Task', date: '2000-01-01' }],
			daysFromToday: 0,
			targetDate: '2030-03-15',
		});
		expect(response.status).toBe(400);
		expect((await response.json()).error).toContain('not both');
		expect(readFile).not.toHaveBeenCalled();
		expect(writeFile).not.toHaveBeenCalled();
	},
);

it('returns search values that can be passed directly to completion', async () => {
	readFile.mockImplementation(async (file) =>
		file === MASTER_TASKLIST_PATH
			? '- [ ] #todo Call dentist #health 📅 2030-04-10'
			: '- [ ] Milk',
	);
	const response = await post('/find-tasks', {
		query: 'DENTIST',
		destinations: ['master'],
	});
	expect(response.status).toBe(200);
	const found = await response.json();
	expect(found.count).toBe(1);
	expect(writeFile).not.toHaveBeenCalled();
	expect(runFile).not.toHaveBeenCalled();
	const { title, date, type } = found.tasks[0];
	const completed = await post('/complete-task', {
		tasks: [{ title, date, type }],
	});
	expect(completed.status).toBe(200);
	expect((await completed.json()).changedCount).toBe(1);
});

it('returns undated shopping tasks ready for shopping completion', async () => {
	readFile.mockResolvedValue('- [ ] Milk\n- [ ] Milk chocolate');
	const response = await post('/find-tasks', {
		query: 'milk',
		destinations: ['shopping'],
	});
	const found = await response.json();
	const { title, date, type } = found.tasks.find(
		(task: { title: string }) => task.title === 'Milk',
	);
	const completed = await post('/complete-task', { title, date, type });
	expect(completed.status).toBe(200);
	expect((await completed.json()).changedCount).toBe(1);
	expect(writeFile.mock.calls[0][1]).toContain('- [ ] Milk chocolate');
});

it('returns the original due date needed to bring an upcoming task forward', async () => {
	readFile.mockResolvedValue('- [ ] #todo Pay insurance 📅 2030-04-10');
	const response = await post('/find-tasks', {
		query: 'insurance',
		destinations: ['master'],
		dueFrom: '2030-04-01',
	});
	const found = await response.json();
	const { title, date } = found.tasks[0];
	const moved = await post('/move-task-forward', {
		tasks: [{ text: title, date }],
		targetDate: '2030-03-15',
	});
	expect(moved.status).toBe(200);
	expect((await moved.json()).updatedTasks[0]).toMatchObject({
		title,
		previousDate: '2030-04-10',
		date: '2030-03-15',
	});
});

it('returns JSON validation errors for invalid search filters', async () => {
	const response = await post('/find-tasks', { dueFrom: 'next Saturday' });
	expect(response.status).toBe(400);
	expect((await response.json()).error).toContain('dueFrom');
	expect(readFile).not.toHaveBeenCalled();
	expect(writeFile).not.toHaveBeenCalled();
});

it('completes a girlfriend idea with PATCH and excludes it from subsequent GETs', async () => {
	let note =
		'## Restaurant\n- [ ] Painting\n## Activity\n- [ ] Painting\n- [ ] Painting classes\n## Travel\n## Other\n';
	readFile.mockImplementation(async () => note);
	writeFile.mockImplementation(async (_file, text) => {
		note = text;
	});
	const response = await fetch(`${base}/girlfriend-ideas`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			task: 'Painting',
			type: 'Activity',
			completed: true,
		}),
	});
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		type: 'activity',
		changedCount: 1,
		items: [{ title: 'Painting', markdown: '- [x] Painting' }],
	});
	const result = await fetch(`${base}/girlfriend-ideas?type=activity`);
	expect(await result.json()).toMatchObject({
		count: 1,
		items: [{ title: 'Painting classes' }],
	});
	expect(note).toContain(
		'## Restaurant\n- [ ] Painting\n## Activity\n- [x] Painting\n',
	);
});

it.each([
	{ completed: false },
	{ completed: 'true' },
	{ completed: null },
	{ completed: true, targetType: 'travel' },
])(
	'rejects invalid or ambiguous girlfriend completion without reading/writing: %j',
	async (fields) => {
		const response = await fetch(`${base}/girlfriend-ideas`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				task: 'Painting',
				type: 'activity',
				...fields,
			}),
		});
		expect(response.status).toBe(400);
		expect(readFile).not.toHaveBeenCalled();
		expect(writeFile).not.toHaveBeenCalled();
	},
);
