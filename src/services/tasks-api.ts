import { runObsidianCommand } from './obsidian-cli';
import { HttpError } from '../utils/http-error';

export interface TaskLineInput {
	line: string;
	path: string;
}

export const completeTaskLinesWithPlugin = async (
	tasks: TaskLineInput[],
	taskDayTimestamp: number,
): Promise<string[]> => {
	if (!tasks.length) return [];
	// Only data is interpolated. The executable code is fixed and never accepts caller code.
	const payload = JSON.stringify({
		tasks: tasks.map((task) => ({
			...task,
			// The server uses #todo; Tasks' global filter itself is case-sensitive.
			line: task.line.replace(/(?<!\S)#todo(?=\s|$)/giu, '#todo'),
		})),
		taskDayTimestamp,
	});
	const code = `(() => {
		const { tasks, taskDayTimestamp } = ${payload};
		const api = app.plugins.plugins['obsidian-tasks-plugin']?.apiV1;
		if (typeof api?.executeToggleTaskDoneCommand !== 'function')
			throw new Error('The Tasks plugin completion API is unavailable');
		const moment = window.moment;
		const originalNow = moment.now;
		try {
			// The Tasks API is synchronous. Restore its clock before returning to Obsidian.
			// This applies the 01:00 task day to both done dates and "when done" recurrence.
			moment.now = () => taskDayTimestamp;
			return JSON.stringify(tasks.map(task =>
				api.executeToggleTaskDoneCommand(task.line, task.path)));
		} finally {
			moment.now = originalNow;
		}
	})()`;
	const output = await runObsidianCommand('eval', [`code=${code}`]);
	try {
		const result: unknown = JSON.parse(output.replace(/^=>\s*/, ''));
		if (
			!Array.isArray(result) ||
			result.length !== tasks.length ||
			result.some((line) => typeof line !== 'string')
		)
			throw new Error('Invalid completion results');
		return result;
	} catch {
		throw new HttpError(
			502,
			'Obsidian Tasks returned an invalid completion response',
		);
	}
};
