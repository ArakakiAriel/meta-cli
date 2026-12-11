import { userInfo } from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { restrictToOwner, type ExecFn } from '../src/config/permissions.js';

describe('restrictToOwner', () => {
  it('is a no-op outside Windows', async () => {
    const exec = vi.fn<ExecFn>(() => Promise.resolve());
    expect(await restrictToOwner('/x', 'file', { platform: 'linux', env: {}, exec })).toBe(true);
    expect(exec).not.toHaveBeenCalled();
  });

  it('grants only the current user, with inheritance for folders', async () => {
    const exec = vi.fn<ExecFn>(() => Promise.resolve());
    const env = { USERDOMAIN: 'PC', USERNAME: 'me' };
    await restrictToOwner('C:\\cfg', 'directory', { platform: 'win32', env, exec });
    await restrictToOwner('C:\\cfg\\config.json', 'file', { platform: 'win32', env, exec });
    expect(exec.mock.calls).toEqual([
      ['icacls', ['C:\\cfg', '/inheritance:r', '/grant:r', 'PC\\me:(OI)(CI)F']],
      ['icacls', ['C:\\cfg\\config.json', '/inheritance:r', '/grant:r', 'PC\\me:F']],
    ]);
  });

  it('works without a domain and falls back to the OS user name', async () => {
    const exec = vi.fn<ExecFn>(() => Promise.resolve());
    await restrictToOwner('f', 'file', { platform: 'win32', env: { USERNAME: 'me' }, exec });
    await restrictToOwner('f', 'file', { platform: 'win32', env: {}, exec });
    expect(exec.mock.calls[0]?.[1].at(-1)).toBe('me:F');
    expect(exec.mock.calls[1]?.[1].at(-1)).toBe(`${userInfo().username}:F`);
  });

  it('reports failure instead of throwing', async () => {
    const exec: ExecFn = () => Promise.reject(new Error('denied'));
    expect(await restrictToOwner('f', 'file', { platform: 'win32', env: {}, exec })).toBe(false);
  });

  it.runIf(process.platform === 'win32')('really restricts a file on Windows', async () => {
    const fs = await import('node:fs');
    const { execFileSync } = await import('node:child_process');
    const path = await import('node:path');
    const os = await import('node:os');
    const { mkdtempSync, writeFileSync, rmSync } = fs;
    const join = path.join.bind(path);
    const tmpdir = os.tmpdir.bind(os);
    const dir = mkdtempSync(join(tmpdir(), 'meta-cli-acl-'));
    const file = join(dir, 'secret.json');
    writeFileSync(file, '{}');
    try {
      expect(await restrictToOwner(file, 'file', { platform: 'win32', env: process.env })).toBe(
        true,
      );
      const acl = execFileSync('icacls', [file], { encoding: 'utf8' });
      const entries = acl
        .split(/\r?\n/)
        .map((line) => line.replace(file, '').trim())
        .filter((line) => line.includes(':('));
      expect(entries).toHaveLength(1);
      expect(entries[0]).toContain(process.env.USERNAME ?? '');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
