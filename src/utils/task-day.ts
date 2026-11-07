import { format, subDays } from 'date-fns';
import path from 'path';
import { ROUTE_TO_OBSIDIAN } from '../constants/constants';

// Before 01:00 local time, tasks still belong to the previous calendar day.
export const getTaskDay = (now = new Date()) =>
	now.getHours() < 1 ? subDays(now, 1) : now;
export const getTaskDate = (now = new Date()) =>
	format(getTaskDay(now), 'yyyy-MM-dd');

export const getDailyNotePath = (now = new Date()) =>
	path.join(
		ROUTE_TO_OBSIDIAN,
		'Daily Notes',
		`${format(getTaskDay(now), 'yyyy/MMM/yyyy-MM-dd')}.md`,
	);
