import { Request, Response } from 'express';
import { moveTasksForward } from './obsidian-data';

export const moveTaskForwardPost = async (
	req: Request<
		{},
		{},
		{
			tasks: { text: string; date: string }[];
			daysFromToday?: number;
			targetDate?: string;
			tags: string[];
		}
	>,
	res: Response,
) => {
	const { tasks, daysFromToday, targetDate } = req.body ?? {};
	const result = await moveTasksForward(
		tasks,
		daysFromToday,
		undefined,
		targetDate,
	);
	res.status(200).json({
		message: 'Succesfully moved task',
		...result,
	});
};
