import { Request, Response } from 'express';
import { getCurrentQuote, updateQuote } from '../model/quote.model';

export const latestQuotePost = async (_req: Request, res: Response) => {
	const quote = await updateQuote();
	res.json({ quote });
};

export const latestQuoteGet = async (_req: Request, res: Response) => {
	const quote = await getCurrentQuote();
	res.send(quote);
};
