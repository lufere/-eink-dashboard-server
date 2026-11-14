import { Request, Response } from 'express';
import { getTaskTags } from '../services/task-tags';

export const taskTagsGet = async (_req: Request, res: Response) => {
	res.status(200).json(await getTaskTags());
};
