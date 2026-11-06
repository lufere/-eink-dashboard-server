import { Request, Response } from "express";
import { createDailyNote, moveExpiredTasks } from "./obsidian-data";

export const createDailyNotePost = async (_req: Request, res: Response) => {
    try {
        const dailyTasks = await createDailyNote()
        res.status(200).json({
            message: 'Succesfully created Daily Note',
            dailyTasks,
        })
    } catch(e) {
        console.log('Failed to create daily note', e);
        res.end('Error creating daily note')
    }
}