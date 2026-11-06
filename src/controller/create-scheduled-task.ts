import { Request, Response } from 'express';
import { createScheduledTasks, CreationInput } from './obsidian-data';
import { requestBatch } from '../utils/request-validation';

export const createScheduledTaskPost = async (req: Request, res: Response) => {
	const result = await createScheduledTasks(
		requestBatch<CreationInput>(req.body),
	);
	res.status(200).json({
		message: 'Succesfully created task',
		...result,
	});
};
