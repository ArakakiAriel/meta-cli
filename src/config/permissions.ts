import { execFile } from 'node:child_process';
import { userInfo } from 'node:os';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type ExecFn = (file: string, args: string[]) => Promise<void>;

export interface OwnerOnlyOptions {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  exec?: ExecFn;
}

const runExec: ExecFn = async (file, args) => {
  await execFileAsync(file, args, { windowsHide: true });
};

function windowsUser(env: NodeJS.ProcessEnv): string {
  if (env.USERNAME) return env.USERDOMAIN ? `${env.USERDOMAIN}\\${env.USERNAME}` : env.USERNAME;
  return userInfo().username;
}

/**
 * Makes a path accessible only to the current user.
 * POSIX: handled by the 0700/0600 modes used when creating files, so nothing to do here.
 * Windows: file modes are ignored and files inherit the parent folder's ACL (which may include
 * other users or groups), so inheritance is removed and only the current user is granted access.
 * Returns false when it could not be applied.
 */
export async function restrictToOwner(
  path: string,
  kind: 'file' | 'directory',
  options: OwnerOnlyOptions,
): Promise<boolean> {
  if (options.platform !== 'win32') return true;
  const user = windowsUser(options.env);
  // (OI)(CI): files and subfolders created later inherit the same single-user access.
  const grant = kind === 'directory' ? `${user}:(OI)(CI)F` : `${user}:F`;
  try {
    await (options.exec ?? runExec)('icacls', [path, '/inheritance:r', '/grant:r', grant]);
    return true;
  } catch {
    return false;
  }
}
