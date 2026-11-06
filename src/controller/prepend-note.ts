import { Request, Response } from 'express';
import { prependToNote } from './obsidian-data';
import { filePathMappingKey } from '../constants/File-path-mappings';

export const prependNotePost = async (
	req: Request<{}, {}, { textLine: string; file: filePathMappingKey }>,
	res: Response,
) => {
	const { textLine, file } = req.body;
	console.log({ textLine });
	const updatedTasks = await prependToNote(textLine, file);
	res.status(200).json({
		message: `Succesfully prepended ${textLine} to file: ${file}`,
		updatedTasks,
	});
};
