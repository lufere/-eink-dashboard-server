import { exec, execFile } from 'child_process';
import { promises as fs } from 'fs';
import { MASTER_TASKLIST_PATH, OBSIDIAN_CLI_PATH } from '../../src/constants/constants';
import { filePathMappingKey } from '../../src/constants/File-path-mappings';
import {
	completeTask,
	moveExpiredTasks,
	moveTasksForward,
	parseObsidianTasks,
	prependToNote,
} from '../../src/controller/obsidian-data';

jest.mock('fs', () => ({
	promises: { readFile: jest.fn(), writeFile: jest.fn() },
}));
jest.mock('child_process', () => ({ exec: jest.fn(), execFile: jest.fn() }));
jest.mock('../../src/model/quote.model', () => ({
	getCurrentQuote: jest.fn().mockResolvedValue('Test quote'),
}));

const readFile = fs.readFile as jest.Mock;
const writeFile = fs.writeFile as jest.Mock;
const runFile = execFile as unknown as jest.Mock;
const readError = (code: string) => Object.assign(new Error(code), { code });

beforeEach(() => {
	jest.resetAllMocks();
	jest.spyOn(console, 'log').mockImplementation(() => {});
	writeFile.mockResolvedValue(undefined);
	// Model the promisified stdout/stderr result without launching Obsidian.
	runFile.mockImplementation((_file, _args, _options, callback) =>
		callback(null, { stdout: '', stderr: '' }),
	);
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
			['prepend', 'path=Ideas.md', `content=${content}`],
			{ shell: false },
			expect.any(Function),
		);
		expect(exec).not.toHaveBeenCalled();
	});

	it('uses the allowed shopping destination', async () => {
		await prependToNote('- [ ] Milk', 'grocery');
		expect(runFile.mock.calls[0][1]).toEqual([
			'prepend', 'path=Shopping/Super.md', 'content=- [ ] Milk',
		]);
	});

	it.each(['unknown', '__proto__', 'constructor'])('rejects destination %s', async (file) => {
		await expect(prependToNote('Text', file as filePathMappingKey))
			.rejects.toThrow('Unsupported note destination');
		expect(runFile).not.toHaveBeenCalled();
	});

	it('rejects non-string content before running the CLI', async () => {
		await expect(prependToNote(undefined as unknown as string, 'ideas'))
			.rejects.toThrow('Note content must be a string');
		expect(runFile).not.toHaveBeenCalled();
	});

	it('propagates CLI failures instead of reporting success', async () => {
		const failure = new Error('CLI unavailable');
		runFile.mockImplementation((_file, _args, _options, callback) => callback(failure));
		await expect(prependToNote('Text', 'ideas')).rejects.toBe(failure);
	});
});

describe('exact task completion', () => {
	beforeEach(() => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-07T12:00:00'));
	});

	it('completes all exact duplicates on the selected date, leaving longer titles and other dates unchanged', async () => {
		readFile.mockResolvedValue([
			'- [ ] #todo Buy milk 📅 2026-11-07',
			'- [ ] #todo Buy milk chocolate 📅 2026-11-07',
			'- [ ] #todo Buy milk 📅 2026-11-07',
			'- [ ] #todo Buy milk 📅 2026-11-08',
		].join('\n'));
		await completeTask('Buy milk', 'tasksToday', '2026-11-07');
		expect(writeFile).toHaveBeenCalledWith(MASTER_TASKLIST_PATH, [
			'- [x] #todo Buy milk 📅 2026-11-07 ✅ 2026-11-07',
			'- [ ] #todo Buy milk chocolate 📅 2026-11-07',
			'- [x] #todo Buy milk 📅 2026-11-07 ✅ 2026-11-07',
			'- [ ] #todo Buy milk 📅 2026-11-08',
		].join('\n'));
	});

	it.each(['Buy', 'milk', 'buy milk', 'Buy milk '])('rejects a non-exact title: %s', async (title) => {
		readFile.mockResolvedValue('- [ ] #todo Buy milk 📅 2026-11-07');
		await expect(completeTask(title, 'tasksToday', '2026-11-07'))
			.rejects.toThrow('Could not find a task to complete');
		expect(writeFile).not.toHaveBeenCalled();
	});

	it.each([
		['tasksToday', '#todo', '- [ ]'],
		['tasksDailies', '#todo #daily #req', '> - [ ]'],
		['tasksHabits', '#todo #daily', '- [ ]'],
	])('accepts the exact title fetched from %s, including parsed metadata spacing', async (type, tags, prefix) => {
		const line = `${prefix} ${tags} Buy #shopping milk 🌞 📅 2026-11-07`;
		readFile.mockImplementation(async (file) => {
			if (file === MASTER_TASKLIST_PATH) return type === 'tasksToday' ? line : '';
			return type === 'tasksToday' ? '' : line;
		});
		const data = await parseObsidianTasks();
		const group = data[type as 'tasksToday' | 'tasksDailies' | 'tasksHabits'];
		expect(group.tasks).toHaveLength(1);
		const { title, date } = group.tasks[0];
		await completeTask(title, type, date);
		expect(writeFile).toHaveBeenCalledWith(
			expect.any(String),
			`${line.replace('- [ ]', '- [x]')} ✅ 2026-11-07`,
		);
	});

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
		expect(writeFile).toHaveBeenCalledWith(expect.any(String), [
			lines[0],
			lines[1].replace('- [ ]', '- [x]'),
			lines[2],
			lines[3].replace('- [ ]', '- [x]'),
		].join('\n'));
	});
});

describe('recurring task completion', () => {
	beforeEach(() => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-07T12:00:00'));
	});

	it.each([0, 1])('creates the next occurrence when the task is at index %i', async (index) => {
		const task = '- [ ] #todo Buy milk 🔁 every week 📅 2026-11-07';
		const lines = index === 0 ? [task, 'Unrelated text'] : ['# Tasks', task];
		readFile.mockResolvedValue(lines.join('\n'));
		await completeTask('Buy milk', 'tasksToday', '2026-11-07');
		const expected = [...lines];
		expected.splice(index, 1,
			'- [ ] #todo Buy milk 🔁 every week 📅 2026-11-14',
			`${task.replace('- [ ]', '- [x]')} ✅ 2026-11-07`,
		);
		expect(writeFile).toHaveBeenCalledWith(MASTER_TASKLIST_PATH, expected.join('\n'));
	});

	it('does not duplicate completion or recurrence when the same request is retried', async () => {
		let note = '- [ ] #todo Buy milk 🔁 every week 📅 2026-11-07';
		readFile.mockImplementation(async () => note);
		writeFile.mockImplementation(async (_path, content) => { note = content; });
		await completeTask('Buy milk', 'tasksToday', '2026-11-07');
		const completedNote = note;
		await expect(completeTask('Buy milk', 'tasksToday', '2026-11-07'))
			.rejects.toThrow('Could not find a task to complete');
		expect(note).toBe(completedNote);
		expect(writeFile).toHaveBeenCalledTimes(1);
	});
});

describe('rescheduling without a due date', () => {
	beforeEach(() => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-07T12:00:00'));
	});

	it.each([
		'- [ ] #todo Buy milk',
		'- [ ] #todo Buy milk 📅 someday',
		'- [ ] #todo Buy milk ⏳ 2026-11-07',
	])('preserves the entire undated line: %s', async (undated) => {
		const lines = [undated, '- [ ] #todo Other task 📅 2026-11-07'];
		readFile.mockResolvedValue(lines.join('\n'));
		await moveTasksForward([{ text: 'Buy milk', date: '' }], 1);
		expect(writeFile).toHaveBeenCalledWith(MASTER_TASKLIST_PATH, lines.join('\n'));
	});

	it('reschedules dated tasks in a mixed request while preserving undated tasks', async () => {
		readFile.mockResolvedValue([
			'- [ ] #todo Buy milk',
			'- [ ] #todo Buy bread 📅  2026-11-07',
		].join('\n'));
		await moveTasksForward([
			{ text: 'Buy milk', date: '' },
			{ text: 'Buy bread', date: '2026-11-07' },
		], 1);
		expect(writeFile).toHaveBeenCalledWith(MASTER_TASKLIST_PATH, [
			'- [ ] #todo Buy milk',
			'- [ ] #todo Buy bread 📅  2026-11-08',
		].join('\n'));
	});
});

describe('task read failures', () => {
	it.each(['ENOENT', 'EACCES', 'EIO'])('aborts rescheduling after %s without writing', async (code) => {
		const failure = readError(code);
		readFile.mockRejectedValue(failure);
		await expect(moveTasksForward([{ text: 'Task', date: '2026-11-06' }], 1))
			.rejects.toBe(failure);
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('aborts expired-task rollover when the initial read fails', async () => {
		const failure = readError('EACCES');
		readFile.mockRejectedValue(failure);
		await expect(moveExpiredTasks()).rejects.toBe(failure);
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('aborts rollover if the second read fails after tasks were selected', async () => {
		const failure = readError('EIO');
		readFile.mockResolvedValueOnce('- [ ] #todo Task 📅 2000-01-01')
			.mockRejectedValueOnce(failure);
		await expect(moveExpiredTasks()).rejects.toBe(failure);
		expect(readFile).toHaveBeenCalledTimes(2);
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('propagates completion read errors without writing', async () => {
		const failure = readError('EIO');
		readFile.mockRejectedValue(failure);
		await expect(completeTask('Task', 'tasksToday', '2026-11-06'))
			.rejects.toBe(failure);
		expect(writeFile).not.toHaveBeenCalled();
	});

	it('still reschedules a readable task and preserves unrelated lines', async () => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-06T12:00:00'));
		readFile.mockResolvedValue('# Tasks\n- [ ] #todo Task 📅 2026-11-06\nUnrelated text');
		await moveTasksForward([{ text: 'Task', date: '2026-11-06' }], 1);
		expect(writeFile).toHaveBeenCalledWith(
			MASTER_TASKLIST_PATH,
			'# Tasks\n- [ ] #todo Task 📅 2026-11-07\nUnrelated text',
		);
	});

	it('allows an absent daily note when reading the dashboard', async () => {
		jest.useFakeTimers().setSystemTime(new Date('2026-11-07T12:00:00'));
		readFile.mockImplementation(async (file) => {
			if (file === MASTER_TASKLIST_PATH) return '- [ ] #todo Task 📅 2026-11-07';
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
