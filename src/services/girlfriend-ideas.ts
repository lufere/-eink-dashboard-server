import { promises as fs } from 'fs';
import path from 'path';
import { FILE_PATHS } from '../constants/File-path-mappings';
import { ROUTE_TO_OBSIDIAN } from '../constants/constants';
import {
	markTaskDone,
	parseMarkdownTasks,
	parseTaskLine,
	toChecklistContent,
} from '../model/task-markdown';
import { HttpError } from '../utils/http-error';
import { requireString } from '../utils/request-validation';

export const GIRLFRIEND_TYPES = [
	'restaurant',
	'activity',
	'travel',
	'other',
] as const;
export type GirlfriendType = (typeof GIRLFRIEND_TYPES)[number];

const requireType = (value: unknown, name = 'type'): GirlfriendType => {
	const type = requireString(value, name).trim().toLowerCase();
	if (!GIRLFRIEND_TYPES.includes(type as GirlfriendType))
		throw new HttpError(
			400,
			`${name} must be restaurant, activity, travel or other`,
		);
	return type as GirlfriendType;
};

// A category ends at the next H1/H2. Ignore headings in YAML and fenced examples.
const categoryBounds = (lines: string[], type: GirlfriendType) => {
	const headings: { index: number; level: number; title: string }[] = [];
	let frontmatter = lines[0]?.trim() === '---';
	let fence = '';
	lines.forEach((line, index) => {
		if (frontmatter) {
			if (index > 0 && /^(---|\.\.\.)\s*$/u.test(line))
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
		const heading = line.match(/^ {0,3}(#{1,2})[ \t]+(.+?)\s*$/u);
		if (heading)
			headings.push({
				index,
				level: heading[1].length,
				title: heading[2]
					.replace(/[ \t]+#+[ \t]*$/u, '')
					.trim()
					.toLowerCase(),
			});
	});
	const matches = headings.filter(
		(heading) => heading.level === 2 && heading.title === type,
	);
	if (!matches.length)
		throw new HttpError(
			404,
			`Missing ## ${type} heading in Girlfriend note`,
		);
	if (matches.length > 1)
		throw new HttpError(
			409,
			`Multiple ## ${type} headings in Girlfriend note`,
		);
	const start = matches[0].index + 1;
	const end =
		headings.find((heading) => heading.index >= start)?.index ??
		lines.length;
	return { start, end };
};

const readCategory = async (type: GirlfriendType) => {
	const file = path.join(ROUTE_TO_OBSIDIAN, FILE_PATHS.girlfriend);
	let content: string;
	try {
		content = await fs.readFile(file, 'utf8');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT')
			throw new HttpError(404, 'Girlfriend note not found');
		throw error;
	}
	const lines = content.split(/(?<=\n)/u);
	const { start, end } = categoryBounds(
		lines.map((line) => line.replace(/\r?\n$/u, '')),
		type,
	);
	return { file, content, lines, start, end };
};

const appendToCategory = (
	{
		content,
		lines,
		start,
		end,
	}: { content: string; lines: string[]; start: number; end: number },
	markdown: string[],
) => {
	const newline = content.includes('\r\n') ? '\r\n' : '\n';
	let insertAt = end;
	while (insertAt > start && !lines[insertAt - 1].trim()) insertAt--;
	const before = lines.slice(0, insertAt).join('');
	const after = lines.slice(insertAt).join('');
	return (
		before +
		(before.endsWith('\n') ? '' : newline) +
		markdown.join(newline) +
		(after || content.endsWith('\n') ? newline : '') +
		after
	);
};

export const getGirlfriendIdeas = async (value: unknown) => {
	const type = requireType(value);
	const { lines, start, end } = await readCategory(type);
	const items = parseMarkdownTasks(
		lines.slice(start, end).map((line) => line.replace(/\r?\n$/u, '')),
	)
		.filter(({ task }) => !task.isComplete)
		.map(({ line, task }) => ({ title: task.title, markdown: line }));
	return { type, items, count: items.length };
};

export const addGirlfriendIdeas = async (value: unknown, input: unknown) => {
	const type = requireType(value);
	const values = Array.isArray(input) ? input : [input];
	if (!values.length) throw new HttpError(400, 'Provide at least one idea');
	const items = values.map((value) => {
		const text = requireString(value, 'Idea').trim();
		if (/[\r\n]/u.test(text))
			throw new HttpError(400, 'Each idea must be a single line');
		const markdown = toChecklistContent(text).replace(
			/^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)[xX](\])/u,
			'$1 $2',
		);
		return { title: parseTaskLine(markdown)!.title, markdown };
	});
	const note = await readCategory(type);
	const result = appendToCategory(
		note,
		items.map((item) => item.markdown),
	);
	await fs.writeFile(note.file, result);
	return { type, items, changedCount: items.length };
};

export const reclassifyGirlfriendIdea = async (
	value: unknown,
	taskValue: unknown,
	targetValue: unknown,
) => {
	const type = requireType(value);
	const targetType = requireType(targetValue, 'targetType');
	const title = requireString(taskValue, 'task');
	if (/[\r\n]/u.test(title))
		throw new HttpError(400, 'task must be a single-line exact title');
	const note = await readCategory(type);
	const plainLines = note.lines.map((line) => line.replace(/\r?\n$/u, ''));
	// Resolve both headings and the selection before saving anything.
	categoryBounds(plainLines, targetType);
	const matches = parseMarkdownTasks(
		plainLines.slice(note.start, note.end),
	).filter(({ task }) => !task.isComplete && task.title === title);
	if (!matches.length)
		throw new HttpError(
			404,
			'Could not find an unchecked girlfriend idea with this task and type',
		);
	if (type === targetType)
		return { type, previousType: type, items: [], changedCount: 0 };
	const removed = new Set(matches.map(({ index }) => note.start + index));
	const lines = note.lines.filter((_line, index) => !removed.has(index));
	const bounds = categoryBounds(
		lines.map((line) => line.replace(/\r?\n$/u, '')),
		targetType,
	);
	const items = matches.map(({ line, task }) => ({
		title: task.title,
		markdown: line,
	}));
	const result = appendToCategory(
		{ ...note, lines, ...bounds },
		items.map((item) => item.markdown),
	);
	await fs.writeFile(note.file, result);
	return {
		type: targetType,
		previousType: type,
		items,
		changedCount: items.length,
	};
};

export const completeGirlfriendIdea = async (
	value: unknown,
	taskValue: unknown,
) => {
	const type = requireType(value);
	const title = requireString(taskValue, 'task');
	if (/[\r\n]/u.test(title))
		throw new HttpError(400, 'task must be a single-line exact title');
	const note = await readCategory(type);
	const matches = parseMarkdownTasks(
		note.lines
			.slice(note.start, note.end)
			.map((line) => line.replace(/\r?\n$/u, '')),
	).filter(({ task }) => !task.isComplete && task.title === title);
	if (!matches.length)
		throw new HttpError(
			404,
			'Could not find an unchecked girlfriend idea with this task and type',
		);
	const items = matches.map(({ index, line, task }) => {
		const offset = note.start + index;
		note.lines[offset] =
			markTaskDone(line) + note.lines[offset].slice(line.length);
		return { title: task.title, markdown: markTaskDone(line) };
	});
	await fs.writeFile(note.file, note.lines.join(''));
	return { type, items, changedCount: items.length };
};
