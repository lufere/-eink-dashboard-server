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
