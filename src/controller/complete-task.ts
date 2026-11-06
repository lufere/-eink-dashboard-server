import { Request, Response } from 'express';
import { completeTasks, CompletionInput } from './obsidian-data';
import { requestBatch } from '../utils/request-validation';

export const completeTaskPost = async (req: Request, res: Response) => {
	const result = await completeTasks(requestBatch<CompletionInput>(req.body));
	res.status(200).json({
		message: 'Succesfully completed task',
		...result,
	});
};
