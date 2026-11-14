import express from 'express';
import path from 'path';
import { UUIDGet, UUIDPost } from './controller/UUID';
import { getLatestImage } from './controller/latest-image';
import { getObsidianData } from './controller/obsidian-data';
import { convertImage, uploadImage } from './controller/upload-image';
import { latestQuoteGet, latestQuotePost } from './controller/quote';
import { getScreenshot } from './controller/screenshot';
import { screenshotJob } from './controller/screenshot-job';
import { expiredTaskPost } from './controller/expired-task';
import { createNFCTask } from './controller/nfc-task';
import { completeTaskPost } from './controller/complete-task';
import { createDailyNotePost } from './controller/create-daily';
import { createScheduledTaskPost } from './controller/create-scheduled-task';
import { moveTaskForwardPost } from './controller/move-task-forward';
import { prependNotePost } from './controller/prepend-note';
import { errorHandler } from './utils/http-error';
import { findTasksPost } from './controller/find-tasks';
import { taskTagsGet } from './controller/task-tags';
import { deleteTaskPost } from './controller/delete-task';
import { moveTaskBacklogPost } from './controller/move-task-backlog';
import {
	girlfriendIdeasGet,
	girlfriendIdeasPost,
	girlfriendIdeasPatch,
} from './controller/girlfriend-ideas';

var cors = require('cors');
const cron = require('node-cron');

const app = express();

app.use(express.static(path.join(__dirname, 'public')));

app.use(express.json());

app.use(cors());

app.get('/image-test', getLatestImage);

app.get('/uuid', UUIDGet);
app.post('/uuid', UUIDPost);

app.get('/obsidian-data', getObsidianData);
app.post('/find-tasks', findTasksPost);
app.get('/task-tags', taskTagsGet);

app.post('/upload', uploadImage('image'), convertImage);

app.post('/quote', latestQuotePost);
app.get('/quote', latestQuoteGet);

app.get('/screenshot', getScreenshot);

app.get('/nfc-task', createNFCTask);

app.post('/expired-task', expiredTaskPost);
app.post('/complete-task', completeTaskPost);

app.post('/create-daily', createDailyNotePost);

app.post('/create-scheduled-task', createScheduledTaskPost);
app.post('/move-task-forward', moveTaskForwardPost);
app.post('/delete-task', deleteTaskPost);
app.post('/move-task-backlog', moveTaskBacklogPost);

app.post('/prepend-note', prependNotePost);
app.get('/girlfriend-ideas', girlfriendIdeasGet);
app.post('/girlfriend-ideas', girlfriendIdeasPost);
app.patch('/girlfriend-ideas', girlfriendIdeasPatch);

app.use(errorHandler);

if (require.main === module)
	app.listen('3000', () => {
		console.log(`Server running at http://localhost:${3000}`);
	});

// cron.schedule('* * * * *', screenshotJob);

export default app;
