import { Request, Response } from 'express';
import { NoteInput, prependToNotes } from './obsidian-data';
import { requestBatch } from '../utils/request-validation';

export const prependNotePost = async (req: Request, res: Response) => {
	const result = await prependToNotes(
		requestBatch<NoteInput>(req.body, 'notes'),
	);
	res.status(200).json({
		message: 'Successfully inserted note content',
		...result,
	});
};
