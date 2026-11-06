import { Request, Response } from "express";
import { completeTask, createScheduledTask, moveExpiredTasks } from "./obsidian-data";

export const createScheduledTaskPost = async (req: Request<{}, {task: string, date: string, tags: string[]}>, res: Response) => {
    const updatedTasks = await createScheduledTask(req.body.task, req.body.date, req.body.tags)
    res.status(200).json({
        message: 'Succesfully created task',
        updatedTasks,
    })
}