import { promises as fs } from 'fs';
import { MASTER_TASKLIST_PATH } from '../constants/constants';
import { DATE_REGEX } from '../constants/regex';
import { parseMarkdownTasks, parseTaskLine } from '../model/task-markdown';
import { HttpError } from '../utils/http-error';
import {
	requireBatch,
	requireDate,
	requireString,
} from '../utils/request-validation';

export interface MasterTaskSelection {
	title: string;
	date: string;
	type?: 'tasksToday';
}

const mutateMasterTasks = async (
	selections: MasterTaskSelection[],
	operation: 'delete' | 'backlog',
) => {
	requireBatch(selections);
	for (const selection of selections) {
		requireString(selection.title, 'Task title');
		if (selection.date !== '') requireDate(selection.date);
		if (selection.type !== undefined && selection.type !== 'tasksToday')
			throw new HttpError(
				400,
				'This operation only supports master-list tasks',
			);
	}
	const lines = (await fs.readFile(MASTER_TASKLIST_PATH, 'utf8')).split(
		/(?<=\n)/u,
	);
	const replacements = new Map<number, string | null>();
	const found = new Set<MasterTaskSelection>();
	const updatedTasks: {
		title: string;
		date: string;
		previousDate?: string;
		tags?: string[];
	}[] = [];
	for (const { index, line, task } of parseMarkdownTasks(
		lines.map((line) => line.replace(/\r?\n$/u, '')),
	)) {
		if (operation === 'backlog' && task.isComplete) continue;
		const matches = selections.filter(
			(selection) =>
				selection.title === task.title && selection.date === task.date,
		);
		if (!matches.length) continue;
		matches.forEach((selection) => found.add(selection));
		if (operation === 'delete') {
			replacements.set(index, null);
			updatedTasks.push({ title: task.title, date: task.date });
			continue;
		}
		let replacement = line.replace(
			new RegExp(`[ \\t]*${DATE_REGEX.source}`),
			'',
		);
		// Put the tag before any recurrence rule or block ID, preserving their syntax.
		if (!task.tags.includes('bl'))
			replacement = replacement.replace(/\[ \]\s+/u, '$&#bl ');
		if (replacement === line) continue;
		replacements.set(
			index,
			replacement + (lines[index].match(/\r?\n$/u)?.[0] ?? ''),
		);
		updatedTasks.push({
			title: task.title,
			date: '',
			previousDate: task.date,
			tags: parseTaskLine(replacement)!.tags,
		});
	}
	const missingTasks = selections.filter(
		(selection) => !found.has(selection),
	);
	if (missingTasks.length)
		throw new HttpError(
			404,
			`Could not find a task to ${operation === 'delete' ? 'delete' : 'move to backlog'}`,
			{
				missingTasks,
			},
		);
	const content = lines
		.flatMap((line, index) => {
			if (!replacements.has(index)) return [line];
			const replacement = replacements.get(index);
			return replacement === null ? [] : [replacement!];
		})
		.join('');
	if (updatedTasks.length) await fs.writeFile(MASTER_TASKLIST_PATH, content);
	return { updatedTasks, changedCount: updatedTasks.length };
};

export const deleteTasks = (selections: MasterTaskSelection[]) =>
	mutateMasterTasks(selections, 'delete');

export const moveTasksToBacklog = (selections: MasterTaskSelection[]) =>
	mutateMasterTasks(selections, 'backlog');
