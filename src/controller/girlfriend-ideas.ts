import { Request, Response } from 'express';
import { HttpError } from '../utils/http-error';
import {
	addGirlfriendIdeas,
	completeGirlfriendIdea,
	getGirlfriendIdeas,
	reclassifyGirlfriendIdea,
} from '../services/girlfriend-ideas';

export const girlfriendIdeasGet = async (req: Request, res: Response) => {
	res.status(200).json(await getGirlfriendIdeas(req.query.type));
};

export const girlfriendIdeasPost = async (req: Request, res: Response) => {
	const { type, items } = req.body ?? {};
	const result = await addGirlfriendIdeas(type, items);
	res.status(200).json({
		message: 'Successfully added girlfriend ideas',
		...result,
	});
};

export const girlfriendIdeasPatch = async (req: Request, res: Response) => {
	const { type, task, targetType, completed } = req.body ?? {};
	if (completed !== undefined) {
		if (completed !== true || targetType !== undefined)
			throw new HttpError(
				400,
				'Use completed: true without targetType to complete an idea',
			);
		const result = await completeGirlfriendIdea(type, task);
		res.status(200).json({
			message: 'Successfully completed girlfriend idea',
			...result,
		});
		return;
	}
	const result = await reclassifyGirlfriendIdea(type, task, targetType);
	res.status(200).json({
		message: 'Successfully reclassified girlfriend idea',
		...result,
	});
};
