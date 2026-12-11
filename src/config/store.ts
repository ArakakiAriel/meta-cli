import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { CliError } from '../errors.js';
import { configFile } from './paths.js';
import { restrictToOwner, type OwnerOnlyOptions } from './permissions.js';
import { ConfigSchema, type Config } from './schema.js';

const NOT_CONFIGURED_HINT = 'Run: meta-cli auth setup';

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
}

export async function loadConfig(dir: string): Promise<Config> {
  const file = configFile(dir);
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if (isMissing(error)) {
      throw new CliError('NOT_CONFIGURED', 'meta-cli is not configured yet.', {
        hint: NOT_CONFIGURED_HINT,
      });
    }
    throw error;
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new CliError('INVALID_CONFIG', `Config file is not valid JSON: ${file}`, {
      hint: `Run: meta-cli auth setup (it rewrites the file), or delete ${file}`,
    });
  }

  const parsed = ConfigSchema.safeParse(json);
  if (!parsed.success) {
    const where = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)').join(', ');
    throw new CliError('INVALID_CONFIG', `Config file has invalid fields (${where}): ${file}`, {
      hint: 'Run: meta-cli auth setup',
    });
  }
  return parsed.data;
}

export interface SaveResult {
  file: string;
  /** False when owner-only access could not be applied (see restrictToOwner). */
  ownerOnly: boolean;
}

/**
 * Saves the config. With `security`, the folder and file are restricted to the current user
 * (needed on Windows, where file modes are ignored). Tests omit it to avoid touching ACLs.
 */
export async function saveConfig(
  dir: string,
  config: Config,
  security?: OwnerOnlyOptions,
): Promise<SaveResult> {
  const valid = ConfigSchema.parse(config);
  const file = configFile(dir);
  const tmp = `${file}.${String(process.pid)}.tmp`;
  await mkdir(dir, { recursive: true, mode: 0o700 });
  // Restrict the folder first so the temp file is never readable by others, even briefly.
  const dirOk = security ? await restrictToOwner(dir, 'directory', security) : true;
  // Write then rename so a crash never leaves a half-written config behind.
  await writeFile(tmp, JSON.stringify(valid, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  try {
    await rename(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
  // rename keeps the tmp file's mode, but an existing file may have been created looser.
  await chmod(file, 0o600).catch(() => undefined);
  const fileOk = security ? await restrictToOwner(file, 'file', security) : true;
  return { file, ownerOnly: dirOk && fileOk };
}

export async function deleteConfig(dir: string): Promise<boolean> {
  try {
    await rm(configFile(dir));
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}
