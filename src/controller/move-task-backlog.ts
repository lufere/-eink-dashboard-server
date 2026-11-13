import { Request, Response } from 'express';
import {
	moveTasksToBacklog,
	MasterTaskSelection,
} from '../services/master-task-mutations';
import { requestBatch } from '../utils/request-validation';

export const moveTaskBacklogPost = async (req: Request, res: Response) => {
	const result = await moveTasksToBacklog(
		requestBatch<MasterTaskSelection>(req.body),
	);
	res.status(200).json({
		message: 'Successfully moved task to backlog',
		...result,
	});
};
