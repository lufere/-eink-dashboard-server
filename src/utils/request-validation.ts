import { format, isValid, parseISO } from 'date-fns';
import { HttpError } from './http-error';

export const requireString = (
	value: unknown,
	name: string,
	allowEmpty = false,
): string => {
	if (typeof value !== 'string' || (!allowEmpty && !value.trim()))
		throw new HttpError(400, `${name} must be a non-empty string`);
	return value;
};

export const requireDate = (value: unknown, name = 'date'): string => {
	const text = requireString(value, name);
	const date = parseISO(text);
	if (
		!/^\d{4}-\d{2}-\d{2}$/.test(text) ||
		!isValid(date) ||
		format(date, 'yyyy-MM-dd') !== text
	)
		throw new HttpError(400, `${name} must be a valid YYYY-MM-DD date`);
	return text;
};

export const requireBatch = <T>(value: T[]): T[] => {
	if (
		!Array.isArray(value) ||
		!value.length ||
		value.some(
			(item) => !item || typeof item !== 'object' || Array.isArray(item),
		)
	)
		throw new HttpError(400, 'Provide a non-empty array of items');
	return value;
};

// Existing single-object requests, raw arrays, and { tasks: [...] } all work.
export const requestBatch = <T>(body: unknown, key = 'tasks'): T[] => {
	const value =
		body && typeof body === 'object' && !Array.isArray(body) && key in body
			? (body as Record<string, unknown>)[key]
			: Array.isArray(body)
				? body
				: [body];
	return requireBatch(value as T[]);
};
