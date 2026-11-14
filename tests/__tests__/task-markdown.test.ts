import {
	markTaskDone,
	parseMarkdownTasks,
	parseTaskLine,
	toChecklistContent,
} from '../../src/model/task-markdown';

describe('Markdown task parsing', () => {
	it.each([
		'- [ ]',
		'* [ ]',
		'+ [ ]',
		'1. [ ]',
		'2) [ ]',
		'  - [ ]',
		'> - [ ]',
		'> > * [ ]',
	])(
		'recognizes %s and preserves its formatting when completing',
		(prefix) => {
			const line = `${prefix} Buy milk #TODO #Casa/compras #salud-física 📅 2026-11-07`;
			expect(parseTaskLine(line)).toMatchObject({
				title: 'Buy milk',
				date: '2026-11-07',
				isComplete: false,
				tags: ['todo', 'casa/compras', 'salud-física'],
			});
			expect(markTaskDone(line)).toBe(line.replace('[ ]', '[x]'));
		},
	);

	it.each(['- [x]', '* [X]'])(
		'recognizes completion independently of title text: %s',
		(prefix) => {
			expect(
				parseTaskLine(`${prefix} Buy milk 📅 2026-11-06 ✅ 2026-11-07`),
			).toMatchObject({
				title: 'Buy milk',
				isComplete: true,
				doneDate: '2026-11-07',
			});
		},
	);

	it('extracts recurrence and dates regardless of their order and normalizes metadata spacing', () => {
		expect(
			parseTaskLine('- [ ] 🌞Buy #casa milk 📅 2026-11-07 🔁 every week'),
		).toMatchObject({
			title: 'Buy milk',
			recurs: 'every week',
			tags: ['casa', 'morning'],
		});
	});

	it.each([
		'# Heading #todo 📅 2026-11-07',
		'Just prose #todo',
		'- An ordinary list item',
	])('does not interpret non-task text as a task: %s', (line) =>
		expect(parseTaskLine(line)).toBeNull(),
	);

	it('ignores frontmatter and fenced code, including quoted and indented examples', () => {
		const lines = [
			'---',
			'- [ ] YAML example',
			'---',
			'```markdown',
			'- [ ] Code example',
			'```',
			'> ~~~',
			'> - [ ] Quoted code',
			'> ~~~',
			'- [ ] Actual task',
		];
		expect(parseMarkdownTasks(lines).map(({ task }) => task.title)).toEqual(
			['Actual task'],
		);
	});

	it('keeps links, fragments and numeric hash text in the title', () => {
		expect(
			parseTaskLine(
				'- [ ] Open [[Note#Heading]] and https://example.com/#anchor #1984 #reading',
			),
		).toMatchObject({
			title: 'Open [[Note#Heading]] and https://example.com/#anchor #1984',
			tags: ['reading'],
		});
	});
});

describe('checklist insertion formatting', () => {
	it.each([
		['Milk', '- [ ] Milk'],
		['- First idea', '- [ ] First idea'],
		['* First idea', '- [ ] First idea'],
		['+ First idea', '- [ ] First idea'],
		['1. First idea', '- [ ] First idea'],
		['2) First idea', '- [ ] First idea'],
		['  > - Idea #home', '  > - [ ] Idea #home'],
		['- [ ] Milk', '- [ ] Milk'],
		['> * [X] Existing item', '> * [X] Existing item'],
	])(
		'formats %s without duplicating list or checkbox markers',
		(input, expected) => {
			expect(toChecklistContent(input)).toBe(expected);
			expect(toChecklistContent(expected)).toBe(expected);
		},
	);

	it('formats each nonblank line and preserves wording, metadata and blank separators', () => {
		expect(
			toChecklistContent(
				'2 litros de leche #groceries\r\n\r\n- Learn [[Spanish]]\r\n- [ ] Existing item',
			),
		).toBe(
			'- [ ] 2 litros de leche #groceries\n\n- [ ] Learn [[Spanish]]\n- [ ] Existing item',
		);
	});
});
