import { execFile } from 'child_process';
import { runInNewContext } from 'vm';
import { completeTaskLinesWithPlugin } from '../../src/services/tasks-api';
import { OBSIDIAN_VAULT } from '../../src/constants/constants';

jest.mock('child_process', () => ({ execFile: jest.fn() }));

const execute = execFile as unknown as jest.Mock;
const originalNow = () => 123;
let moment: { now: () => number };
let toggle: jest.Mock;
let context: Record<string, any>;

beforeEach(() => {
	jest.resetAllMocks();
	moment = { now: originalNow };
	toggle = jest.fn((line: string) => `Updated: ${line}`);
	context = {
		window: { moment },
		app: {
			plugins: {
				plugins: {
					'obsidian-tasks-plugin': {
						apiV1: { executeToggleTaskDoneCommand: toggle },
					},
				},
			},
		},
	};
	execute.mockImplementation((_file, args, _options, callback) => {
		try {
			const result = runInNewContext(
				args[2].slice('code='.length),
				context,
			);
			callback(null, { stdout: `=> ${result}\n`, stderr: '' });
		} catch (error) {
			callback(null, {
				stdout: `Error: ${(error as Error).message}`,
				stderr: '',
			});
		}
	});
});

it('processes all lines and paths in one CLI invocation and restores the plugin clock', async () => {
	const tasks = [
		{ line: '- [ ] #todo Milk 📅 2026-11-06', path: 'Master Task List.md' },
		{
			line: '- [ ] #todo Bread 📅 2026-11-06',
			path: 'Master Task List.md',
		},
		{
			line: '- [ ] #todo Habit 📅 2026-11-06',
			path: 'Daily Notes/2026/Nov/2026-11-06.md',
		},
	];
	const timestamp = new Date('2026-11-06T00:30:00').getTime();
	toggle.mockImplementation((line) => {
		expect(moment.now()).toBe(timestamp);
		return `Transformed ${line}`;
	});
	const result = await completeTaskLinesWithPlugin(tasks, timestamp);
	expect(result).toEqual(tasks.map((task) => `Transformed ${task.line}`));
	expect(execute).toHaveBeenCalledTimes(1);
	expect(execute.mock.calls[0][1].slice(0, 2)).toEqual([
		`vault=${OBSIDIAN_VAULT}`,
		'eval',
	]);
	expect(execute.mock.calls[0][2]).toMatchObject({ shell: false });
	expect(toggle.mock.calls).toEqual(
		tasks.map((task) => [task.line, task.path]),
	);
	expect(moment.now).toBe(originalNow);
});

it('keeps quotes, newlines and executable-looking task content as literal data', async () => {
	const line =
		'- [ ] #todo "); globalThis.compromised = true; // `code` ${code}\n$HOME';
	const path = 'Folder/"quoted" note.md';
	const result = await completeTaskLinesWithPlugin([{ line, path }], 1000);
	expect(toggle).toHaveBeenCalledWith(line, path);
	expect(result).toEqual([`Updated: ${line}`]);
	expect(context.compromised).toBeUndefined();
});

it('normalizes the server global filter without changing other tags or the input array', async () => {
	const tasks = [
		{ line: '- [ ] #TODO Milk #Home #todo/shopping', path: 'List.md' },
	];
	await completeTaskLinesWithPlugin(tasks, 1000);
	expect(toggle).toHaveBeenCalledWith(
		'- [ ] #todo Milk #Home #todo/shopping',
		'List.md',
	);
	expect(tasks[0].line).toBe('- [ ] #TODO Milk #Home #todo/shopping');
});

it('restores the clock and rejects the whole batch when a plugin call throws', async () => {
	toggle
		.mockImplementationOnce(() => 'First replacement')
		.mockImplementationOnce(() => {
			throw new Error('Plugin failure');
		});
	await expect(
		completeTaskLinesWithPlugin(
			[
				{ line: 'First', path: 'List.md' },
				{ line: 'Second', path: 'List.md' },
			],
			1000,
		),
	).rejects.toMatchObject({
		status: 502,
		message: expect.stringContaining('Plugin failure'),
	});
	expect(moment.now).toBe(originalNow);
});

it('reports an unavailable Tasks plugin without changing its clock', async () => {
	context.app.plugins.plugins = {};
	await expect(
		completeTaskLinesWithPlugin([{ line: 'Task', path: 'List.md' }], 1000),
	).rejects.toMatchObject({
		status: 502,
		message: expect.stringContaining('unavailable'),
	});
	expect(moment.now).toBe(originalNow);
});

it.each(['not JSON', '[]', '[123]', '["one", "two"]'])(
	'rejects an invalid CLI result: %s',
	async (stdout) => {
		execute.mockImplementation((_file, _args, _options, callback) =>
			callback(null, { stdout, stderr: '' }),
		);
		await expect(
			completeTaskLinesWithPlugin(
				[{ line: 'Task', path: 'List.md' }],
				1000,
			),
		).rejects.toMatchObject({
			status: 502,
			message: expect.stringContaining('invalid completion response'),
		});
	},
);

it('preserves multiline replacements and empty results for plugin on-completion actions', async () => {
	toggle
		.mockReturnValueOnce(
			'- [ ] Next occurrence\n- [x] Completed occurrence',
		)
		.mockReturnValueOnce('');
	expect(
		await completeTaskLinesWithPlugin(
			[
				{ line: 'Recurring', path: 'List.md' },
				{ line: 'Delete on completion', path: 'List.md' },
			],
			1000,
		),
	).toEqual(['- [ ] Next occurrence\n- [x] Completed occurrence', '']);
});

it('does not invoke the CLI for an empty plugin batch', async () => {
	expect(await completeTaskLinesWithPlugin([], 1000)).toEqual([]);
	expect(execute).not.toHaveBeenCalled();
});
