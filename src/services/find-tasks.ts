import { promises as fs } from 'fs';
import path from 'path';
import {
	MASTER_TASKLIST_PATH,
	ROUTE_TO_OBSIDIAN,
} from '../constants/constants';
import { FILE_PATHS } from '../constants/File-path-mappings';
import { parseCalendarTask, parseMarkdownTasks } from '../model/task-markdown';
import { getDailyNotePath, getTaskDate } from '../utils/task-day';
import { HttpError } from '../utils/http-error';
import { requireDate, requireString } from '../utils/request-validation';

export type TaskDestination = 'master' | 'daily' | 'shopping';
export interface FindTasksInput {
	query?: string;
	destinations?: TaskDestination[];
	tags?: string[];
	dueFrom?: string;
	dueTo?: string;
	completed?: boolean | null;
}

const DESTINATIONS: TaskDestination[] = ['master', 'daily', 'shopping'];

export const findTasks = async (input: FindTasksInput = {}) => {
	if (!input || typeof input !== 'object' || Array.isArray(input))
		throw new HttpError(400, 'Search filters must be an object');
	const query =
		input.query === undefined
			? ''
			: requireString(input.query, 'query', true)
					.trim()
					.replace(/\s+/g, ' ')
					.toLowerCase();
	const destinations =
		input.destinations === undefined ? DESTINATIONS : input.destinations;
	if (
		!Array.isArray(destinations) ||
		!destinations.length ||
		destinations.some((destination) => !DESTINATIONS.includes(destination))
	)
		throw new HttpError(
			400,
			'destinations must contain master, daily or shopping',
		);
	if (input.tags !== undefined && !Array.isArray(input.tags))
		throw new HttpError(400, 'tags must be an array');
	const tags = (input.tags ?? []).map((tag) =>
		requireString(tag, 'Tag').trim().replace(/^#/, '').toLowerCase(),
	);
	if (tags.some((tag) => !tag || /\s/.test(tag)))
		throw new HttpError(
			400,
			'Tags must not be empty or contain whitespace',
		);
	const dueFrom =
		input.dueFrom === undefined
			? undefined
			: requireDate(input.dueFrom, 'dueFrom');
	const dueTo =
		input.dueTo === undefined
			? undefined
			: requireDate(input.dueTo, 'dueTo');
	if (dueFrom && dueTo && dueFrom > dueTo)
		throw new HttpError(400, 'dueFrom must not be after dueTo');
	const completed = input.completed === undefined ? false : input.completed;
	if (completed !== null && typeof completed !== 'boolean')
		throw new HttpError(400, 'completed must be true, false or null');

	const now = new Date();
	const files: Record<TaskDestination, string> = {
		master: MASTER_TASKLIST_PATH,
		daily: getDailyNotePath(now),
		shopping: path.join(ROUTE_TO_OBSIDIAN, FILE_PATHS.grocery),
	};
	const tasks = [];
	for (const destination of new Set(destinations)) {
		const file = files[destination];
		let text: string;
		try {
			text = await fs.readFile(file, 'utf8');
		} catch (error) {
			// Daily notes are optional until created; other read failures must surface.
			if (
				destination === 'daily' &&
				(error as NodeJS.ErrnoException).code === 'ENOENT'
			)
				continue;
			throw error;
		}
		for (const { line, task } of parseMarkdownTasks(text.split('\n'))) {
			const calendar =
				destination === 'daily' ? parseCalendarTask(line) : null;
			const title = calendar?.message ?? task.title;
			if (!title || !title.toLowerCase().includes(query)) continue;
			if (completed !== null && task.isComplete !== completed) continue;
			if ((dueFrom || dueTo) && !task.date) continue;
			if (
				(dueFrom && task.date < dueFrom) ||
				(dueTo && task.date > dueTo)
			)
				continue;
			if (
				!tags.every((tag) =>
					task.tags.some(
						(actual) =>
							actual === tag || actual.startsWith(`${tag}/`),
					),
				)
			)
				continue;
			const type =
				destination === 'master'
					? 'tasksToday'
					: destination === 'shopping'
						? 'grocery'
						: calendar
							? 'calendar'
							: task.tags.includes('daily') &&
								  !task.tags.includes('req')
								? 'tasksHabits'
								: 'tasksDailies';
			tasks.push({
				title,
				date: task.date,
				type,
				destination,
				file: path.relative(ROUTE_TO_OBSIDIAN, file),
				tags: task.tags,
				completed: task.isComplete,
				...(task.recurs ? { recurrence: task.recurs } : {}),
				...(calendar
					? { start: calendar.start, end: calendar.end }
					: {}),
			});
		}
	}
	return {
		tasks,
		count: tasks.length,
		taskDate: getTaskDate(now),
		timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
	};
};
