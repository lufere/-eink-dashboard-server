import { Request, Response } from 'express';
import { moveExpiredTasks } from './obsidian-data';

export const expiredTaskPost = async (req: Request, res: Response) => {
	const result = await moveExpiredTasks(
		req.body?.daysFromToday,
		req.body?.targetDate,
	);
	res.status(200).json({
		message: 'Successfully moved expired tasks',
		...result,
	});
};
