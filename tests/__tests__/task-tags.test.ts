import { promises as fs } from 'fs';
import { MASTER_TASKLIST_PATH } from '../../src/constants/constants';
import { canonicalizeTaskTag, getTaskTags } from '../../src/services/task-tags';

jest.mock('fs', () => ({
	promises: { readFile: jest.fn(), writeFile: jest.fn() },
}));
const readFile = fs.readFile as jest.Mock;

beforeEach(() => {
	jest.resetAllMocks();
	jest.useFakeTimers().setSystemTime(new Date('2026-11-14T00:30:00'));
});
afterEach(() => jest.useRealTimers());

it('returns canonical guidance plus existing custom tags, hiding excluded families and aliases', async () => {
	readFile.mockResolvedValue(
		[
			'---',
			'- [ ] #yaml-only',
			'---',
			'# A heading #prose-only',
			'- [ ] PRIVATE-TASK-TEXT #todo #URGENTE #block #car #home/shopping #xs #sm #md #lg #xl #health #deepwork #daily #req #night #expired #recurs',
			'- [x] Completed #work #car #custom #health/tracking #xs/estimate',
			'> * [ ] 🌞 Morning idea',
			'```',
			'- [ ] #code-only',
			'```',
		].join('\r\n'),
	);
	const result = await getTaskTags();
	expect(result.tags.map(({ tag }) => tag)).toEqual([
		'important',
		'blocker',
		'bl',
		'morning',
		'work',
		'car',
		'custom',
		'home/shopping',
	]);
	expect(result.tags.find(({ tag }) => tag === 'important')).toMatchObject({
		existing: true,
		aliases: expect.arrayContaining(['urgente']),
	});
	expect(result.tags.find(({ tag }) => tag === 'bl')).toMatchObject({
		existing: false,
	});
	expect(result.tags.find(({ tag }) => tag === 'morning')).toMatchObject({
		existing: true,
	});
	expect(result.count).toBe(8);
	expect(result.taskDate).toBe('2026-11-13');
	expect(result.timezone).toEqual(expect.any(String));
	expect(JSON.stringify(result)).not.toContain('PRIVATE-TASK-TEXT');
	expect(readFile).toHaveBeenCalledWith(MASTER_TASKLIST_PATH, 'utf8');
	expect(fs.writeFile).not.toHaveBeenCalled();
});

it('keeps canonical choices available when the master list has no tagged tasks', async () => {
	readFile.mockResolvedValue('- [ ] Untagged task\n');
	const result = await getTaskTags();
	expect(result.count).toBe(5);
	expect(result.tags.every(({ existing }) => existing === false)).toBe(true);
});

it.each([
	['urgente', 'important'],
	['urgent', 'important'],
	['crítico', 'important'],
	['asap', 'important'],
	['bloqueante', 'blocker'],
	['block', 'blocker'],
	['backlog', 'bl'],
	['matutina', 'morning'],
	['laboral', 'work'],
	['car', 'car'],
	['mañana', 'mañana'],
	['home/shopping', 'home/shopping'],
])(
	'canonicalizes %s as %s without guessing custom semantics or ambiguous dates',
	(input, expected) => {
		expect(canonicalizeTaskTag(input)).toBe(expected);
	},
);

it('propagates read failures instead of presenting an incomplete tag list', async () => {
	const error = new Error('Permission denied');
	readFile.mockRejectedValue(error);
	await expect(getTaskTags()).rejects.toBe(error);
	expect(fs.writeFile).not.toHaveBeenCalled();
});
