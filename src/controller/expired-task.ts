import { Request, Response } from 'express';
import { moveExpiredTasks } from './obsidian-data';

export const expiredTaskPost = async (req: Request, res: Response) => {
	const { daysFromToday } = req.body;
	try {
		const updatedTasks = await moveExpiredTasks(daysFromToday);
		res.status(200).json({
			message: 'Succesfully moved forward expired tasks',
			updatedTasks,
		});
	} catch (e) {
		console.log('Failed to update expired tasks', e);
		res.end('Error updating expired tasks');
	}
};
