import { Request, Response } from 'express';
import { createDailyNote } from './obsidian-data';

export const createDailyNotePost = async (_req: Request, res: Response) => {
	const dailyNote = await createDailyNote();
	res.status(200).json({ message: 'Daily note ready', dailyNote });
};
