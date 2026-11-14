import { Request, Response } from 'express';
import {
	MASTER_TASKLIST_PATH,
	ROUTE_TO_OBSIDIAN,
} from '../constants/constants';
import { DATE_REGEX } from '../constants/regex';
import {
	MarkdownTask,
	markTaskDone,
	parseMarkdownTasks,
	parseCalendarTask,
	toChecklistContent,
} from '../model/task-markdown';
import { getDailyNotePath, getTaskDate, getTaskDay } from '../utils/task-day';
export { getDailyNotePath } from '../utils/task-day';
import { HttpError } from '../utils/http-error';
import {
	insertNoteContent,
	runObsidianCommand,
} from '../services/obsidian-cli';
import path from 'path';
import { completeTaskLinesWithPlugin } from '../services/tasks-api';
import { canonicalizeTaskTag } from '../services/task-tags';
import {
	requireBatch,
	requireDate,
	requireString,
} from '../utils/request-validation';
import { getCurrentQuote } from '../model/quote.model';
import {
	differenceInDays,
	isMonday,
	isWeekend,
	previousMonday,
	sub,
	format,
	addDays,
} from 'date-fns';
import { TASK_MAPPINGS, taskMappingKey } from '../constants/NFC-mappings';
import {
	FILE_PATHS,
	filePathMappingKey,
} from '../constants/File-path-mappings';

const fs = require('fs').promises;

interface Task {
	title: string;
	tags: string[];
	date: string;
	recurs?: string;
	isExpired: boolean;
	dueToday: boolean;
	isComplete: boolean;
	doneDate: string;
	weight?: number;
	id: string;
}

interface ObsidianDataResponse {
	tasksToday: {
		tasks: Task[];
		progress: number;
		completedCount: number;
	};
	tasksDailies: {
		tasks: Task[];
		progress: number;
		fileExists: boolean;
	};
	tasksHabits: {
		tasks: Task[];
		progress: number;
		fileExists: boolean;
	};
	deepWork: {
		completed: number;
		debt: number;
		total: number;
	};
	calendarTasks: {
		message: string;
		start: string;
		end: string;
		tags: string[];
	}[];
	quote: string;
	tagCounts: {
		health: number;
	};
}

const detectExpired = (date: string, today: string, tags: string[]) => {
	if (!date || date > today) return false;
	if (date < today) return true;
	const MORNING_EXPIRATION = 10;
	const WORK_EXPIRATION = 16;
	if (tags.includes('morning')) {
		const hours = new Date().getHours();
		if (hours > MORNING_EXPIRATION) return true;
	}
	if (tags.includes('work')) {
		const hours = new Date().getHours();
		if (hours > WORK_EXPIRATION) return true;
	}
	return false;
};

const toTask = (task: MarkdownTask): Task => {
	const isExpired = detectExpired(task.date, getTaskDate(), task.tags);
	const tags = [...task.tags];
	if (isExpired) tags.push('expired');
	if (task.recurs) tags.push('recurs');
	return {
		...task,
		tags,
		isExpired,
		dueToday: task.date === getTaskDate(),
		id: `${task.title}#${task.date}`,
	};
};

const getRawTasks = async (notePath: string) => {
	const data = await fs.readFile(notePath, 'utf8');
	return data.split('\n') as string[];
};

const getTasksFromNote = async (notePath: string, allowMissing = false) => {
	try {
		const tasks = await getRawTasks(notePath);
		return parseMarkdownTasks(tasks).map(({ task }) => toTask(task));
	} catch (e) {
		// A daily note may not exist yet; mutation callers must always fail closed.
		if (allowMissing && (e as NodeJS.ErrnoException).code === 'ENOENT')
			return [];
		throw e;
	}
};

const percentage = (completed: number, total: number) =>
	total ? (100 * completed) / total : 0;

const filterTodayTasks = (tasks: Task[]) => {
	const today = getTaskDate();
	const pending = tasks
		.filter((task) => task.date && task.date <= today && !task.isComplete)
		.map((task) => {
			let weight = 0;
			if (task.tags.includes('important')) weight += 1000;
			if (task.tags.includes('expired')) weight += 100;
			if (task.tags.includes('blocker')) weight += 10;
			if (task.tags.includes('work')) weight += 1;
			return { ...task, weight };
		})
		.sort((a, b) => b.weight - a.weight);
	const dueToday = tasks.filter((task) => task.date === today);
	const completedToday = tasks.filter(
		(task) => task.isComplete && task.doneDate === today,
	);
	const completedCount = completedToday.reduce((count, task) => {
		if (task.tags.includes('work') || task.tags.includes('xs'))
			return count;
		return count + (task.tags.includes('sm') ? 0.5 : 1);
	}, 0);
	return {
		tasks: pending,
		completedCount: Math.floor(completedCount),
		progress: percentage(
			dueToday.filter((task) => task.isComplete).length,
			dueToday.length,
		),
	};
};

const sortDailies = (tasks: Task[]) => {
	const NIGHT_CUTOFF = 22;
	const hour = new Date().getHours();
	const noNight = tasks.filter((task) => !task.tags?.includes('night'));
	const nightFirst = [
		...tasks.filter((task) => task.tags?.includes('night')),
		...noNight,
	];
	const showNight = hour >= NIGHT_CUTOFF;
	return showNight ? nightFirst : noNight;
};

const filterDailyTasks = (tasks: Task[], isHabit = false) => {
	const filtered = tasks.filter(
		(task) =>
			task.tags.includes('todo') &&
			task.tags.includes('daily') &&
			(isHabit ? !task.tags.includes('req') : task.tags.includes('req')),
	);
	const completeTasks = filtered.filter((task) => task.isComplete);
	return {
		tasks: sortDailies(filtered.filter((task) => !task.isComplete)),
		completeTasks,
		progress: percentage(completeTasks.length, filtered.length),
		fileExists: !!tasks.length,
	};
};

const getDeepWorkData = async (tasks: Task[]) => {
	const today = getTaskDay();
	let debt = 0;
	if (isWeekend(today))
		return {
			completed: 6,
			total: 6,
			debt,
		};
	const deepWorkTasks = tasks.filter((task) =>
		task.tags?.includes('deepwork'),
	);
	console.log({ deepWorkTasks });
	const completed = deepWorkTasks.filter((task) => task.isComplete).length;
	console.log({ completed });
	if (!isMonday(today)) {
		const lastMonday = previousMonday(today);
		const diffInDays = differenceInDays(today, lastMonday);
		for (let i = 1; i <= diffInDays; i++) {
			const notePath = `${ROUTE_TO_OBSIDIAN}Daily \Notes/${format(sub(today, { days: i }), 'yyyy/MMM/yyyy-MM-dd')}.md`;
			const dayTasks = await getTasksFromNote(notePath, true);
			const pendingDeepWorkTasks = dayTasks.filter(
				(task) => task.tags?.includes('work') && !task.isComplete,
			);
			debt += pendingDeepWorkTasks.length;
		}
	}
	return {
		completed,
		debt,
		total: deepWorkTasks.length,
	};
};

const getCalendarTasks = async () => {
	let lines: string[];
	try {
		lines = await getRawTasks(getDailyNotePath());
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
		throw error;
	}
	const heading = lines.findIndex((line) =>
		/^#{1,6}\s+Day planner\s*$/i.test(line),
	);
	if (heading < 0) return [];
	const level = lines[heading].match(/^#+/)![0].length;
	const end = lines.findIndex(
		(line, index) =>
			index > heading && new RegExp(`^#{1,${level}}\\s+`).test(line),
	);
	return parseMarkdownTasks(
		lines.slice(heading + 1, end < 0 ? undefined : end),
	)
		.filter(({ task }) => !task.isComplete)
		.map(({ line }) => parseCalendarTask(line))
		.filter((task): task is NonNullable<typeof task> => task !== null);
};

const getTagCounts = (tasks: Task[]) => {
	const health = tasks.filter((task) =>
		task.tags?.find((tag) => tag === 'health'),
	).length;
	return {
		health,
	};
};

export const parseObsidianTasks = async () => {
	const calendarTasks = await getCalendarTasks();
	console.log(calendarTasks);
	const dailyNotePath = getDailyNotePath();
	const dailyNoteTasks = await getTasksFromNote(dailyNotePath, true);
	const tasksDailies = filterDailyTasks(dailyNoteTasks);
	const tasksHabits = filterDailyTasks(dailyNoteTasks, true);

	const allTasksToday = await getTasksFromNote(MASTER_TASKLIST_PATH);
	const tasksToday = filterTodayTasks(allTasksToday);

	const deepWork = await getDeepWorkData(dailyNoteTasks);
	const quote = await getCurrentQuote();

	const completedTasks = [
		...tasksDailies.completeTasks,
		...tasksHabits.completeTasks,
	];
	const tagCounts = getTagCounts(completedTasks);
	return {
		tasksToday,
		tasksDailies,
		tasksHabits,
		deepWork,
		calendarTasks,
		quote,
		tagCounts,
	};
};

export const getObsidianData = async (
	_req: Request,
	res: Response<ObsidianDataResponse>,
) => {
	const data = await parseObsidianTasks();

	res.send(data);
};

const buildTodoTask = (text: string, date: string) => {
	return `- [ ] #todo ${text} 📅 ${date}`;
};

export const appendToTaskList = async (task: string) => {
	await insertNoteContent('prepend', 'Master Task List.md', task);
	return task;
};

export const addNewNFCTask = async (queryTask: taskMappingKey) => {
	const taskText = TASK_MAPPINGS[queryTask];
	if (!Object.prototype.hasOwnProperty.call(TASK_MAPPINGS, queryTask))
		throw new HttpError(400, `Task ${queryTask} is not supported`);
	const task = buildTodoTask(taskText, getTaskDate());
	await appendToTaskList(task);
	return task;
};

const resolveRescheduleDate = (daysFromToday?: number, targetDate?: string) => {
	if (daysFromToday !== undefined && targetDate !== undefined)
		throw new HttpError(
			400,
			'Provide either daysFromToday or targetDate, not both',
		);
	if (targetDate !== undefined) return requireDate(targetDate, 'targetDate');
	const days = daysFromToday === undefined ? 0 : daysFromToday;
	if (!Number.isInteger(days))
		throw new HttpError(400, 'daysFromToday must be an integer');
	return format(addDays(getTaskDay(), days), 'yyyy-MM-dd');
};

export const moveTasksForward = async (
	tasksToMove: { text: string; date: string }[],
	daysFromToday?: number,
	notePath: string = MASTER_TASKLIST_PATH,
	targetDate?: string,
) => {
	requireBatch(tasksToMove);
	const newDate = resolveRescheduleDate(daysFromToday, targetDate);
	tasksToMove.forEach((task) => {
		requireString(task.text, 'Task text');
		if (task.date !== '') requireDate(task.date);
	});
	const tasks = await getRawTasks(notePath);
	const newTasks = [...tasks];
	const updatedTasks: {
		title: string;
		date: string;
		previousDate: string;
	}[] = [];
	const matched = new Set<number>();
	for (const { index, task } of parseMarkdownTasks(
		tasks.map((line) => line.replace(/\r$/u, '')),
	)) {
		const line = tasks[index];
		const selected = tasksToMove
			.map((selection, selectionIndex) => ({ selection, selectionIndex }))
			.filter(
				({ selection }) =>
					selection.text === task.title &&
					selection.date === task.date,
			);
		if (!selected.length || task.isComplete) continue;
		selected.forEach(({ selectionIndex }) => matched.add(selectionIndex));
		const withoutBacklog = line.replace(/[ \t]+#bl(?=[ \t\r]|$)/giu, '');
		// A newly inserted due date must precede a trailing Obsidian block ID.
		const updated = task.date
			? withoutBacklog.replace(DATE_REGEX, (match) =>
					match.replace(task.date, newDate),
				)
			: withoutBacklog.replace(
					/([ \t]+\^[A-Za-z0-9-]+)?([ \t]*\r?)$/u,
					` 📅 ${newDate}$1$2`,
				);
		if (updated === line) continue;
		newTasks[index] = updated;
		updatedTasks.push({
			title: task.title,
			date: newDate,
			previousDate: task.date,
		});
	}
	const newList = newTasks.join('\n');
	if (updatedTasks.length) await fs.writeFile(notePath, newList);
	return {
		updatedTasks,
		changedCount: updatedTasks.length,
		skippedTasks: tasksToMove.filter((_task, index) => !matched.has(index)),
	};
};

export const moveExpiredTasks = async (
	daysFromToday?: number,
	targetDate?: string,
) => {
	// Validate even if there are no expired tasks, and resolve the target once.
	const date = resolveRescheduleDate(daysFromToday, targetDate);
	const tasks = await getTasksFromNote(MASTER_TASKLIST_PATH);
	const expiredTasks = tasks
		.filter((t) => t.isExpired && !t.isComplete)
		.map((t) => ({ text: t.title, date: t.date }));
	console.log({ expiredTasks });
	if (!expiredTasks.length)
		return { updatedTasks: [], changedCount: 0, skippedTasks: [] };
	return moveTasksForward(
		expiredTasks,
		undefined,
		MASTER_TASKLIST_PATH,
		date,
	);
};

export interface CompletionInput {
	title: string;
	type: string;
	date?: string;
}

const completionPath = (type: string) => {
	switch (type) {
		case 'tasksToday':
			return MASTER_TASKLIST_PATH;
		case 'tasksDailies':
		case 'daily': // Existing frontend name for required daily tasks.
		case 'tasksHabits':
		case 'optional': // Existing frontend name for optional habits.
		case 'calendar':
			return getDailyNotePath();
		case 'grocery':
		case 'shopping':
			return path.join(ROUTE_TO_OBSIDIAN, FILE_PATHS.grocery);
		default:
			throw new HttpError(400, `Unsupported task type: ${type}`);
	}
};

interface UpdatedTask {
	title: string;
	date: string;
	type: string;
	file: string;
}

export const completeTasks = async (requests: CompletionInput[]) => {
	requireBatch(requests);
	const groups = new Map<string, CompletionInput[]>();
	for (const request of requests) {
		requireString(request.title, 'Task title');
		const file = completionPath(request.type);
		if (request.date !== undefined && request.date !== '')
			requireDate(request.date);
		if (
			request.date === '' &&
			!['tasksToday', 'calendar', 'grocery', 'shopping'].includes(
				request.type,
			)
		)
			throw new HttpError(
				400,
				'A due date is required to complete this task',
			);
		groups.set(file, [...(groups.get(file) ?? []), request]);
	}
	type Match = {
		task: MarkdownTask;
		request: CompletionInput;
		line: string;
		replacement?: string;
	};
	const plans: {
		file: string;
		lines: string[];
		matches: Map<number, Match>;
	}[] = [];
	const pluginTasks: { path: string; match: Match }[] = [];
	const updatedTasks: UpdatedTask[] = [];
	const taskDay = getTaskDay();
	const taskDate = format(taskDay, 'yyyy-MM-dd');
	for (const [file, selections] of groups) {
		const lines = await getRawTasks(file);
		const matches = new Map<number, Match>();
		const found = new Set<CompletionInput>();
		for (const { index, line, task } of parseMarkdownTasks(lines)) {
			if (task.isComplete) continue;
			for (const request of selections) {
				const calendar = request.type === 'calendar';
				const grocery = ['grocery', 'shopping'].includes(request.type);
				const title = calendar
					? parseCalendarTask(line)?.message
					: task.title;
				const expectedDate = request.date ?? taskDate;
				const matchesDate =
					calendar ||
					(grocery && !request.date) ||
					task.date === expectedDate;
				if (title !== request.title || !matchesDate) continue;
				found.add(request);
				if (!matches.has(index))
					matches.set(index, { task, request, line });
			}
		}
		const missing = selections.filter((request) => !found.has(request));
		if (missing.length)
			throw new HttpError(
				404,
				'[complete-task] Could not find a task to complete',
				{ missingTasks: missing },
			);
		for (const match of matches.values()) {
			if (
				match.task.tags.includes('todo') &&
				!['calendar', 'grocery', 'shopping'].includes(
					match.request.type,
				)
			)
				pluginTasks.push({
					path: path.relative(ROUTE_TO_OBSIDIAN, file),
					match,
				});
		}
		plans.push({ file, lines, matches });
	}
	// One CLI invocation transforms every Tasks-managed line in the batch, across files.
	const replacements = await completeTaskLinesWithPlugin(
		pluginTasks.map(({ path, match }) => ({ path, line: match.line })),
		taskDay.getTime(),
	);
	pluginTasks.forEach(({ match }, index) => {
		match.replacement = replacements[index];
	});
	const completedPlans = plans.map(({ file, lines, matches }) => ({
		file,
		content: lines
			.flatMap((line, index) => {
				const match = matches.get(index);
				if (!match) return [line];
				const { task, request } = match;
				updatedTasks.push({
					title: request.title,
					date: task.date,
					type: request.type,
					file,
				});
				if (match.replacement !== undefined)
					return match.replacement
						? match.replacement.split(/\r?\n/)
						: [];
				const completed = markTaskDone(line);
				return [
					request.type === 'calendar'
						? completed
						: `${completed} ✅ ${taskDate}`,
				];
			})
			.join('\n'),
	}));
	// Resolve every selection before committing any file. Writes across files are sequential.
	const completedFiles: string[] = [];
	for (const plan of completedPlans) {
		try {
			await fs.writeFile(plan.file, plan.content);
			completedFiles.push(plan.file);
		} catch (error) {
			throw new HttpError(
				500,
				`Failed to save task completion: ${(error as Error).message}`,
				{ completedFiles, failedFile: plan.file },
			);
		}
	}
	return { updatedTasks, changedCount: updatedTasks.length };
};

export const completeTask = (title: string, type: string, date?: string) =>
	completeTasks([{ title, type, date }]);

export const createDailyNote = async () => {
	const file = getDailyNotePath();
	const vaultPath = path.relative(ROUTE_TO_OBSIDIAN, file);
	try {
		await fs.readFile(file, 'utf8');
		await runObsidianCommand('open', [`path=${vaultPath}`]);
		return { path: vaultPath, created: false };
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
	}
	const settings = JSON.parse(
		await fs.readFile(
			path.join(ROUTE_TO_OBSIDIAN, '.obsidian/daily-notes.json'),
			'utf8',
		),
	);
	const args = [`path=${vaultPath}`, 'open'];
	if (settings.template) {
		const name = path.basename(settings.template).replace(/\.md$/i, '');
		args.push(`template=${name}`);
	}
	await runObsidianCommand('create', args);
	return { path: vaultPath, created: true };
};

export interface NoteInput {
	textLine: string | string[];
	file: filePathMappingKey;
	position?: 'prepend' | 'append';
}

export const prependToNotes = async (requests: NoteInput[]) => {
	requireBatch(requests);
	const groups = new Map<
		string,
		{
			file: filePathMappingKey;
			position: 'prepend' | 'append';
			lines: string[];
		}
	>();
	const updatedTasks: {
		textLine: string;
		file: filePathMappingKey;
		position: string;
	}[] = [];
	for (const request of requests) {
		const { file, textLine, position = 'prepend' } = request;
		if (!Object.prototype.hasOwnProperty.call(FILE_PATHS, file))
			throw new HttpError(400, `Unsupported note destination: ${file}`);
		if (position !== 'prepend' && position !== 'append')
			throw new HttpError(400, 'Invalid insertion position');
		let lines = Array.isArray(textLine) ? textLine : [textLine];
		if (!lines.length)
			throw new HttpError(400, 'Provide at least one note line');
		lines.forEach((line) => requireString(line, 'Note content'));
		if (file === 'ideas' || file === 'grocery')
			lines = lines.map(toChecklistContent);
		const key = `${file}:${position}`;
		const group = groups.get(key) ?? { file, position, lines: [] };
		group.lines.push(...lines);
		groups.set(key, group);
		updatedTasks.push(
			...lines.map((textLine) => ({ file, textLine, position })),
		);
	}
	const completedGroups: string[] = [];
	for (const [key, group] of groups) {
		try {
			await insertNoteContent(
				group.position,
				FILE_PATHS[group.file],
				group.lines.join('\n'),
			);
			completedGroups.push(key);
		} catch (error) {
			if (error instanceof HttpError)
				error.details = { completedGroups, failedGroup: key };
			throw error;
		}
	}
	return { updatedTasks, changedCount: updatedTasks.length };
};

export const prependToNote = (
	textLine: string | string[],
	file: filePathMappingKey,
) => prependToNotes([{ textLine, file }]);

export interface CreationInput {
	task: string;
	date?: string;
	tags?: string[];
	recurrence?: string;
}

export const createScheduledTasks = async (requests: CreationInput[]) => {
	requireBatch(requests);
	const updatedTasks = requests.map((request) => {
		const task = requireString(request.task, 'Task text');
		if (/[\r\n]/.test(task))
			throw new HttpError(400, 'Each task must be a single line');
		const recurrence =
			request.recurrence === undefined
				? undefined
				: requireString(request.recurrence, 'Recurrence').trim();
		if (
			recurrence &&
			(!/^every\s+\S/i.test(recurrence) ||
				/[\r\n]|🔁|📅|✅|⏳|🛫/.test(recurrence))
		)
			throw new HttpError(
				400,
				'Recurrence must be a single rule starting with "every", without Markdown metadata',
			);
		if (recurrence && task.includes('🔁'))
			throw new HttpError(
				400,
				'Provide recurrence in either task text or recurrence, not both',
			);
		const date =
			request.date === undefined ? '' : requireDate(request.date);
		if (request.tags !== undefined && !Array.isArray(request.tags))
			throw new HttpError(400, 'Tags must be an array');
		const tags = [
			...new Set(
				(request.tags ?? []).map((tag) => {
					const normalized = canonicalizeTaskTag(
						requireString(tag, 'Tag')
							.replace(/^#/, '')
							.toLowerCase(),
					);
					if (
						!/^[\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*$/u.test(
							normalized,
						) ||
						!/[\p{L}_-]/u.test(normalized)
					)
						throw new HttpError(400, `Invalid tag: ${tag}`);
					return normalized;
				}),
			),
		].filter((tag) => tag !== 'todo');
		const tagsString = tags.length ? ` #${tags.join(' #')}` : '';
		return {
			title: task,
			date,
			tags: ['todo', ...tags],
			...(recurrence ? { recurrence } : {}),
			line: `- [ ] #todo ${task}${tagsString}${recurrence ? ` 🔁 ${recurrence}` : ''}${date ? ` 📅 ${date}` : ''}`,
		};
	});
	await appendToTaskList(updatedTasks.map((task) => task.line).join('\n'));
	return { updatedTasks, changedCount: updatedTasks.length };
};

export const createScheduledTask = (
	task: string,
	date?: string,
	tags?: string[],
	recurrence?: string,
) => createScheduledTasks([{ task, date, tags, recurrence }]);
