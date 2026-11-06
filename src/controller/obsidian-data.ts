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
	parseTaskLine,
} from '../model/task-markdown';
import { getTaskDate, getTaskDay } from '../utils/task-day';
import { HttpError } from '../utils/http-error';
import {
	insertNoteContent,
	runObsidianCommand,
} from '../services/obsidian-cli';
import path from 'path';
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
	addWeeks,
	parseISO,
	addMonths,
	addYears,
	nextMonday,
	nextTuesday,
	nextWednesday,
	nextThursday,
	nextFriday,
	nextSaturday,
	nextSunday,
	setDate,
	lastDayOfMonth,
	setMonth,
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

export const getDailyNotePath = () =>
	path.join(
		ROUTE_TO_OBSIDIAN,
		'Daily Notes',
		format(getTaskDay(), 'yyyy/MMM/yyyy-MM-dd') + '.md',
	);

const detectExpired = (date: string, today: string, tags: string[]) => {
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
	return date && today > date ? true : false;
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

const parseCalendarTask = (line: string) => {
	const task = parseTaskLine(line);
	const time = task?.title.match(
		/^(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})\s+(.+)$/,
	);
	if (!task || !time) return null;
	const [, start, end, message] = time;
	return {
		start,
		end,
		message,
		tags: task.tags.map((tag) => `#${tag}`),
		id: `${start}#${end}#${message}`,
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

export const moveTasksForward = async (
	tasksToMove: { text: string; date: string }[],
	daysFromToday: number = 0,
	notePath: string = MASTER_TASKLIST_PATH,
) => {
	requireBatch(tasksToMove);
	if (!Number.isInteger(daysFromToday))
		throw new HttpError(400, 'daysFromToday must be an integer');
	tasksToMove.forEach((task) => {
		requireString(task.text, 'Task text');
		if (task.date !== '') requireDate(task.date);
	});
	const tasks = await getRawTasks(notePath);
	const newTasks = [...tasks];
	const newDate = format(addDays(getTaskDay(), daysFromToday), 'yyyy-MM-dd');
	const updatedTasks: {
		title: string;
		date: string;
		previousDate: string;
	}[] = [];
	const matched = new Set<number>();
	for (const { index, line, task } of parseMarkdownTasks(tasks)) {
		const selected = tasksToMove
			.map((selection, selectionIndex) => ({ selection, selectionIndex }))
			.filter(
				({ selection }) =>
					selection.text === task.title &&
					selection.date === task.date,
			);
		if (!selected.length || !task.date || task.isComplete) continue;
		selected.forEach(({ selectionIndex }) => matched.add(selectionIndex));
		if (task.date === newDate) continue;
		newTasks[index] = line.replace(DATE_REGEX, (match) =>
			match.replace(task.date, newDate),
		);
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

export const moveExpiredTasks = async (daysFromToday: number = 0) => {
	const tasks = await getTasksFromNote(MASTER_TASKLIST_PATH);
	const expiredTasks = tasks
		.filter((t) => t.isExpired && !t.isComplete)
		.map((t) => ({ text: t.title, date: t.date }));
	console.log({ expiredTasks });
	if (!expiredTasks.length)
		return { updatedTasks: [], changedCount: 0, skippedTasks: [] };
	return moveTasksForward(expiredTasks, daysFromToday);
};

/**
 * Currently implemented scenarios:
 * Weekly: singular, plural, when done
 * Monthly: singular, plural, when done
 * Daily: singular, plural, when done
 * Yearly: singular, plural, when done
 * Weekdays: Every weekday, when done
 * PENDING:
 * Monthly: every MONTH on the xth, when done
 * **/

const buildNewRecurringTask = (task: string, rule: string, date: string) => {
	// console.log({rule})
	const isWhenDone = rule.includes('when done');
	// console.log({isWhenDone})
	const today = getTaskDay();
	const period = rule.replace('every', '').replace('when done', '').trim();
	console.log({ period });
	const oldDate = parseISO(date);
	console.log({ oldDate });
	console.log({ today });
	let newDate;
	const baseDate = isWhenDone ? today : oldDate;
	console.log({ baseDate });
	const WEEKDAYS = [
		{ name: 'Monday', method: nextMonday },
		{ name: 'Tuesday', method: nextTuesday },
		{ name: 'Wednesday', method: nextWednesday },
		{ name: 'Thursday', method: nextThursday },
		{ name: 'Friday', method: nextFriday },
		{ name: 'Saturday', method: nextSaturday },
		{ name: 'Sunday', method: nextSunday },
	];
	const MONTHS = [
		{ name: 'January', numString: '01', num: 0 },
		{ name: 'February', numString: '02', num: 1 },
		{ name: 'March', numString: '03', num: 2 },
		{ name: 'April', numString: '04', num: 3 },
		{ name: 'May', numString: '05', num: 4 },
		{ name: 'June', numString: '06', num: 5 },
		{ name: 'July', numString: '07', num: 6 },
		{ name: 'August', numString: '08', num: 7 },
		{ name: 'September', numString: '09', num: 8 },
		{ name: 'October', numString: '10', num: 9 },
		{ name: 'November', numString: '11', num: 10 },
		{ name: 'December', numString: '12', num: 11 },
	];
	const includesNamedMonth = MONTHS.find((month) =>
		period.includes(month.name),
	);
	if (period.includes('weekday')) {
		const tomorrow = addDays(baseDate, 1);
		newDate = isWeekend(tomorrow) ? nextMonday(baseDate) : tomorrow;
	} else if (period.includes('week')) {
		const weeksString = period
			.replace('weeks', '')
			.replace('week', '')
			.trim();
		const includesNamedDay = WEEKDAYS.find((weekday) =>
			weeksString.includes(weekday.name),
		);
		if (includesNamedDay) {
			console.log({ includesNamedDay });
			newDate = includesNamedDay.method(baseDate);
		} else {
			console.log({ weeksString });
			const numberOfWeeks = weeksString ? Number(weeksString) : 1;
			console.log({ numberOfWeeks });
			newDate = addWeeks(baseDate, numberOfWeeks);
		}
	} else if (period.includes('month')) {
		const monthsString = period
			.replace('months', '')
			.replace('month', '')
			.trim();
		const includesDay = monthsString.includes('on the');
		if (includesDay) {
			// const dayMonth = parseInt(monthsString.replace('on the', ''))
			// console.log({dayMonth})
			let [monthAmount, dayMonthString] = monthsString.split('on the');
			console.log({ monthAmount });
			console.log({ dayMonthString });
			const baseMonth = monthAmount
				? addMonths(baseDate, Number(monthAmount))
				: addMonths(baseDate, 1);
			const isLastDay = dayMonthString.includes('last');
			newDate = isLastDay
				? lastDayOfMonth(baseMonth)
				: setDate(baseMonth, parseInt(dayMonthString));
		} else {
			console.log({ monthsString });
			const numberOfMonths = monthsString ? Number(monthsString) : 1;
			console.log({ numberOfMonths });
			newDate = addMonths(baseDate, numberOfMonths);
		}
	} else if (period.includes('day')) {
		const daysString = period.replace('days', '').replace('day', '').trim();
		console.log({ daysString });
		const numberOfDays = daysString ? Number(daysString) : 1;
		console.log({ numberOfDays });
		newDate = addDays(baseDate, numberOfDays);
	} else if (period.includes('year')) {
		const yearsString = period
			.replace('years', '')
			.replace('year', '')
			.trim();
		console.log({ yearsString });
		const numberOfYears = yearsString ? Number(yearsString) : 1;
		console.log({ numberOfYears });
		newDate = addYears(baseDate, numberOfYears);
	} else if (includesNamedMonth) {
		const dayMonthString = period
			.replace('on the', '')
			.replace(includesNamedMonth.name, '')
			.trim();
		console.log({ dayMonthString });
		const dayMonth = parseInt(dayMonthString);
		console.log({ dayMonth });
		const isLastDay = dayMonthString.includes('last');
		// const baseYearMonth = addYears(baseDate, 1).setMonth(
		// 	includesNamedMonth.num,
		// );
		const baseYearMonth = setMonth(
			addYears(baseDate, 1),
			includesNamedMonth.num,
		);
		console.log({ baseYearMonth });
		newDate = isLastDay
			? lastDayOfMonth(baseYearMonth)
			: setDate(baseYearMonth, dayMonth);
	}
	if (!newDate || Number.isNaN(newDate.getTime()))
		throw new HttpError(422, `Unsupported recurrence rule: ${rule}`);
	const dateString = format(newDate, 'yyyy-MM-dd');
	const newTask = task.replace(DATE_REGEX, (match) =>
		match.replace(date, dateString),
	);
	console.log({ newTask });
	return newTask;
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
		case 'tasksHabits':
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
			!['calendar', 'grocery', 'shopping'].includes(request.type)
		)
			throw new HttpError(
				400,
				'A due date is required to complete this task',
			);
		groups.set(file, [...(groups.get(file) ?? []), request]);
	}
	const plans: { file: string; content: string }[] = [];
	const updatedTasks: UpdatedTask[] = [];
	for (const [file, selections] of groups) {
		const lines = await getRawTasks(file);
		const matches = new Map<
			number,
			{ task: MarkdownTask; request: CompletionInput }
		>();
		const found = new Set<CompletionInput>();
		for (const { index, line, task } of parseMarkdownTasks(lines)) {
			if (task.isComplete) continue;
			for (const request of selections) {
				const calendar = request.type === 'calendar';
				const grocery = ['grocery', 'shopping'].includes(request.type);
				const title = calendar
					? parseCalendarTask(line)?.message
					: task.title;
				const expectedDate = request.date ?? getTaskDate();
				const matchesDate =
					calendar ||
					(grocery && !request.date) ||
					task.date === expectedDate;
				if (title !== request.title || !matchesDate) continue;
				found.add(request);
				if (!matches.has(index)) matches.set(index, { task, request });
			}
		}
		const missing = selections.filter((request) => !found.has(request));
		if (missing.length)
			throw new HttpError(
				404,
				'[complete-task] Could not find a task to complete',
				{ missingTasks: missing },
			);
		const newLines = lines.flatMap((line, index) => {
			const match = matches.get(index);
			if (!match) return [line];
			const { task, request } = match;
			const completed = markTaskDone(line);
			const result =
				request.type === 'calendar'
					? completed
					: `${completed} ✅ ${getTaskDate()}`;
			updatedTasks.push({
				title: request.title,
				date: task.date,
				type: request.type,
				file,
			});
			return task.recurs && task.date
				? [buildNewRecurringTask(line, task.recurs, task.date), result]
				: [result];
		});
		plans.push({ file, content: newLines.join('\n') });
	}
	// Resolve every selection before committing any file. Writes across files are sequential.
	const completedFiles: string[] = [];
	for (const plan of plans) {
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
	if (settings.template) args.push(`template=${settings.template}`);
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
		const lines = Array.isArray(textLine) ? textLine : [textLine];
		if (!lines.length)
			throw new HttpError(400, 'Provide at least one note line');
		lines.forEach((line) => requireString(line, 'Note content'));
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
}

export const createScheduledTasks = async (requests: CreationInput[]) => {
	requireBatch(requests);
	const updatedTasks = requests.map((request) => {
		const task = requireString(request.task, 'Task text');
		if (/[\r\n]/.test(task))
			throw new HttpError(400, 'Each task must be a single line');
		const date =
			request.date === undefined ? '' : requireDate(request.date);
		if (request.tags !== undefined && !Array.isArray(request.tags))
			throw new HttpError(400, 'Tags must be an array');
		const tags = [
			...new Set(
				(request.tags ?? []).map((tag) => {
					const normalized = requireString(tag, 'Tag')
						.replace(/^#/, '')
						.toLowerCase();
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
			line: `- [ ] #todo ${task}${tagsString}${date ? ` 📅 ${date}` : ''}`,
		};
	});
	await appendToTaskList(updatedTasks.map((task) => task.line).join('\n'));
	return { updatedTasks, changedCount: updatedTasks.length };
};

export const createScheduledTask = (
	task: string,
	date?: string,
	tags?: string[],
) => createScheduledTasks([{ task, date, tags }]);
