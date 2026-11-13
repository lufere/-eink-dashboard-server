import { Request, Response } from 'express';
import {
	deleteTasks,
	MasterTaskSelection,
} from '../services/master-task-mutations';
import { requestBatch } from '../utils/request-validation';

export const deleteTaskPost = async (req: Request, res: Response) => {
	const result = await deleteTasks(
		requestBatch<MasterTaskSelection>(req.body),
	);
	res.status(200).json({ message: 'Successfully deleted task', ...result });
};
