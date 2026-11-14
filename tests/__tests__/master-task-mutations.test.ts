import { promises as fs } from 'fs';
import { MASTER_TASKLIST_PATH } from '../../src/constants/constants';
import { parseTaskLine } from '../../src/model/task-markdown';
import {
	deleteTasks,
	moveTasksToBacklog,
} from '../../src/services/master-task-mutations';

jest.mock('fs', () => ({
	promises: { readFile: jest.fn(), writeFile: jest.fn() },
}));

const readFile = fs.readFile as jest.Mock;
const writeFile = fs.writeFile as jest.Mock;
const selection = { title: 'Buy milk', date: '2026-11-12' };

beforeEach(() => {
	jest.resetAllMocks();
	writeFile.mockResolvedValue(undefined);
});

it('deletes all exact duplicates, leaving other dates, titles, prose and examples unchanged', async () => {
	const preserved = [
		'---',
		'- [ ] #todo Buy milk 📅 2026-11-12',
		'---',
		'# Tasks',
		'Buy milk 📅 2026-11-12',
		'- [ ] #todo Buy milk chocolate 📅 2026-11-12',
		'- [ ] #todo Buy milk 📅 2026-11-13',
		'```markdown',
		'- [ ] #todo Buy milk 📅 2026-11-12',
		'```',
		'',
	];
	readFile.mockResolvedValue(
		[
			...preserved.slice(0, 4),
			'- [ ] #todo Buy milk 📅 2026-11-12',
			'> * [ ] #todo Buy milk 📅 2026-11-12',
			...preserved.slice(4),
		].join('\n'),
	);
	const result = await deleteTasks([selection, selection]);
	expect(result.changedCount).toBe(2);
	expect(result.updatedTasks).toEqual([selection, selection]);
	expect(readFile).toHaveBeenCalledTimes(1);
	expect(readFile).toHaveBeenCalledWith(MASTER_TASKLIST_PATH, 'utf8');
	expect(writeFile).toHaveBeenCalledTimes(1);
	expect(writeFile).toHaveBeenCalledWith(
		MASTER_TASKLIST_PATH,
		preserved.join('\n'),
	);
});

it('can delete an undated task and a completed task, preserving surrounding content', async () => {
	readFile.mockResolvedValue(
		'# Tasks\n- [ ] #todo Buy milk #bl\n- [x] #todo Read 📅 2026-11-12 ✅ 2026-11-12\nFooter\n',
	);
	const result = await deleteTasks([
		{ ...selection, date: '' },
		{ title: 'Read', date: selection.date, type: 'tasksToday' },
	]);
	expect(result.changedCount).toBe(2);
	expect(writeFile).toHaveBeenCalledWith(
		MASTER_TASKLIST_PATH,
		'# Tasks\nFooter\n',
	);
});

it('preserves CRLF endings when deleting the final task without a trailing newline', async () => {
	readFile.mockResolvedValue(
		'# Tasks\r\n- [ ] #todo Other\r\n- [ ] #todo Buy milk 📅 2026-11-12',
	);
	await deleteTasks([selection]);
	expect(writeFile).toHaveBeenCalledWith(
		MASTER_TASKLIST_PATH,
		'# Tasks\r\n- [ ] #todo Other\r\n',
	);
});

it('preserves CRLF endings and trailing spaces in backlog moves', async () => {
	readFile.mockResolvedValue(
		'# Tasks\r\n- [ ] #todo Buy milk 📅 2026-11-12  \r\nFooter',
	);
	await moveTasksToBacklog([selection]);
	expect(writeFile).toHaveBeenCalledWith(
		MASTER_TASKLIST_PATH,
		'# Tasks\r\n- [ ] #bl #todo Buy milk  \r\nFooter',
	);
});

it('moves duplicate dated tasks to backlog without changing similar titles, dates, completed tasks or code', async () => {
	const lines = [
		'> - [ ] #todo Buy milk #home 📅 2026-11-12',
		'2) [ ] #todo Buy milk 📅2026-11-12',
		'- [ ] #todo Buy milk chocolate 📅 2026-11-12',
		'- [ ] #todo Buy milk 📅 2026-11-13',
		'- [x] #todo Buy milk 📅 2026-11-12 ✅ 2026-11-12',
		'```',
		'- [ ] #todo Buy milk 📅 2026-11-12',
		'```',
		'',
	];
	readFile.mockResolvedValue(lines.join('\n'));
	const result = await moveTasksToBacklog([selection]);
	expect(result).toEqual({
		changedCount: 2,
		updatedTasks: [
			{
				title: selection.title,
				date: '',
				previousDate: selection.date,
				tags: ['bl', 'todo', 'home'],
			},
			{
				title: selection.title,
				date: '',
				previousDate: selection.date,
				tags: ['bl', 'todo'],
			},
		],
	});
	expect(writeFile).toHaveBeenCalledTimes(1);
	expect(writeFile).toHaveBeenCalledWith(
		MASTER_TASKLIST_PATH,
		[
			'> - [ ] #bl #todo Buy milk #home',
			'2) [ ] #bl #todo Buy milk',
			...lines.slice(2),
		].join('\n'),
	);
});

it.each(['#bl', '#BL'])(
	'does not duplicate an existing %s tag and preserves recurrence, other dates and block IDs',
	async (tag) => {
		readFile.mockResolvedValue(
			`- [ ] #todo ${tag} Buy milk 🔁 every week 📅 2026-11-12 ⏳ 2026-11-10 ^milk\n`,
		);
		await moveTasksToBacklog([{ ...selection, title: 'Buy milk ^milk' }]);
		expect(writeFile).toHaveBeenCalledWith(
			MASTER_TASKLIST_PATH,
			`- [ ] #todo ${tag} Buy milk 🔁 every week ⏳ 2026-11-10 ^milk\n`,
		);
	},
);

it('adds the backlog tag before the recurrence rule so the rule remains usable', async () => {
	readFile.mockResolvedValue(
		'- [ ] #todo Buy milk 🔁 every week when done 📅 2026-11-12',
	);
	await moveTasksToBacklog([selection]);
	const task = parseTaskLine(writeFile.mock.calls[0][1]);
	expect(task).toMatchObject({
		title: 'Buy milk',
		date: '',
		recurs: 'every week when done',
		tags: ['bl', 'todo'],
	});
});

it('adds a standalone #bl tag even if #bl/shopping is already present', async () => {
	readFile.mockResolvedValue(
		'- [ ] #todo #bl/shopping Buy milk 📅 2026-11-12 ^milk',
	);
	await moveTasksToBacklog([{ ...selection, title: 'Buy milk ^milk' }]);
	expect(writeFile).toHaveBeenCalledWith(
		MASTER_TASKLIST_PATH,
		'- [ ] #bl #todo #bl/shopping Buy milk ^milk',
	);
});

describe.each([
	['delete', deleteTasks],
	['backlog', moveTasksToBacklog],
] as const)('%s failures', (_name, mutate) => {
	it('validates the entire batch before reading or writing', async () => {
		await expect(
			mutate([selection, { ...selection, date: '2026-02-30' }]),
		).rejects.toMatchObject({ status: 400 });
		expect(readFile).not.toHaveBeenCalled();
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('requires an explicit date to avoid an unintended title-only match', async () => {
		await expect(
			mutate([{ title: selection.title } as typeof selection]),
		).rejects.toMatchObject({ status: 400 });
		expect(readFile).not.toHaveBeenCalled();
	});

	it.each([
		'daily',
		'optional',
		'tasksDailies',
		'tasksHabits',
		'calendar',
		'grocery',
		'unknown',
	])('rejects type %s before touching any note', async (type) => {
		await expect(
			mutate([{ ...selection, type: type as 'tasksToday' }]),
		).rejects.toMatchObject({ status: 400 });
		expect(readFile).not.toHaveBeenCalled();
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('does not save a partial batch if a selection is missing', async () => {
		readFile.mockResolvedValue('- [ ] #todo Buy milk 📅 2026-11-12');
		const missing = { title: 'Missing', date: selection.date };
		await expect(mutate([selection, missing])).rejects.toMatchObject({
			status: 404,
			details: { missingTasks: [missing] },
		});
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('propagates read failures without writing', async () => {
		const error = new Error('Read failed');
		readFile.mockRejectedValue(error);
		await expect(mutate([selection])).rejects.toBe(error);
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('propagates save failures', async () => {
		readFile.mockResolvedValue('- [ ] #todo Buy milk 📅 2026-11-12');
		const error = new Error('Disk full');
		writeFile.mockRejectedValue(error);
		await expect(mutate([selection])).rejects.toBe(error);
	});
});

it.each([
	['2026-11-12', '- [x] #todo Buy milk 📅 2026-11-12 ✅ 2026-11-12'],
	['', '- [x] #todo Buy milk ✅ 2026-11-12'],
])(
	'never reopens completed tasks selected with date %s',
	async (date, line) => {
		readFile.mockResolvedValue(line);
		await expect(
			moveTasksToBacklog([{ ...selection, date }]),
		).rejects.toMatchObject({
			status: 404,
		});
		expect(writeFile).not.toHaveBeenCalled();
	},
);

it('backlogs dated and undated tasks together, handling exact duplicates and preserving recurrence and unrelated lines', async () => {
	const lines = [
		'- [ ] #todo Buy milk',
		'> * [ ] #todo Buy milk',
		'- [ ] #todo Buy milk chocolate',
		'- [ ] #todo Buy milk 📅 2026-11-13',
		'- [X] #todo Buy milk',
		'- [ ] #todo Read 🔁 every week 📅 2026-11-12',
		'- [ ] #todo Already #bl',
		'```',
		'- [ ] #todo Buy milk',
		'```',
		'',
	];
	readFile.mockResolvedValue(lines.join('\n'));
	const result = await moveTasksToBacklog([
		{ ...selection, date: '' },
		{ title: 'Read', date: selection.date },
		{ title: 'Already', date: '' },
	]);
	expect(result).toEqual({
		changedCount: 3,
		updatedTasks: [
			{
				title: 'Buy milk',
				date: '',
				previousDate: '',
				tags: ['bl', 'todo'],
			},
			{
				title: 'Buy milk',
				date: '',
				previousDate: '',
				tags: ['bl', 'todo'],
			},
			{
				title: 'Read',
				date: '',
				previousDate: selection.date,
				tags: ['bl', 'todo'],
			},
		],
	});
	const expected = [...lines];
	expected[0] = '- [ ] #bl #todo Buy milk';
	expected[1] = '> * [ ] #bl #todo Buy milk';
	expected[5] = '- [ ] #bl #todo Read 🔁 every week';
	expect(writeFile).toHaveBeenCalledTimes(1);
	expect(writeFile).toHaveBeenCalledWith(
		MASTER_TASKLIST_PATH,
		expected.join('\n'),
	);
});

it.each(['#bl', '#BL'])(
	'returns success without rewriting an undated task already tagged %s',
	async (tag) => {
		readFile.mockResolvedValue(`- [ ] #todo Buy milk ${tag}\r\n`);
		await expect(
			moveTasksToBacklog([{ ...selection, date: '' }]),
		).resolves.toEqual({
			updatedTasks: [],
			changedCount: 0,
		});
		expect(writeFile).not.toHaveBeenCalled();
	},
);

it('does not save an undated backlog batch if another selection is missing', async () => {
	readFile.mockResolvedValue('- [ ] #todo Buy milk');
	const missing = { title: 'Missing', date: '' };
	await expect(
		moveTasksToBacklog([{ ...selection, date: '' }, missing]),
	).rejects.toMatchObject({
		status: 404,
		details: { missingTasks: [missing] },
	});
	expect(writeFile).not.toHaveBeenCalled();
});
