import { format, subDays } from 'date-fns';

// Before 01:00 local time, tasks still belong to the previous calendar day.
export const getTaskDay = (now = new Date()) =>
	now.getHours() < 1 ? subDays(now, 1) : now;
export const getTaskDate = (now = new Date()) =>
	format(getTaskDay(now), 'yyyy-MM-dd');
