import { Request, Response } from 'express';
import {
	addGirlfriendIdeas,
	getGirlfriendIdeas,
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
