import { DATE_REGEX, HASHTAG_REGEX, RECURS_REGEX } from '../constants/regex';

const TASK_LINE = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*)$/u;
const METADATA_DATE = /(?:📅|⏳|🛫|✅|❌|➕)\s*\d{4}-\d{2}-\d{2}/gu;

export interface MarkdownTask {
	title: string;
	tags: string[];
	date: string;
	doneDate: string;
	recurs?: string;
	isComplete: boolean;
}

export const parseTaskLine = (line: string): MarkdownTask | null => {
	const match = line.match(TASK_LINE);
	if (!match) return null;
	const text = match[4];
	const tags = Array.from(text.match(HASHTAG_REGEX) ?? [])
		.filter((tag) => /[\p{L}_-]/u.test(tag))
		.map((tag) => tag.slice(1).toLowerCase());
	if (text.includes('🌞')) tags.push('morning');
	if (text.includes('🌙')) tags.push('night');
	if (text.includes('❗')) tags.push('important');
	const title = text
		.replace(RECURS_REGEX, '')
		.replace(METADATA_DATE, '')
		.replace(HASHTAG_REGEX, (tag) => (/[\p{L}_-]/u.test(tag) ? '' : tag))
		.replace(/[🌞🌙❗]/gu, '')
		.replace(/\s+/g, ' ')
		.trim();
	return {
		title,
		tags: [...new Set(tags)],
		date: text.match(DATE_REGEX)?.[1] ?? '',
		doneDate: text.match(/✅\s*(\d{4}-\d{2}-\d{2})/u)?.[1] ?? '',
		recurs: text.match(RECURS_REGEX)?.[1]?.trim(),
		isComplete: match[2].toLowerCase() === 'x',
	};
};

// Ignore checklists inside frontmatter and fenced code, without a full Markdown parser.
export const parseMarkdownTasks = (lines: string[]) => {
	const tasks: { index: number; line: string; task: MarkdownTask }[] = [];
	let frontmatter = lines[0]?.trim() === '---';
	let fence = '';
	lines.forEach((line, index) => {
		if (frontmatter) {
			if (index > 0 && /^(---|\.\.\.)\s*$/.test(line))
				frontmatter = false;
			return;
		}
		const delimiter = line.match(/^\s*(?:>\s*)*(`{3,}|~{3,})/u)?.[1];
		if (fence) {
			if (delimiter?.[0] === fence[0] && delimiter.length >= fence.length)
				fence = '';
			return;
		}
		if (delimiter) {
			fence = delimiter;
			return;
		}
		const task = parseTaskLine(line);
		if (task) tasks.push({ index, line, task });
	});
	return tasks;
};

export const markTaskDone = (line: string) =>
	line.replace(TASK_LINE, '$1x$3$4');

export const toChecklistContent = (content: string) =>
	content
		.split(/\r?\n/u)
		.map((line) => {
			if (!line.trim() || parseTaskLine(line)) return line;
			return line.replace(
				/^(\s*(?:>\s*)*)(?:(?:[-*+]|\d+[.)])\s+)?/u,
				'$1- [ ] ',
			);
		})
		.join('\n');

export const parseCalendarTask = (line: string) => {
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
