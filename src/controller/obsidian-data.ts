import { Request, Response } from 'express';
import {
	MASTER_TASKLIST_PATH,
	OBSIDIAN_CLI_PATH,
	ROUTE_TO_OBSIDIAN,
} from '../constants/constants';
import { DATE_REGEX, HASHTAG_REGEX, RECURS_REGEX } from '../constants/regex';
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
	parse,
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
	differenceInMinutes,
	addMinutes,
	isSameDay,
	setHours,
	setMinutes,
	subMinutes,
} from 'date-fns';
import { TASK_MAPPINGS, taskMappingKey } from '../constants/NFC-mappings';
import {
	FILE_PATHS,
	filePathMappingKey,
} from '../constants/File-path-mappings';
const util = require('util');
const exec = util.promisify(require('child_process').exec);
const execFile = util.promisify(require('child_process').execFile);

const fs = require('fs').promises;

interface Task {
	title: string;
	tags: string[] | null;
	date: string;
	recurs?: string;
	isExpired: boolean;
	dueToday: boolean;
	isComplete?: boolean;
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

const getDailyNotePath = () => {
	const today = new Date();
	const date = today.getHours() <= 2 ? sub(today, { days: 1 }) : today;
	const path = `Daily \Notes/${format(date, 'yyyy/MMM/yyyy-MM-dd')}.md`;
	return ROUTE_TO_OBSIDIAN + path;
};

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

const parseTask = (task: string) => {
	let recurs: string | undefined;
	let date = '';
	task = task
		.replace(RECURS_REGEX, (_, d) => {
			recurs = d;
			return '';
		})
		.replace(DATE_REGEX, (_, d) => {
			date = d;
			return '';
		});

	let tags = Array.from(task.match(HASHTAG_REGEX) ?? []).map((tag) =>
		tag.replace('#', ''),
	);
	let title = task.replace(HASHTAG_REGEX, '').replace('- [ ]', '').trim();
	if (title.includes('🌞')) {
		title = title.replace('🌞', '');
		tags = [...tags, 'morning'];
	}
	if (title.includes('🌙')) {
		title = title.replace('🌙', '');
		tags = [...tags, 'night'];
	}
	if (title.includes('❗')) {
		title = title.replace('❗', '');
		tags = [...tags, 'important'];
	}
	const today = format(new Date(), 'yyyy-MM-dd');
	const isExpired = detectExpired(date, today, tags);
	const dueToday = today === date;
	const isComplete = task.includes('[x]');
	const id = `${title}#${date}`;
	if (isExpired) tags.push('expired');
	if (recurs) tags.push('recurs');
	return {
		title,
		tags,
		date,
		recurs,
		isExpired,
		dueToday,
		isComplete,
		id,
	};
};

const getRawTasks = async (notePath: string) => {
	const data = await fs.readFile(notePath, 'utf8');
	return data.split('\n') as string[];
};

const getTasksFromNote = async (notePath: string, allowMissing = false) => {
	try {
		const tasks = await getRawTasks(notePath);
		return tasks.map((task) => parseTask(task));
	} catch (e) {
		// A daily note may not exist yet; mutation callers must always fail closed.
		if (allowMissing && (e as NodeJS.ErrnoException).code === 'ENOENT')
			return [];
		throw e;
	}
};

const filterTodayTasks = (tasks: Task[]) => {
	const today = new Date();
	// Only look for tomorrow's Daily Note after 2:00 AM
	const date = today.getHours() < 1 ? sub(today, { days: 1 }) : today;
	const formattedDate = format(date, 'yyyy-MM-dd');
	const dueTodayTasks = tasks.filter(
		(task) =>
			task.date &&
			task.date <= formattedDate &&
			!task.title?.includes('[x]'),
	);
	const parsedTasks = dueTodayTasks
		.map((task) => ({
			...task,
			title: task.title.replace('- [ ]', ''),
		}))
		.map((task) => {
			let weight = 0;
			if (task.tags?.includes('important')) weight += 1000;
			if (task.tags?.includes('expired')) weight += 100;
			if (task.tags?.includes('blocker')) weight += 10;
			if (task.tags?.includes('work')) weight += 1;
			return {
				...task,
				weight,
			};
		})
		.sort((a, b) => b.weight - a.weight);
	const todayTasks = tasks.filter(
		(task) => task.date && task.date === formattedDate,
	);
	const completedTasks = todayTasks.filter((task) =>
		task.title.includes(formattedDate),
	);

	const completedCount = completedTasks.reduce((prev, curr) => {
		let value = 1;
		if (curr.tags?.includes('work') || curr.tags?.includes('xs')) value = 0;
		if (curr.tags?.includes('sm')) value = 0.5;
		return prev + value;
	}, 0);
	return {
		tasks: parsedTasks,
		completedCount: Math.floor(completedCount),
		progress: 100 * (completedTasks.length / todayTasks.length),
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

const filterDailyTasks = (tasks: Task[], isHabit?: boolean) => {
	const filteredTasks = tasks.filter((task) => {
		const taskConditional = isHabit
			? !task.tags?.includes('req')
			: task.tags?.includes('req');
		return task.tags?.includes('todo') && taskConditional;
	});
	const completeTasks = filteredTasks.filter((task) => task.isComplete);
	const parsedTasks = filteredTasks
		.filter((task) => task.tags?.includes('daily'))
		.map((task) => {
			let title = task.title
				// .replace('> - [ ]', '').replace('> - [x]', '')
				.replace(/(?:> )?- \[[ x]\]/g, '');
			// .replace('- [ ]', '').replace('- [x]', '');
			return {
				...task,
			};
		});
	const sortedTasks = sortDailies(
		parsedTasks.filter((task) => !task.isComplete),
	);
	return {
		tasks: sortedTasks,
		completeTasks: parsedTasks.filter((task) => task.isComplete),
		progress: 100 * (completeTasks.length / filteredTasks.length),
		fileExists: !!tasks.length,
	};
};

const getDeepWorkData = async (tasks: Task[]) => {
	const today = new Date();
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
	const completed = deepWorkTasks.filter((task) =>
		task.title.includes('[x]'),
	).length;
	console.log({ completed });
	if (!isMonday(today)) {
		const lastMonday = previousMonday(today);
		const diffInDays = differenceInDays(today, lastMonday);
		for (let i = 1; i <= diffInDays; i++) {
			const notePath = `${ROUTE_TO_OBSIDIAN}Daily \Notes/${format(sub(today, { days: i }), 'yyyy/MMM/yyyy-MM-dd')}.md`;
			try {
				const dayTasks = await getTasksFromNote(notePath);
				const pendingDeepWorkTasks = dayTasks.filter(
					(task) =>
						task.tags?.includes('work') &&
						!task.title.includes('[x]'),
				);
				debt += pendingDeepWorkTasks.length;
			} catch (e) {
				console.log('error fetching file for deep work debt', e);
			}
		}
	}
	return {
		completed,
		debt,
		total: deepWorkTasks.length,
	};
};

const parseCalendarTask = (task: string) => {
	const message = task.slice(20).replace(HASHTAG_REGEX, '').trim();
	const tags = Array.from(task.match(HASHTAG_REGEX) ?? []);
	const start = task.slice(6, 11);
	const end = task.slice(14, 19);
	return {
		message,
		start,
		end,
		id: `${start}#${end}#${message}`,
		tags,
	};
};

const getCalendarTasks = async () => {
	const dailyNotePath = getDailyNotePath();
	let tasks: string[] = [];
	try {
		const data = await fs.readFile(dailyNotePath, 'utf8');
		const calendarTasks = data.split('Day planner')[1].split('##')[0];
		tasks = calendarTasks.split('\n');
		console.log(tasks);
	} catch (e) {
		console.log('Could not fetch calendar tasks', e);
	}
	const incompleteTasks = tasks.filter((task) => !task.includes('[x]'));
	return incompleteTasks
		.map(parseCalendarTask)
		.filter((task) => task.message);
};

const moveCalendarTasks = async () => {
	const dailyNotePath = getDailyNotePath();
	let tasks: string[] = [];
	const now = new Date();
	let firstTask: Date;
	let minutesDiff: number;
	try {
		const data = await fs.readFile(dailyNotePath, 'utf8');
		tasks = data.split('\n');
		console.log(tasks);
	} catch (e) {
		console.log('Could not fetch calendar tasks', e);
	}
	const newTasks = tasks.map((task) => {
		if (!task.includes('#cal') || task.includes('- [x]')) return task;
		let start = task.slice(6, 11);
		let end = task.slice(14, 19);
		const text = task.slice(20);
		const [startHours, startMinutes] = start.split(':');
		const [endHours, endMinutes] = end.split(':');
		let startDate = new Date(
			now.getFullYear(),
			now.getMonth(),
			now.getDate(),
			Number(startHours),
			Number(startMinutes),
		);
		let endDate = new Date(
			now.getFullYear(),
			now.getMonth(),
			now.getDate(),
			Number(endHours),
			Number(endMinutes),
		);
		const taskLength = differenceInMinutes(endDate, startDate);
		if (!firstTask) {
			firstTask = startDate;
			console.log({ startDate });
			minutesDiff = differenceInMinutes(now, startDate);
			// minutesDiff = 300;
			console.log({ minutesDiff });
		}
		start = format(addMinutes(startDate, minutesDiff), 'HH:mm');
		end = format(addMinutes(endDate, minutesDiff), 'HH:mm');
		startDate = addMinutes(startDate, minutesDiff);
		endDate = addMinutes(endDate, minutesDiff);
		if (!isSameDay(now, endDate)) {
			endDate = setMinutes(setHours(now, 24), 0);
			startDate = subMinutes(endDate, taskLength);
		}
		return `- [ ] ${format(startDate, 'HH:mm')} - ${format(endDate, 'HH:mm')} ${text}`;
	});
	console.log('newTasks', newTasks);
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
	moveCalendarTasks();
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
	try {
		const currentList = await fs.readFile(MASTER_TASKLIST_PATH, 'utf8');
		const newList = `${task}\n${currentList}`;
		await fs.writeFile(MASTER_TASKLIST_PATH, newList);
		return newList;
	} catch (e) {
		console.log('Could not append to Master Task List:', e);
	}
};

export const addNewNFCTask = async (queryTask: taskMappingKey) => {
	const taskText = TASK_MAPPINGS[queryTask];
	if (!taskText) throw new Error(`Task ${queryTask} is not suppported`);
	const task = buildTodoTask(taskText, format(new Date(), 'yyyy-MM-dd'));
	await appendToTaskList(task);
	return task;
};

export const moveTasksForward = async (
	tasksToMove: { text: string; date: string }[],
	daysFromToday: number = 0,
	notePath: string = MASTER_TASKLIST_PATH,
) => {
	const tasks = await getRawTasks(notePath);
	const newTasks = tasks.map((task) => {
		const shouldUpdateTask = tasksToMove.some(
			(t) => task.includes(t.text) && task.includes(t.date),
		);
		if (!shouldUpdateTask) return task;
		const dateIndex = task.indexOf('📅 ');
		if (!dateIndex) return task;
		const dateStart = dateIndex + 3;
		const dateEnd = dateStart + 10; // length of YYYY-MM-DD
		const newDate = format(
			addDays(new Date(), daysFromToday),
			'yyyy-MM-dd',
		);
		const newTask =
			task.slice(0, dateStart) + newDate + task.slice(dateEnd);
		return newTask;
	});
	const newList = newTasks.join('\n');
	await fs.writeFile(notePath, newList);
};

export const moveExpiredTasks = async (daysFromToday: number = 0) => {
	const tasks = await getTasksFromNote(MASTER_TASKLIST_PATH);
	const expiredTasks = tasks
		.filter((t) => t.isExpired && !t.isComplete)
		.map((t) => ({ text: t.title.replace('- [ ]  ', ''), date: t.date }));
	console.log({ expiredTasks });
	await moveTasksForward(expiredTasks, daysFromToday);
	return expiredTasks.map((t) => t.text);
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
	const today = new Date();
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
	const dateString = newDate
		? format(newDate, 'yyyy-MM-dd')
		: 'NOT IMPLEMENTED YET';
	const newTask = task.replace(date, dateString);
	console.log({ newTask });
	return newTask;
};

export const completeTask = async (
	taskTitle: string,
	type: string,
	date?: string,
) => {
	const path =
		type === 'tasksToday' ? MASTER_TASKLIST_PATH : getDailyNotePath();
	const rawTasks = await getRawTasks(path);
	const today = format(new Date(), 'yyyy-MM-dd');
	console.log(rawTasks);
	let hasCompletedTask = false;
	let completedTaskIndex;
	let newScheduledTask;
	let newTasks = rawTasks.map((task, index) => {
		const parsedTask = parseTask(task);
		const title =
			type === 'calendar'
				? parseCalendarTask(task).message
				: parsedTask.title;
		const matchesDate =
			type === 'tasksToday'
				? parsedTask.date === (date ?? today)
				: task.includes(date ?? today);
		if (title === taskTitle && (matchesDate || type === 'calendar')) {
			hasCompletedTask = true;
			const regex = /🔁\s*(.*?)\s*📅/;
			const recurs = task.match(regex);
			if (recurs) {
				completedTaskIndex = index;
				const recursRule = recurs[1];
				newScheduledTask = buildNewRecurringTask(
					task,
					recursRule,
					date ?? today,
				);
			}
			return type === 'calendar'
				? task.replace('- [ ]', '- [x]')
				: `${task.replace('- [ ]', '- [x]')} ✅ ${today}`;
		}
		return task;
	});
	console.log({ completedTaskIndex });
	console.log({ newScheduledTask });
	if (newScheduledTask && completedTaskIndex) {
		newTasks = [
			...newTasks.slice(0, completedTaskIndex),
			newScheduledTask,
			...newTasks.slice(completedTaskIndex),
		];
	}
	console.log(newTasks);
	if (!hasCompletedTask)
		throw new Error('[complete-task] Could not find a task to complete');
	await fs.writeFile(path, newTasks.join('\n'));
};

export const createDailyNote = async () => {
	try {
		const { stdout, stderr } = await exec(`${OBSIDIAN_CLI_PATH} daily`);
		console.log('stdout:', stdout);
		console.log('stderr:', stderr);
		return [];
	} catch (e) {
		console.error(e); // should contain code (exit code) and signal (that caused the termination).
	}
};

export const prependToNote = async (
	textLine: string,
	file: filePathMappingKey,
) => {
	if (typeof textLine !== 'string')
		throw new TypeError('Note content must be a string');
	if (!Object.prototype.hasOwnProperty.call(FILE_PATHS, file))
		throw new Error(`Unsupported note destination: ${file}`);
	const { stdout, stderr } = await execFile(
		OBSIDIAN_CLI_PATH,
		['prepend', `path=${FILE_PATHS[file]}`, `content=${textLine}`],
		{ shell: false },
	);
	console.log('stdout:', stdout);
	console.log('stderr:', stderr);
	return [];
};

export const createScheduledTask = async (
	task: string,
	date: string,
	tags?: string[],
) => {
	const tagsString = tags?.length ? ` #${tags.join(' #')}` : '';
	const taskString = `- [ ] #todo ${task}${tagsString} 📅 ${date}`;
	await appendToTaskList(taskString);
};
