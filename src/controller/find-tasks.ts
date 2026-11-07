import { Request, Response } from 'express';
import { findTasks } from '../services/find-tasks';

export const findTasksPost = async (req: Request, res: Response) => {
	res.json(await findTasks(req.body));
};
