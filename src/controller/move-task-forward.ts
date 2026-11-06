import { Request, Response } from 'express';
import { moveTasksForward } from './obsidian-data';

export const moveTaskForwardPost = async (
	req: Request<
		{},
		{},
		{
			tasks: { text: string; date: string }[];
			daysFromToday?: number;
			tags: string[];
		}
	>,
	res: Response,
) => {
	const { tasks, daysFromToday } = req.body;
	const updatedTasks = await moveTasksForward(tasks, daysFromToday);
	res.status(200).json({
		message: 'Succesfully moved task',
		updatedTasks,
	});
};
