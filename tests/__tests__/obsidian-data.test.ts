import { exec, execFile } from 'child_process';
import { promises as fs } from 'fs';
import {
	MASTER_TASKLIST_PATH,
	OBSIDIAN_CLI_PATH,
	OBSIDIAN_VAULT,
} from '../../src/constants/constants';
import {
	FILE_PATHS,
	filePathMappingKey,
} from '../../src/constants/File-path-mappings';
import { completeTaskLinesWithPlugin } from '../../src/services/tasks-api';
import { markTaskDone } from '../../src/model/task-markdown';
import { format } from 'date-fns';
import {
	completeTask,
	completeTasks,
	createScheduledTasks,
	createScheduledTask,
	createDailyNote,
	addNewNFCTask,
	getDailyNotePath,
	moveExpiredTasks,
	moveTasksForward,
	parseObsidianTasks,
	prependToNote,
	prependToNotes,
} from '../../src/controller/obsidian-data';

jest.mock('fs', () => ({
	promises: { readFile: jest.fn(), writeFile: jest.fn() },
}));
jest.mock('child_process', () => ({ exec: jest.fn(), execFile: jest.fn() }));
jest.mock('../../src/model/quote.model', () => ({
	getCurrentQuote: jest.fn().mockResolvedValue('Test quote'),
}));
jest.mock('../../src/services/tasks-api', () => ({
	completeTaskLinesWithPlugin: jest.fn(),
}));

const readFile = fs.readFile as jest.Mock;
const writeFile = fs.writeFile as jest.Mock;
const runFile = execFile as unknown as jest.Mock;
const completeLines = completeTaskLinesWithPlugin as jest.Mock;
const readError = (code: string) => Object.assign(new Error(code), { code });

beforeEach(() => {
	jest.resetAllMocks();
	jest.spyOn(console, 'log').mockImplementation(() => {});
	writeFile.mockResolvedValue(undefined);
	completeLines.mockImplementation(async (tasks, timestamp) =>
		tasks.map(
			({ line }: { line: string }) =>
				`${markTaskDone(line)} ✅ ${format(new Date(timestamp), 'yyyy-MM-dd')}`,
		),
	);
	// Model the promisified stdout/stderr result without launching Obsidian.
	runFile.mockImplementation((_file, _args, _options, callback) =>
		callback(null, { stdout: '', stderr: '' }),
	);
});

describe('future-task expiry', () => {
	beforeEach(() => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-07T18:00:00'));
	});

	it('rolls over overdue and time-expired tasks without bringing forward future tasks', async () => {
		const lines = [
			'- [ ] #todo Future work #work 📅 2026-11-13',
			'- [ ] #todo Future morning #morning 📅 2026-11-13',
			'- [ ] #todo Overdue 📅 2026-11-06',
			'- [ ] #todo Today work #work 📅 2026-11-07',
			'- [ ] #todo Today morning #morning 📅 2026-11-07',
			'- [ ] #todo Today ordinary 📅 2026-11-07',
			'- [ ] #todo Undated #work',
			'- [x] #todo Finished 📅 2026-11-06 ✅ 2026-11-07',
		];
		readFile.mockResolvedValue(lines.join('\n'));
		const result = await moveExpiredTasks(1);
		expect(result.changedCount).toBe(3);
		const expected = [...lines];
		for (const index of [2, 3, 4])
			expected[index] = expected[index].replace(
				/📅 \d{4}-\d{2}-\d{2}/,
				'📅 2026-11-08',
			);
		expect(writeFile).toHaveBeenCalledWith(
			MASTER_TASKLIST_PATH,
			expected.join('\n'),
		);
	});

	it('does not write if only future morning/work tasks exist after both cutoffs', async () => {
		readFile.mockResolvedValue(
			'- [ ] #todo Future #morning #work 📅 2026-11-13',
		);
		expect((await moveExpiredTasks()).changedCount).toBe(0);
		expect(writeFile).not.toHaveBeenCalled();
	});
});

describe('recurrence creation parameter', () => {
	it('canonicalizes semantic tag aliases before saving, deduplicates them, and preserves unrelated tags', async () => {
		const result = await createScheduledTasks([{
			task: 'Llamar al proveedor',
			tags: ['#URGENTE', 'important', 'crítico', 'bloqueante', 'blocker', 'laboral', 'home/shopping'],
		}]);
		expect(result.updatedTasks[0].tags).toEqual(['todo', 'important', 'blocker', 'work', 'home/shopping']);
		expect(runFile.mock.calls[0][1]).toContain('content=- [ ] #todo Llamar al proveedor #important #blocker #work #home/shopping');
	});

	it('does not add a backlog tag solely because a task is undated', async () => {
		const result = await createScheduledTasks([{ task: 'Capture this' }]);
		expect(result.updatedTasks[0].tags).toEqual(['todo']);
		expect(runFile.mock.calls[0][1]).toContain('content=- [ ] #todo Capture this');
	});

	it('maps an explicitly supplied backlog alias without adding a due date', async () => {
		const result = await createScheduledTasks([{ task: 'Capture this', tags: ['backlog'] }]);
		expect(result.updatedTasks[0]).toMatchObject({ date: '', tags: ['todo', 'bl'] });
		expect(runFile.mock.calls[0][1]).toContain('content=- [ ] #todo Capture this #bl');
	});

	it('creates mixed recurring and ordinary tasks in the same CLI insertion', async () => {
		const result = await createScheduledTasks([
			{
				task: 'Replace filter',
				date: '2026-11-10',
				tags: ['home'],
				recurrence: 'every month when done',
			},
			{ task: 'Call dentist', date: '2026-11-12' },
		]);
		expect(result.updatedTasks[0]).toMatchObject({
			title: 'Replace filter',
			recurrence: 'every month when done',
		});
		expect(runFile).toHaveBeenCalledTimes(1);
		expect(runFile.mock.calls[0][1]).toContain(
			'content=- [ ] #todo Replace filter #home 🔁 every month when done 📅 2026-11-10\n- [ ] #todo Call dentist 📅 2026-11-12',
		);
	});

	it('supports recurrence through the single-task helper while keeping legacy inline rules', async () => {
		await createScheduledTask(
			'Replace filter',
			'2026-11-10',
			[],
			'every month',
		);
		expect(runFile.mock.calls[0][1]).toContain(
			'content=- [ ] #todo Replace filter 🔁 every month 📅 2026-11-10',
		);
		await createScheduledTasks([
			{ task: 'Replace filter 🔁 every month', date: '2026-11-10' },
		]);
		expect(runFile.mock.calls[1][1]).toContain(
			'content=- [ ] #todo Replace filter 🔁 every month 📅 2026-11-10',
		);
	});

	it.each([
		'',
		'weekly',
		'every week\n- [ ] Extra task',
		'every week 📅 2026-11-10',
	])(
		'rejects malformed recurrence before inserting anything: %s',
		async (recurrence) => {
			await expect(
				createScheduledTasks([
					{ task: 'Valid', date: '2026-11-10' },
					{ task: 'Invalid', date: '2026-11-10', recurrence },
				]),
			).rejects.toMatchObject({ status: 400 });
			expect(runFile).not.toHaveBeenCalled();
		},
	);

	it('rejects competing inline and structured recurrence rules', async () => {
		await expect(
			createScheduledTasks([
				{
					task: 'Filter 🔁 every month',
					date: '2026-11-10',
					recurrence: 'every week',
				},
			]),
		).rejects.toMatchObject({ status: 400 });
		expect(runFile).not.toHaveBeenCalled();
	});
});

describe('rescheduling target-date compatibility', () => {
	beforeEach(() => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-07T18:00:00'));
		readFile.mockResolvedValue('- [ ] #todo Task 📅 2026-11-06');
	});

	it.each([
		[1, '2026-11-08'],
		[7, '2026-11-14'],
		[30, '2026-12-07'],
	] as const)(
		'preserves the existing %i-day button contract',
		async (days, date) => {
			const result = await moveTasksForward(
				[{ text: 'Task', date: '2026-11-06' }],
				days,
			);
			expect(result.updatedTasks[0].date).toBe(date);
		},
	);

	it('moves to today when both target parameters are omitted', async () => {
		expect(
			(await moveTasksForward([{ text: 'Task', date: '2026-11-06' }]))
				.updatedTasks[0].date,
		).toBe('2026-11-07');
	});

	it('uses an explicit date for selected-task and expired-task batches', async () => {
		const selected = await moveTasksForward(
			[{ text: 'Task', date: '2026-11-06' }],
			undefined,
			undefined,
			'2026-11-21',
		);
		expect(selected.updatedTasks[0].date).toBe('2026-11-21');
		const expired = await moveExpiredTasks(undefined, '2026-12-01');
		expect(expired.updatedTasks[0].date).toBe('2026-12-01');
	});

	it.each(['2026-02-30', 'next Saturday', '2026-11-7', ''])(
		'rejects an invalid explicit date: %s',
		async (targetDate) => {
			await expect(
				moveTasksForward(
					[{ text: 'Task', date: '2026-11-06' }],
					undefined,
					undefined,
					targetDate,
				),
			).rejects.toMatchObject({ status: 400 });
			expect(readFile).not.toHaveBeenCalled();
			expect(writeFile).not.toHaveBeenCalled();
		},
	);

	it('rejects both parameters, including zero days, before any file access', async () => {
		await expect(
			moveTasksForward(
				[{ text: 'Task', date: '2026-11-06' }],
				0,
				undefined,
				'2026-11-21',
			),
		).rejects.toMatchObject({ status: 400 });
		await expect(moveExpiredTasks(7, '2026-11-21')).rejects.toMatchObject({
			status: 400,
		});
		expect(readFile).not.toHaveBeenCalled();
	});

	it('validates target dates even when no tasks would be expired', async () => {
		await expect(
			moveExpiredTasks(undefined, 'invalid'),
		).rejects.toMatchObject({ status: 400 });
		expect(readFile).not.toHaveBeenCalled();
	});
});

afterEach(() => {
	jest.restoreAllMocks();
	jest.useRealTimers();
});

describe('prependToNote', () => {
	it.each([
		'He said "buy milk"; $(touch /tmp/should-not-exist) `whoami` & $HOME',
		'First line\nSecond line with \\slashes and #tags',
	])('passes content literally without a shell: %s', async (content) => {
		await prependToNote(content, 'ideas');
		expect(runFile).toHaveBeenCalledWith(
			OBSIDIAN_CLI_PATH,
			[
				`vault=${OBSIDIAN_VAULT}`,
				'prepend',
				`path=${FILE_PATHS.ideas}`,
				`content=${content
					.split('\n')
					.map((line) => `- [ ] ${line}`)
					.join('\n')}`,
			],
			{ shell: false, timeout: 30000 },
			expect.any(Function),
		);
		expect(exec).not.toHaveBeenCalled();
	});

	it('uses the allowed shopping destination', async () => {
		await prependToNote('- [ ] Milk', 'grocery');
		expect(runFile.mock.calls[0][1]).toEqual([
			`vault=${OBSIDIAN_VAULT}`,
			'prepend',
			`path=${FILE_PATHS.grocery}`,
			'content=- [ ] Milk',
		]);
	});

	it.each(['unknown', '__proto__', 'constructor'])(
		'rejects destination %s',
		async (file) => {
			await expect(
				prependToNote('Text', file as filePathMappingKey),
			).rejects.toThrow('Unsupported note destination');
			expect(runFile).not.toHaveBeenCalled();
		},
	);

	it('rejects non-string content before running the CLI', async () => {
		await expect(
			prependToNote(undefined as unknown as string, 'ideas'),
		).rejects.toThrow('Note content must be a non-empty string');
		expect(runFile).not.toHaveBeenCalled();
	});

	it('propagates CLI failures instead of reporting success', async () => {
		const failure = new Error('CLI unavailable');
		runFile.mockImplementation((_file, _args, _options, callback) =>
			callback(failure),
		);
		await expect(prependToNote('Text', 'ideas')).rejects.toMatchObject({
			status: 502,
			message: expect.stringContaining('CLI unavailable'),
		});
	});
});

describe('exact task completion', () => {
	beforeEach(() => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-07T12:00:00'));
	});

	it('completes all exact duplicates on the selected date, leaving longer titles and other dates unchanged', async () => {
		readFile.mockResolvedValue(
			[
				'- [ ] #todo Buy milk 📅 2026-11-07',
				'- [ ] #todo Buy milk chocolate 📅 2026-11-07',
				'- [ ] #todo Buy milk 📅 2026-11-07',
				'- [ ] #todo Buy milk 📅 2026-11-08',
			].join('\n'),
		);
		await completeTask('Buy milk', 'tasksToday', '2026-11-07');
		expect(writeFile).toHaveBeenCalledWith(
			MASTER_TASKLIST_PATH,
			[
				'- [x] #todo Buy milk 📅 2026-11-07 ✅ 2026-11-07',
				'- [ ] #todo Buy milk chocolate 📅 2026-11-07',
				'- [x] #todo Buy milk 📅 2026-11-07 ✅ 2026-11-07',
				'- [ ] #todo Buy milk 📅 2026-11-08',
			].join('\n'),
		);
	});

	it.each(['Buy', 'milk', 'buy milk', 'Buy milk '])(
		'rejects a non-exact title: %s',
		async (title) => {
			readFile.mockResolvedValue('- [ ] #todo Buy milk 📅 2026-11-07');
			await expect(
				completeTask(title, 'tasksToday', '2026-11-07'),
			).rejects.toThrow('Could not find a task to complete');
			expect(writeFile).not.toHaveBeenCalled();
		},
	);

	it.each([
		['tasksToday', '#todo', '- [ ]'],
		['tasksDailies', '#todo #daily #req', '> - [ ]'],
		['tasksHabits', '#todo #daily', '- [ ]'],
	])(
		'accepts the exact title fetched from %s, including parsed metadata spacing',
		async (type, tags, prefix) => {
			const line = `${prefix} ${tags} Buy #shopping milk 🌞 📅 2026-11-07`;
			readFile.mockImplementation(async (file) => {
				if (file === MASTER_TASKLIST_PATH)
					return type === 'tasksToday' ? line : '';
				return type === 'tasksToday' ? '' : line;
			});
			const data = await parseObsidianTasks();
			const group =
				data[type as 'tasksToday' | 'tasksDailies' | 'tasksHabits'];
			expect(group.tasks).toHaveLength(1);
			const { title, date } = group.tasks[0];
			await completeTask(title, type, date);
			expect(writeFile).toHaveBeenCalledWith(
				expect.any(String),
				`${line.replace('- [ ]', '- [x]')} ✅ 2026-11-07`,
			);
		},
	);

	it('compares calendar messages exactly using the same parser as fetching', async () => {
		const lines = [
			'## Day planner',
			'- [ ] 09:00 - 09:30 Buy milk #cal',
			'- [ ] 10:00 - 10:30 Buy milk chocolate #cal',
			'- [ ] 11:00 - 11:30 Buy milk #cal',
		];
		readFile.mockImplementation(async (file) =>
			file === MASTER_TASKLIST_PATH ? '' : lines.join('\n'),
		);
		const data = await parseObsidianTasks();
		expect(data.calendarTasks[0].message).toBe('Buy milk');
		await completeTask(data.calendarTasks[0].message, 'calendar');
		expect(writeFile).toHaveBeenCalledWith(
			expect.any(String),
			[
				lines[0],
				lines[1].replace('- [ ]', '- [x]'),
				lines[2],
				lines[3].replace('- [ ]', '- [x]'),
			].join('\n'),
		);
	});
});

describe('recurring task completion', () => {
	beforeEach(() => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-07T12:00:00'));
	});

	it.each([0, 1])(
		'creates the next occurrence when the task is at index %i',
		async (index) => {
			const task = '- [ ] #todo Buy milk 🔁 every week 📅 2026-11-07';
			const lines =
				index === 0 ? [task, 'Unrelated text'] : ['# Tasks', task];
			readFile.mockResolvedValue(lines.join('\n'));
			completeLines.mockResolvedValueOnce([
				'- [ ] #todo Buy milk 🔁 every week 📅 2026-11-14\n' +
					`${task.replace('- [ ]', '- [x]')} ✅ 2026-11-07`,
			]);
			await completeTask('Buy milk', 'tasksToday', '2026-11-07');
			const expected = [...lines];
			expected.splice(
				index,
				1,
				'- [ ] #todo Buy milk 🔁 every week 📅 2026-11-14',
				`${task.replace('- [ ]', '- [x]')} ✅ 2026-11-07`,
			);
			expect(writeFile).toHaveBeenCalledWith(
				MASTER_TASKLIST_PATH,
				expected.join('\n'),
			);
		},
	);

	it('does not duplicate completion or recurrence when the same request is retried', async () => {
		let note = '- [ ] #todo Buy milk 🔁 every week 📅 2026-11-07';
		readFile.mockImplementation(async () => note);
		completeLines.mockResolvedValueOnce([
			'- [ ] #todo Buy milk 🔁 every week 📅 2026-11-14\n' +
				'- [x] #todo Buy milk 🔁 every week 📅 2026-11-07 ✅ 2026-11-07',
		]);
		writeFile.mockImplementation(async (_path, content) => {
			note = content;
		});
		await completeTask('Buy milk', 'tasksToday', '2026-11-07');
		const completedNote = note;
		await expect(
			completeTask('Buy milk', 'tasksToday', '2026-11-07'),
		).rejects.toThrow('Could not find a task to complete');
		expect(note).toBe(completedNote);
		expect(writeFile).toHaveBeenCalledTimes(1);
	});
});

describe('rescheduling without a due date', () => {
	beforeEach(() => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-07T12:00:00'));
	});

	it.each([
		[1, '2026-11-08'],
		[7, '2026-11-14'],
		[30, '2026-12-07'],
	] as const)(
		'schedules a backlog task using the existing %i-day offset',
		async (days, date) => {
			readFile.mockResolvedValue('- [ ] #todo #bl Buy milk');
			const result = await moveTasksForward(
				[{ text: 'Buy milk', date: '' }],
				days,
			);
			expect(result).toEqual({
				updatedTasks: [{ title: 'Buy milk', date, previousDate: '' }],
				changedCount: 1,
				skippedTasks: [],
			});
			expect(writeFile).toHaveBeenCalledWith(
				MASTER_TASKLIST_PATH,
				`- [ ] #todo Buy milk 📅 ${date}`,
			);
		},
	);

	it('uses the current task day by default, including before the 01:00 cutoff', async () => {
		jest.setSystemTime(new Date('2026-11-08T00:30:00'));
		readFile.mockResolvedValue('- [ ] #todo #bl Buy milk');
		const result = await moveTasksForward([{ text: 'Buy milk', date: '' }]);
		expect(result.updatedTasks[0].date).toBe('2026-11-07');
	});

	it('schedules all exact undated duplicates, excluding other dates, similar titles, checked tasks and examples', async () => {
		const lines = [
			'---',
			'- [ ] #todo #bl Buy milk',
			'---',
			'Buy milk',
			'- [ ] #todo #bl Buy milk',
			'> * [ ] #BL #todo Buy milk',
			'- [ ] #todo #bl Buy milk chocolate',
			'- [ ] #todo #bl Buy milk 📅 2026-11-09',
			'- [x] #todo #bl Buy milk',
			'```',
			'- [ ] #todo #bl Buy milk',
			'```',
		];
		readFile.mockResolvedValue(lines.join('\n'));
		const result = await moveTasksForward(
			[{ text: 'Buy milk', date: '' }],
			undefined,
			undefined,
			'2026-11-21',
		);
		expect(result.changedCount).toBe(2);
		expect(result.skippedTasks).toEqual([]);
		const expected = [...lines];
		expected[4] = '- [ ] #todo Buy milk 📅 2026-11-21';
		expected[5] = '> * [ ] #todo Buy milk 📅 2026-11-21';
		expect(writeFile).toHaveBeenCalledTimes(1);
		expect(writeFile).toHaveBeenCalledWith(
			MASTER_TASKLIST_PATH,
			expected.join('\n'),
		);
	});

	it('removes only standalone backlog tags, preserving recurrence, other dates, whitespace and nested tags', async () => {
		readFile.mockResolvedValue(
			'  2) [ ] #BL #todo Buy milk #bl/shopping #bl-other #bl 🔁 every week ⏳ 2026-11-10  \r\n',
		);
		await moveTasksForward(
			[{ text: 'Buy milk', date: '' }],
			undefined,
			undefined,
			'2026-11-21',
		);
		expect(writeFile).toHaveBeenCalledWith(
			MASTER_TASKLIST_PATH,
			'  2) [ ] #todo Buy milk #bl/shopping #bl-other 🔁 every week ⏳ 2026-11-10 📅 2026-11-21  \r\n',
		);
	});

	it('keeps a block ID at the end of a newly dated task', async () => {
		readFile.mockResolvedValue('- [ ] #todo Buy milk #bl ^milk\n');
		await moveTasksForward([{ text: 'Buy milk ^milk', date: '' }], 1);
		expect(writeFile).toHaveBeenCalledWith(
			MASTER_TASKLIST_PATH,
			'- [ ] #todo Buy milk 📅 2026-11-08 ^milk\n',
		);
	});

	it('removes a backlog tag from a dated task even when its date is already the target', async () => {
		readFile.mockResolvedValue('- [ ] #todo Buy milk #bl 📅 2026-11-08');
		const result = await moveTasksForward(
			[{ text: 'Buy milk', date: '2026-11-08' }],
			1,
		);
		expect(result.changedCount).toBe(1);
		expect(writeFile).toHaveBeenCalledWith(
			MASTER_TASKLIST_PATH,
			'- [ ] #todo Buy milk 📅 2026-11-08',
		);
	});

	it('reports missing selections while scheduling matched undated tasks', async () => {
		readFile.mockResolvedValue('- [ ] #todo Buy milk ⏳ 2026-11-07');
		const missing = { text: 'Missing', date: '' };
		const result = await moveTasksForward(
			[{ text: 'Buy milk', date: '' }, missing],
			1,
		);
		expect(result.changedCount).toBe(1);
		expect(result.skippedTasks).toEqual([missing]);
		expect(writeFile).toHaveBeenCalledWith(
			MASTER_TASKLIST_PATH,
			'- [ ] #todo Buy milk ⏳ 2026-11-07 📅 2026-11-08',
		);
	});

	it('does not write an already scheduled task without a backlog tag when the target date is unchanged', async () => {
		readFile.mockResolvedValue('- [ ] #todo Buy milk 📅 2026-11-08');
		const result = await moveTasksForward(
			[{ text: 'Buy milk', date: '2026-11-08' }],
			1,
		);
		expect(result).toMatchObject({ changedCount: 0, skippedTasks: [] });
		expect(writeFile).not.toHaveBeenCalled();
	});

	it.each(['- [ ] #todo Buy milk 📅 someday'])(
		'skips a selection whose exact title does not match: %s',
		async (undated) => {
			const lines = [undated, '- [ ] #todo Other task 📅 2026-11-07'];
			readFile.mockResolvedValue(lines.join('\n'));
			const result = await moveTasksForward(
				[{ text: 'Buy milk', date: '' }],
				1,
			);
			expect(result.changedCount).toBe(0);
			expect(writeFile).not.toHaveBeenCalled();
		},
	);

	it('schedules undated tasks and reschedules dated tasks in the same request', async () => {
		readFile.mockResolvedValue(
			[
				'- [ ] #todo #bl Buy milk',
				'- [ ] #todo Buy bread 📅  2026-11-07',
			].join('\n'),
		);
		await moveTasksForward(
			[
				{ text: 'Buy milk', date: '' },
				{ text: 'Buy bread', date: '2026-11-07' },
			],
			1,
		);
		expect(writeFile).toHaveBeenCalledWith(
			MASTER_TASKLIST_PATH,
			[
				'- [ ] #todo Buy milk 📅 2026-11-08',
				'- [ ] #todo Buy bread 📅  2026-11-08',
			].join('\n'),
		);
	});
});

describe('task read failures', () => {
	it.each(['ENOENT', 'EACCES', 'EIO'])(
		'aborts rescheduling after %s without writing',
		async (code) => {
			const failure = readError(code);
			readFile.mockRejectedValue(failure);
			await expect(
				moveTasksForward([{ text: 'Task', date: '2026-11-06' }], 1),
			).rejects.toBe(failure);
			expect(writeFile).not.toHaveBeenCalled();
		},
	);

	it('aborts expired-task rollover when the initial read fails', async () => {
		const failure = readError('EACCES');
		readFile.mockRejectedValue(failure);
		await expect(moveExpiredTasks()).rejects.toBe(failure);
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('aborts rollover if the second read fails after tasks were selected', async () => {
		const failure = readError('EIO');
		readFile
			.mockResolvedValueOnce('- [ ] #todo Task 📅 2000-01-01')
			.mockRejectedValueOnce(failure);
		await expect(moveExpiredTasks()).rejects.toBe(failure);
		expect(readFile).toHaveBeenCalledTimes(2);
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('propagates completion read errors without writing', async () => {
		const failure = readError('EIO');
		readFile.mockRejectedValue(failure);
		await expect(
			completeTask('Task', 'tasksToday', '2026-11-06'),
		).rejects.toBe(failure);
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('still reschedules a readable task and preserves unrelated lines', async () => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-06T12:00:00'));
		readFile.mockResolvedValue(
			'# Tasks\n- [ ] #todo Task 📅 2026-11-06\nUnrelated text',
		);
		await moveTasksForward([{ text: 'Task', date: '2026-11-06' }], 1);
		expect(writeFile).toHaveBeenCalledWith(
			MASTER_TASKLIST_PATH,
			'# Tasks\n- [ ] #todo Task 📅 2026-11-07\nUnrelated text',
		);
	});

	it('allows an absent daily note when reading the dashboard', async () => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-07T12:00:00'));
		readFile.mockImplementation(async (file) => {
			if (file === MASTER_TASKLIST_PATH)
				return '- [ ] #todo Task 📅 2026-11-07';
			throw readError('ENOENT');
		});
		const data = await parseObsidianTasks();
		expect(data.tasksDailies.fileExists).toBe(false);
		expect(data.tasksToday.tasks).toHaveLength(1);
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('does not hide daily-note permission errors as missing notes', async () => {
		const failure = readError('EACCES');
		readFile.mockRejectedValue(failure);
		await expect(parseObsidianTasks()).rejects.toBe(failure);
		expect(writeFile).not.toHaveBeenCalled();
	});
});

describe('batch mutations and error reporting', () => {
	beforeEach(() => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-07T12:00:00'));
	});

	it('creates several tasks in one CLI prepend, in input order, with validated tags', async () => {
		const result = await createScheduledTasks([
			{
				task: 'Buy milk',
				date: '2026-11-07',
				tags: ['#TODO', 'Casa/compras', 'salud-física'],
			},
			{ task: 'Buy bread', date: '2026-11-08' },
		]);
		expect(result.changedCount).toBe(2);
		expect(runFile).toHaveBeenCalledTimes(1);
		expect(runFile.mock.calls[0][1]).toEqual([
			`vault=${OBSIDIAN_VAULT}`,
			'prepend',
			'path=Master Task List.md',
			'content=- [ ] #todo Buy milk #casa/compras #salud-física 📅 2026-11-07\n- [ ] #todo Buy bread 📅 2026-11-08',
		]);
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('validates all creation entries before inserting anything', async () => {
		await expect(
			createScheduledTasks([
				{ task: 'Valid task', date: '2026-11-07' },
				{ task: 'Invalid date', date: '2026-02-30' },
			]),
		).rejects.toMatchObject({ status: 400 });
		expect(runFile).not.toHaveBeenCalled();
	});

	it('surfaces CLI errors even if the process exits successfully', async () => {
		runFile.mockImplementation((_file, _args, _options, callback) =>
			callback(null, { stdout: 'Error: File not found.\n', stderr: '' }),
		);
		await expect(
			createScheduledTasks([{ task: 'Buy milk', date: '2026-11-07' }]),
		).rejects.toMatchObject({
			status: 502,
			message: expect.stringContaining('File not found'),
		});
	});

	it('groups note arrays by destination, supports append, and preserves item order', async () => {
		const result = await prependToNotes([
			{ file: 'ideas', textLine: ['First idea', 'Second idea'] },
			{ file: 'ideas', textLine: 'Third idea' },
			{
				file: 'grocery',
				textLine: ['- [ ] Milk', '- [ ] Bread'],
				position: 'append',
			},
		]);
		expect(result.changedCount).toBe(5);
		expect(runFile).toHaveBeenCalledTimes(2);
		expect(runFile.mock.calls[0][1]).toContain(
			'content=- [ ] First idea\n- [ ] Second idea\n- [ ] Third idea',
		);
		expect(runFile.mock.calls[1][1]).toEqual([
			`vault=${OBSIDIAN_VAULT}`,
			'append',
			`path=${FILE_PATHS.grocery}`,
			'content=- [ ] Milk\n- [ ] Bread',
		]);
	});

	it('reports earlier groups if a later note destination fails', async () => {
		runFile
			.mockImplementationOnce((_file, _args, _options, callback) =>
				callback(null, { stdout: '', stderr: '' }),
			)
			.mockImplementationOnce((_file, _args, _options, callback) =>
				callback(new Error('Disconnected')),
			);
		await expect(
			prependToNotes([
				{ file: 'ideas', textLine: 'Idea' },
				{ file: 'grocery', textLine: 'Milk' },
			]),
		).rejects.toMatchObject({
			status: 502,
			details: {
				completedGroups: ['ideas:prepend'],
				failedGroup: 'grocery:prepend',
			},
		});
	});

	it('completes different tasks and duplicate recurring tasks with one read/write per file', async () => {
		readFile.mockResolvedValue(
			[
				'- [ ] #todo Buy milk 🔁 every week 📅 2026-11-07',
				'* [ ] #todo Buy bread 📅 2026-11-07',
				'- [ ] #todo Buy milk 🔁 every week 📅 2026-11-07',
			].join('\n'),
		);
		const recurring =
			'- [ ] #todo Buy milk 🔁 every week 📅 2026-11-14\n' +
			'- [x] #todo Buy milk 🔁 every week 📅 2026-11-07 ✅ 2026-11-07';
		completeLines.mockResolvedValueOnce([
			recurring,
			'* [x] #todo Buy bread 📅 2026-11-07 ✅ 2026-11-07',
			recurring,
		]);
		const result = await completeTasks([
			{ title: 'Buy milk', type: 'tasksToday', date: '2026-11-07' },
			{ title: 'Buy bread', type: 'tasksToday', date: '2026-11-07' },
		]);
		expect(result.changedCount).toBe(3);
		expect(readFile).toHaveBeenCalledTimes(1);
		expect(completeLines).toHaveBeenCalledTimes(1);
		expect(writeFile).toHaveBeenCalledTimes(1);
		const content = writeFile.mock.calls[0][1] as string;
		expect((content.match(/📅 2026-11-14/g) ?? []).length).toBe(2);
		expect((content.match(/✅ 2026-11-07/g) ?? []).length).toBe(3);
		expect(content).toContain('* [x] #todo Buy bread');
	});

	it('does not write any destination if another completion selection is missing', async () => {
		readFile.mockResolvedValue('- [ ] #todo Buy milk 📅 2026-11-07');
		await expect(
			completeTasks([
				{ title: 'Buy milk', type: 'tasksToday', date: '2026-11-07' },
				{ title: 'Missing', type: 'grocery' },
			]),
		).rejects.toMatchObject({ status: 404 });
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('rejects unknown completion types before reading or writing', async () => {
		await expect(
			completeTask('Buy milk', 'unexpected', '2026-11-07'),
		).rejects.toMatchObject({ status: 400 });
		expect(readFile).not.toHaveBeenCalled();
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('supports shopping completion without changing similar titles or checked items', async () => {
		readFile.mockResolvedValue(
			'- [ ] Milk\n* [ ] Milk chocolate\n> + [ ] Bread\n- [X] Eggs',
		);
		const result = await completeTasks([
			{ title: 'Milk', type: 'grocery' },
			{ title: 'Bread', type: 'shopping' },
		]);
		expect(result.changedCount).toBe(2);
		expect(readFile).toHaveBeenCalledTimes(1);
		expect(writeFile).toHaveBeenCalledWith(
			expect.stringContaining(FILE_PATHS.grocery),
			'- [x] Milk ✅ 2026-11-07\n* [ ] Milk chocolate\n> + [x] Bread ✅ 2026-11-07\n- [X] Eggs',
		);
	});

	it('reports file-write failure and partial progress instead of returning success', async () => {
		readFile.mockResolvedValue('- [ ] #todo Buy milk 📅 2026-11-07');
		writeFile.mockRejectedValue(new Error('Disk full'));
		await expect(
			completeTask('Buy milk', 'tasksToday', '2026-11-07'),
		).rejects.toMatchObject({
			status: 500,
			details: { completedFiles: [], failedFile: MASTER_TASKLIST_PATH },
		});
	});

	it('does not write master or shopping files when plugin transformation fails', async () => {
		readFile.mockImplementation(async (file) =>
			file === MASTER_TASKLIST_PATH
				? '- [ ] #todo Buy milk 📅 2026-11-07'
				: '- [ ] Bread',
		);
		const failure = new Error('Tasks plugin unavailable');
		completeLines.mockRejectedValueOnce(failure);
		await expect(
			completeTasks([
				{ title: 'Buy milk', type: 'tasksToday', date: '2026-11-07' },
				{ title: 'Bread', type: 'grocery' },
			]),
		).rejects.toBe(failure);
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('batches plugin completion across master and daily files using vault-relative paths', async () => {
		readFile.mockImplementation(async (file) =>
			file === MASTER_TASKLIST_PATH
				? '- [ ] #todo Buy milk 📅 2026-11-07'
				: '- [ ] #todo #daily Read 📅 2026-11-07',
		);
		await completeTasks([
			{ title: 'Buy milk', type: 'tasksToday', date: '2026-11-07' },
			{ title: 'Read', type: 'tasksHabits', date: '2026-11-07' },
		]);
		expect(completeLines).toHaveBeenCalledTimes(1);
		expect(completeLines.mock.calls[0][0]).toEqual([
			{
				line: '- [ ] #todo Buy milk 📅 2026-11-07',
				path: 'Master Task List.md',
			},
			{
				line: '- [ ] #todo #daily Read 📅 2026-11-07',
				path: 'Daily Notes/2026/Nov/2026-11-07.md',
			},
		]);
		expect(writeFile).toHaveBeenCalledTimes(2);
	});

	it('reschedules exact fetched titles and dates, excluding prose, examples and completed tasks', async () => {
		readFile.mockResolvedValue(
			[
				'- [ ] #TODO Buy #casa milk 📅 2026-11-07',
				'- [ ] #todo Buy milk chocolate 📅 2026-11-07',
				'- [ ] #todo Buy milk 📅 2026-11-08',
				'- [X] #todo Buy milk 📅 2026-11-07',
				'```',
				'- [ ] #todo Buy milk 📅 2026-11-07',
				'```',
			].join('\n'),
		);
		const result = await moveTasksForward(
			[{ text: 'Buy milk', date: '2026-11-07' }],
			2,
		);
		expect(result.changedCount).toBe(1);
		const content = writeFile.mock.calls[0][1] as string;
		expect(content.split('\n')[0]).toBe(
			'- [ ] #TODO Buy #casa milk 📅 2026-11-09',
		);
		expect(content.split('\n')[1]).toContain('2026-11-07');
		expect(content.split('\n')[3]).toContain('2026-11-07');
		expect(content.split('\n')[5]).toContain('2026-11-07');
	});

	it('returns finite progress and counts completion from status and done date', async () => {
		readFile.mockImplementation(async (file) =>
			file === MASTER_TASKLIST_PATH
				? [
						'- [x] #todo Done yesterday 📅 2026-11-07 ✅ 2026-11-06',
						'- [ ] #todo Pending 📅 2026-11-07',
						'- [x] #todo Finished overdue 📅 2026-11-06 ✅ 2026-11-07',
						'Prose #todo 📅 2026-11-07',
					].join('\n')
				: '',
		);
		const result = await parseObsidianTasks();
		expect(result.tasksToday).toMatchObject({
			progress: 50,
			completedCount: 1,
		});
		expect(result.tasksToday.tasks.map((task) => task.title)).toEqual([
			'Pending',
		]);
		expect(result.tasksDailies.progress).toBe(0);
		expect(result.tasksHabits.progress).toBe(0);
	});
});

describe('01:00 local task-day boundary', () => {
	it.each([
		['2026-11-08T00:00:00', '2026-11-07'],
		['2026-11-08T00:59:59', '2026-11-07'],
		['2026-11-08T01:00:00', '2026-11-08'],
	])(
		'uses one task day for daily paths, dashboard, NFC, completion and rescheduling at %s',
		async (now, date) => {
			jest.useFakeTimers().setSystemTime(new Date(now));
			expect(getDailyNotePath()).toContain(`${date}.md`);
			readFile.mockImplementation(async (file) =>
				file === MASTER_TASKLIST_PATH
					? `- [ ] #todo Buy milk 📅 ${date}`
					: '',
			);
			const data = await parseObsidianTasks();
			expect(data.tasksToday.tasks).toHaveLength(1);
			await addNewNFCTask('dishes');
			expect(runFile.mock.calls[0][1].at(-1)).toContain(`📅 ${date}`);
			await completeTask('Buy milk', 'tasksToday');
			expect(writeFile.mock.calls[0][1]).toContain(`✅ ${date}`);
			const moved = await moveTasksForward(
				[{ text: 'Buy milk', date }],
				0,
			);
			expect(moved.changedCount).toBe(0);
		},
	);

	it('propagates daily-note read failures instead of creating a replacement', async () => {
		readFile.mockRejectedValue(readError('EACCES'));
		await expect(createDailyNote()).rejects.toMatchObject({
			code: 'EACCES',
		});
		expect(runFile).not.toHaveBeenCalled();
	});

	it('uses the previous day once for shopping completion before 01:00', async () => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-08T00:30:00'));
		readFile.mockResolvedValue('- [ ] Milk');
		await completeTask('Milk', 'grocery');
		expect(writeFile).toHaveBeenCalledWith(
			expect.any(String),
			'- [x] Milk ✅ 2026-11-07',
		);
	});

	it.each([
		'Templates/Daily_ES',
		'Templates/Daily_ES.md',
		'Templates/Daily_ES.MD',
		'Templates/Personal/Daily_ES.md',
		'Daily_ES',
	])('creates a daily note using configured template %s', async (template) => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-08T12:00:00'));
		readFile
			.mockRejectedValueOnce(readError('ENOENT'))
			.mockResolvedValueOnce(
				JSON.stringify({ template }),
			);
		const result = await createDailyNote();
		expect(result).toEqual({
			created: true,
			path: 'Daily Notes/2026/Nov/2026-11-08.md',
		});
		expect(runFile).toHaveBeenCalledTimes(1);
		expect(runFile.mock.calls[0][1]).toEqual([
			`vault=${OBSIDIAN_VAULT}`,
			'create',
			'path=Daily Notes/2026/Nov/2026-11-08.md',
			'open',
			'template=Daily_ES',
		]);
		expect(readFile).toHaveBeenCalledTimes(2);
	});
});

describe('undated master-list completion', () => {
	beforeEach(() => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-08T12:00:00'));
	});

	it.each(['', ' #bl'])(
		'completes an exact undated master-list task with suffix %s without scheduling it',
		async (suffix) => {
			const lines = [
				`- [ ] #todo Buy milk${suffix}`,
				'- [ ] #todo Buy milk 📅 2026-11-08',
				'- [ ] #todo Buy milk chocolate',
				'- [x] #todo Buy milk ✅ 2026-11-07',
			];
			readFile.mockResolvedValue(lines.join('\n'));
			const result = await completeTasks([
				{ title: 'Buy milk', date: '', type: 'tasksToday' },
			]);
			expect(result.changedCount).toBe(1);
			expect(result.updatedTasks[0]).toMatchObject({
				title: 'Buy milk',
				date: '',
			});
			expect(writeFile).toHaveBeenCalledWith(
				MASTER_TASKLIST_PATH,
				[
					`- [x] #todo Buy milk${suffix} ✅ 2026-11-08`,
					...lines.slice(1),
				].join('\n'),
			);
			expect(completeLines).toHaveBeenCalledWith(
				[{ path: 'Master Task List.md', line: lines[0] }],
				expect.any(Number),
			);
		},
	);

	it('keeps omitted-date completion scoped to the current task day', async () => {
		readFile.mockResolvedValue(
			'- [ ] #todo Buy milk\n- [ ] #todo Buy milk 📅 2026-11-08',
		);
		await completeTask('Buy milk', 'tasksToday');
		expect(writeFile).toHaveBeenCalledWith(
			MASTER_TASKLIST_PATH,
			'- [ ] #todo Buy milk\n- [x] #todo Buy milk 📅 2026-11-08 ✅ 2026-11-08',
		);
	});

	it.each(['tasksDailies', 'tasksHabits', 'daily', 'optional'])(
		'still requires dates for %s completion',
		async (type) => {
			await expect(
				completeTask('Buy milk', type, ''),
			).rejects.toMatchObject({ status: 400 });
			expect(readFile).not.toHaveBeenCalled();
			expect(writeFile).not.toHaveBeenCalled();
		},
	);
});
