import { promises as fs } from 'fs';
import { MASTER_TASKLIST_PATH } from '../constants/constants';
import { parseMarkdownTasks } from '../model/task-markdown';
import { getTaskDate } from '../utils/task-day';

const CANONICAL_TAGS = [
	{
		tag: 'important',
		description:
			'Urgent, important, critical, high-priority or ASAP tasks. Spanish: urgente, importante, crítico, prioritario, lo antes posible. Prefer important to creating a synonymous tag.',
		aliases: [
			'urgent',
			'urgente',
			'urgentes',
			'importante',
			'importantes',
			'critical',
			'critico',
			'crítico',
			'critica',
			'crítica',
			'prioritario',
			'prioritaria',
			'high-priority',
			'asap',
		],
	},
	{
		tag: 'blocker',
		description:
			'This task blocks other tasks. Prefer explicit blocker, bloqueante, bloqueo or clearly stated dependencies. Urgency alone is not a blocker; being blocked by something else does not make this task a blocker.',
		aliases: [
			'block',
			'blocking',
			'bloqueante',
			'bloqueantes',
			'bloqueador',
			'bloqueadora',
			'bloqueo',
		],
	},
	{
		tag: 'bl',
		description:
			'Backlog only when explicitly requested. A backlog task is undated: omit date. An undated task without an explicit backlog request must not receive bl.',
		aliases: ['backlog'],
	},
	{
		tag: 'morning',
		description:
			'Explicitly intended for the morning, for example por la mañana or en la mañana. Bare Spanish mañana meaning tomorrow is a date instruction, not a morning tag.',
		aliases: ['matutino', 'matutina'],
	},
	{
		tag: 'work',
		description:
			'Explicit work, employment or professional context, for example del trabajo, laboral or de la oficina. Do not label ordinary household work as professional work.',
		aliases: ['trabajo', 'laboral'],
	},
] as const;

const fold = (value: string) =>
	value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const ALIASES = new Map<string, string>(
	CANONICAL_TAGS.flatMap(({ tag, aliases }) =>
		[tag, ...aliases].map(
			(alias) => [fold(alias), tag] as [string, string],
		),
	),
);

// Direct HTTP callers retain their other tags; only known semantic aliases change.
export const canonicalizeTaskTag = (tag: string) =>
	ALIASES.get(fold(tag)) ?? tag;

const EXCLUDED = new Set([
	'todo',
	'expired',
	'recurs',
	'xxs',
	'xs',
	's',
	'sm',
	'm',
	'md',
	'l',
	'lg',
	'xl',
	'xxl',
	'xxxl',
	'2xl',
	'3xl',
	'health',
	'deepwork',
	'daily',
	'req',
	'night',
]);

export const getTaskTags = async () => {
	const text = await fs.readFile(MASTER_TASKLIST_PATH, 'utf8');
	const observed = new Set(
		parseMarkdownTasks(text.split(/\r?\n/u)).flatMap(
			({ task }) => task.tags,
		),
	);
	const existing = new Set([...observed].map(canonicalizeTaskTag));
	const canonicalNames = new Set<string>(
		CANONICAL_TAGS.map(({ tag }) => tag),
	);
	const tags = [
		...CANONICAL_TAGS.map((entry) => ({
			...entry,
			existing: existing.has(entry.tag),
		})),
		...[...existing]
			.filter(
				(tag) =>
					!canonicalNames.has(tag) &&
					!EXCLUDED.has(tag.split('/')[0]),
			)
			.sort()
			.map((tag) => ({
				tag,
				description:
					'Existing custom master-list tag. Reuse when the requested meaning matches.',
				aliases: [] as string[],
				existing: true,
			})),
	];
	return {
		tags,
		count: tags.length,
		taskDate: getTaskDate(),
		timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
	};
};
