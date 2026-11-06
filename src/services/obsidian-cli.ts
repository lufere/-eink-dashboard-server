import { execFile } from 'child_process';
import { promisify } from 'util';
import { OBSIDIAN_CLI_PATH, OBSIDIAN_VAULT } from '../constants/constants';
import { HttpError } from '../utils/http-error';

const execute = promisify(execFile);

export const runObsidianCommand = async (
	command: string,
	args: string[] = [],
) => {
	try {
		const { stdout, stderr } = await execute(
			OBSIDIAN_CLI_PATH,
			[`vault=${OBSIDIAN_VAULT}`, command, ...args],
			{ shell: false, timeout: 30000 },
		);
		// Some Obsidian CLI failures print an error but still exit with code zero.
		const failure = [stdout, stderr].find((output) =>
			/^Error:/m.test(output),
		);
		if (failure) throw new Error(failure.trim());
		return stdout.trim();
	} catch (error) {
		throw new HttpError(
			502,
			`Obsidian ${command} failed: ${(error as Error).message}`,
		);
	}
};

export const insertNoteContent = (
	command: 'prepend' | 'append',
	path: string,
	content: string,
) => runObsidianCommand(command, [`path=${path}`, `content=${content}`]);
