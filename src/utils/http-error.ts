import { ErrorRequestHandler } from 'express';

export class HttpError extends Error {
	constructor(
		public status: number,
		message: string,
		public details?: unknown,
	) {
		super(message);
	}
}

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
	if (res.headersSent) return next(error);
	console.error(error);
	const status =
		Number.isInteger(error.status) &&
		error.status >= 400 &&
		error.status <= 599
			? error.status
			: 500;
	res.status(status).json({
		error: error.message || 'Request failed',
		...(error.details ? { details: error.details } : {}),
	});
};
