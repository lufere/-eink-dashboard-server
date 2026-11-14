import { promises as fs } from 'fs';
import path from 'path';
import { FILE_PATHS } from '../../src/constants/File-path-mappings';
import { ROUTE_TO_OBSIDIAN } from '../../src/constants/constants';
import {
	addGirlfriendIdeas,
	completeGirlfriendIdea,
	getGirlfriendIdeas,
	GIRLFRIEND_TYPES,
	reclassifyGirlfriendIdea,
} from '../../src/services/girlfriend-ideas';

jest.mock('fs', () => ({
	promises: { readFile: jest.fn(), writeFile: jest.fn() },
}));
const readFile = fs.readFile as jest.Mock;
const writeFile = fs.writeFile as jest.Mock;
const file = path.join(ROUTE_TO_OBSIDIAN, FILE_PATHS.girlfriend);
const note = [
	'# Plans together',
	'',
	'## Restaurant',
	'- [ ] Café Roma',
	'- [x] Old restaurant',
	'',
	'## Activity',
	'- [ ] Painting class',
	'- [X] Finished activity',
	'',
	'## Travel',
	'- [ ] Kyoto',
	'',
	'## Other',
	'- [ ] Make a photo album',
	'',
].join('\n');

beforeEach(() => {
	jest.resetAllMocks();
	readFile.mockResolvedValue(note);
	writeFile.mockResolvedValue(undefined);
});

it.each(GIRLFRIEND_TYPES)(
	'appends a batch at the end of %s without modifying any other category',
	async (type) => {
		const title = type[0].toUpperCase() + type.slice(1);
		const result = await addGirlfriendIdeas(title, [
			'New idea',
			'- Another idea',
		]);
		expect(result).toEqual({
			type,
			changedCount: 2,
			items: [
				{ title: 'New idea', markdown: '- [ ] New idea' },
				{ title: 'Another idea', markdown: '- [ ] Another idea' },
			],
		});
		const sections = note.split('## ');
		const index = sections.findIndex((section) =>
			section.startsWith(title),
		);
		sections[index] =
			sections[index].replace(
				/\n+$/u,
				'\n- [ ] New idea\n- [ ] Another idea',
			) + (type === 'other' ? '\n' : '\n\n');
		expect(writeFile).toHaveBeenCalledWith(file, sections.join('## '));
		expect(writeFile).toHaveBeenCalledTimes(1);
		expect(readFile).toHaveBeenCalledWith(file, 'utf8');
	},
);

it.each([
	['restaurant', 'Café Roma'],
	[' ACTIVITY ', 'Painting class'],
	['travel', 'Kyoto'],
	['Other', 'Make a photo album'],
])('gets only unchecked items for %s', async (type, title) => {
	const result = await getGirlfriendIdeas(type);
	expect(result.items).toEqual([{ title, markdown: `- [ ] ${title}` }]);
	expect(result.count).toBe(1);
	expect(writeFile).not.toHaveBeenCalled();
});

it('creates a single unchecked item from an already formatted checklist', async () => {
	await addGirlfriendIdeas('activity', '- [x] Take pottery classes');
	expect(writeFile.mock.calls[0][1]).toContain(
		'- [ ] Take pottery classes\n\n## Travel',
	);
});

it('handles empty categories, CRLF and a final section without a trailing newline', async () => {
	readFile.mockResolvedValue(
		'## Restaurant\r\n\r\n## Activity\r\n\r\n## Travel\r\n\r\n## Other',
	);
	await expect(getGirlfriendIdeas('travel')).resolves.toMatchObject({
		count: 0,
		items: [],
	});
	await addGirlfriendIdeas('other', 'Write each other a letter');
	expect(writeFile.mock.calls[0][1]).toBe(
		'## Restaurant\r\n\r\n## Activity\r\n\r\n## Travel\r\n\r\n## Other\r\n- [ ] Write each other a letter',
	);
});

it('ignores YAML and fenced headings/tasks, includes nested subheadings, and stops at the next H1 or H2', async () => {
	readFile.mockResolvedValue(
		'---\n## Activity\n---\n```\n## Activity\n```\n## Activity\n- [ ] Bowling\n~~~\n## Travel\n- [ ] Code example\n~~~\n### Local places\n> * [ ] Visit the museum\n# End\n- [ ] Unrelated\n',
	);
	await expect(getGirlfriendIdeas('activity')).resolves.toMatchObject({
		count: 2,
		items: [{ title: 'Bowling' }, { title: 'Visit the museum' }],
	});
	await addGirlfriendIdeas('activity', 'Music festival');
	expect(writeFile.mock.calls[0][1]).toContain(
		'- [ ] Music festival\n# End\n- [ ] Unrelated',
	);
});

it.each([undefined, '', 'shopping', ['activity'], 42])(
	'rejects invalid type %j before reading any file',
	async (type) => {
		await expect(getGirlfriendIdeas(type)).rejects.toMatchObject({
			status: 400,
		});
		await expect(addGirlfriendIdeas(type, 'Idea')).rejects.toMatchObject({
			status: 400,
		});
		expect(readFile).not.toHaveBeenCalled();
		expect(writeFile).not.toHaveBeenCalled();
	},
);

it.each([
	undefined,
	'',
	[],
	['Valid', ''],
	['Valid', 'Another\n## Travel'],
	[42],
	{},
])('validates the whole input before reading/writing: %j', async (items) => {
	await expect(addGirlfriendIdeas('activity', items)).rejects.toMatchObject({
		status: 400,
	});
	expect(readFile).not.toHaveBeenCalled();
	expect(writeFile).not.toHaveBeenCalled();
});

it.each([
	['## Other\n', 404],
	['## Activity\n## Activity\n', 409],
])(
	'reports missing or duplicate category headings without writing',
	async (text, status) => {
		readFile.mockResolvedValue(text);
		await expect(getGirlfriendIdeas('activity')).rejects.toMatchObject({
			status,
		});
		await expect(
			addGirlfriendIdeas('activity', 'Painting'),
		).rejects.toMatchObject({ status });
		expect(writeFile).not.toHaveBeenCalled();
	},
);

it('reports a missing note and preserves other read/save failures', async () => {
	readFile.mockRejectedValue(
		Object.assign(new Error('Missing'), { code: 'ENOENT' }),
	);
	await expect(getGirlfriendIdeas('other')).rejects.toMatchObject({
		status: 404,
	});
	const error = new Error('Permission denied');
	readFile.mockRejectedValue(error);
	await expect(addGirlfriendIdeas('other', 'Idea')).rejects.toBe(error);
	expect(writeFile).not.toHaveBeenCalled();
	readFile.mockResolvedValue(note);
	writeFile.mockRejectedValue(error);
	await expect(addGirlfriendIdeas('other', 'Idea')).rejects.toBe(error);
});

describe('reclassifying girlfriend ideas', () => {
	it.each([
		['restaurant', 'travel', 'Café Roma'],
		['other', 'activity', 'Make a photo album'],
		['activity', 'other', 'Painting class'],
		['travel', 'restaurant', 'Kyoto'],
	])(
		'moves %s to %s with one read and one save',
		async (type, targetType, task) => {
			let content = note;
			readFile.mockImplementation(async () => content);
			writeFile.mockImplementation(async (_file, updated) => {
				content = updated;
			});
			const result = await reclassifyGirlfriendIdea(
				type,
				task,
				targetType,
			);
			expect(result).toEqual({
				type: targetType,
				previousType: type,
				changedCount: 1,
				items: [{ title: task, markdown: `- [ ] ${task}` }],
			});
			expect(readFile).toHaveBeenCalledTimes(1);
			expect(writeFile).toHaveBeenCalledTimes(1);
			expect(writeFile.mock.calls[0][0]).toBe(file);
			expect(
				(await getGirlfriendIdeas(type)).items.some(
					(item) => item.title === task,
				),
			).toBe(false);
			expect((await getGirlfriendIdeas(targetType)).items.at(-1)).toEqual(
				{ title: task, markdown: `- [ ] ${task}` },
			);
		},
	);

	it('moves exact unchecked duplicates while preserving their Markdown, checked tasks, other titles and fenced examples', async () => {
		readFile.mockResolvedValue(
			'## Restaurant\n- [ ] Bowling\n\n## Activity\n- [ ] Bowling alley\n> * [ ] Bowling #local\n- [x] Bowling\n```\n- [ ] Bowling\n```\n- [ ] Bowling\n\n## Travel\n\n## Other\n- [ ] Existing\n',
		);
		const result = await reclassifyGirlfriendIdea(
			'ACTIVITY',
			'Bowling',
			'Other',
		);
		expect(result.changedCount).toBe(2);
		expect(writeFile).toHaveBeenCalledWith(
			file,
			'## Restaurant\n- [ ] Bowling\n\n## Activity\n- [ ] Bowling alley\n- [x] Bowling\n```\n- [ ] Bowling\n```\n\n## Travel\n\n## Other\n- [ ] Existing\n> * [ ] Bowling #local\n- [ ] Bowling\n',
		);
	});

	it('preserves CRLF and appends to an empty final category without a trailing newline', async () => {
		readFile.mockResolvedValue(
			'## Activity\r\n- [ ] Painting #local\r\n\r\n## Other',
		);
		await reclassifyGirlfriendIdea('activity', 'Painting', 'other');
		expect(writeFile).toHaveBeenCalledWith(
			file,
			'## Activity\r\n\r\n## Other\r\n- [ ] Painting #local',
		);
	});

	it('returns zero changes without writing when the selected task is already in the target type', async () => {
		await expect(
			reclassifyGirlfriendIdea('Activity', 'Painting class', 'activity'),
		).resolves.toEqual({
			type: 'activity',
			previousType: 'activity',
			items: [],
			changedCount: 0,
		});
		expect(writeFile).not.toHaveBeenCalled();
	});

	it.each([
		'Painting',
		'painting class',
		'Finished activity',
		'Painting class ',
	])(
		'rejects a missing, partial, checked or nonexact title: %s',
		async (task) => {
			await expect(
				reclassifyGirlfriendIdea('activity', task, 'other'),
			).rejects.toMatchObject({ status: 404 });
			expect(writeFile).not.toHaveBeenCalled();
		},
	);

	it.each([
		[undefined, 'Painting', 'other'],
		['activity', undefined, 'other'],
		['activity', '', 'other'],
		['activity', 'Painting\nOther', 'other'],
		['activity', 'Painting', undefined],
		['activity', 'Painting', 'invalid'],
	])(
		'validates all identifiers and the target before any file access',
		async (type, task, target) => {
			await expect(
				reclassifyGirlfriendIdea(type, task, target),
			).rejects.toMatchObject({ status: 400 });
			expect(readFile).not.toHaveBeenCalled();
			expect(writeFile).not.toHaveBeenCalled();
		},
	);

	it.each([
		['## Activity\n- [ ] Painting\n', 404],
		['## Other\n', 404],
		['## Activity\n- [ ] Painting\n## Other\n## Other\n', 409],
		['## Activity\n- [ ] Painting\n## Activity\n## Other\n', 409],
	])(
		'does not remove the source item when either heading is missing or duplicated',
		async (content, status) => {
			readFile.mockResolvedValue(content);
			await expect(
				reclassifyGirlfriendIdea('activity', 'Painting', 'other'),
			).rejects.toMatchObject({ status });
			expect(writeFile).not.toHaveBeenCalled();
		},
	);

	it('surfaces read and save errors', async () => {
		const error = new Error('Disk failure');
		readFile.mockRejectedValue(error);
		await expect(
			reclassifyGirlfriendIdea('activity', 'Painting class', 'other'),
		).rejects.toBe(error);
		expect(writeFile).not.toHaveBeenCalled();
		readFile.mockResolvedValue(note);
		writeFile.mockRejectedValue(error);
		await expect(
			reclassifyGirlfriendIdea('activity', 'Painting class', 'other'),
		).rejects.toBe(error);
	});
});

describe('completing girlfriend ideas', () => {
	it('completes exact unchecked duplicates only in the selected category, preserving metadata, examples and line endings', async () => {
		const content =
			'## Restaurant\r\n- [ ] Bowling\r\n## Activity\r\n> * [ ] Bowling #local\r\n- [ ] Bowling alley\r\n- [x] Bowling\r\n```\r\n- [ ] Bowling\r\n```\r\n- [ ] Bowling\r\n## Travel\r\n## Other';
		readFile.mockResolvedValue(content);
		const result = await completeGirlfriendIdea(' ACTIVITY ', 'Bowling');
		expect(result).toEqual({
			type: 'activity',
			changedCount: 2,
			items: [
				{ title: 'Bowling', markdown: '> * [x] Bowling #local' },
				{ title: 'Bowling', markdown: '- [x] Bowling' },
			],
		});
		expect(writeFile).toHaveBeenCalledWith(
			file,
			content
				.replace('> * [ ] Bowling #local', '> * [x] Bowling #local')
				.replace(
					'- [ ] Bowling\r\n## Travel',
					'- [x] Bowling\r\n## Travel',
				),
		);
		expect(readFile).toHaveBeenCalledTimes(1);
		expect(writeFile).toHaveBeenCalledTimes(1);
	});

	it.each([
		'Painting',
		'painting class',
		'Painting class ',
		'Finished activity',
	])(
		'rejects nonexact, missing or already completed titles: %s',
		async (title) => {
			await expect(
				completeGirlfriendIdea('activity', title),
			).rejects.toMatchObject({ status: 404 });
			expect(writeFile).not.toHaveBeenCalled();
		},
	);

	it.each([
		[undefined, 'Idea'],
		['bad', 'Idea'],
		['activity', undefined],
		['activity', 'Idea\nOther'],
	])(
		'validates completion identifiers before reading the note',
		async (type, title) => {
			await expect(
				completeGirlfriendIdea(type, title),
			).rejects.toMatchObject({ status: 400 });
			expect(readFile).not.toHaveBeenCalled();
			expect(writeFile).not.toHaveBeenCalled();
		},
	);

	it('surfaces write failures', async () => {
		const error = new Error('Disk failure');
		writeFile.mockRejectedValue(error);
		await expect(
			completeGirlfriendIdea('activity', 'Painting class'),
		).rejects.toBe(error);
	});
});
