import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Config } from '../src/config/schema.js';
import { saveConfig } from '../src/config/store.js';
import type { Context } from '../src/context.js';
import type { FetchFn } from '../src/graph/client.js';
import type { Prompter } from '../src/prompt.js';
import { runCli } from '../src/program.js';

// Fake credentials in the same shape as real ones, so the redactor treats them as secrets.
export const SECRETS = {
  appSecret: 'appsecret0123456789abcdef',
  shortToken: 'EAAshort' + 'S'.repeat(40),
  longToken: 'EAAlong' + 'L'.repeat(40),
  pageToken: 'EAApage' + 'P'.repeat(40),
  page2Token: 'EAApage2' + 'Q'.repeat(40),
};

export const NOW = new Date('2026-12-10T12:00:00.000Z');

export interface Route {
  method?: string;
  path: string | RegExp;
  status?: number;
  body: unknown;
}

export interface FakeFetch {
  fetch: FetchFn;
  calls: URL[];
}

export function fakeFetch(routes: Route[]): FakeFetch {
  const calls: URL[] = [];
  const fetch: FetchFn = (input) => {
    const url = new URL(input);
    calls.push(url);
    const path = url.pathname.replace(/^\/v\d+\.\d+\//, '');
    const route = routes.find((r) =>
      typeof r.path === 'string' ? r.path === path : r.path.test(path),
    );
    if (!route) {
      return Promise.resolve(
        new Response(JSON.stringify({ error: { message: `no route for ${path}`, code: 100 } }), {
          status: 400,
        }),
      );
    }
    const body =
      typeof route.body === 'function' ? (route.body as (u: URL) => unknown)(url) : route.body;
    return Promise.resolve(new Response(JSON.stringify(body), { status: route.status ?? 200 }));
  };
  return { fetch, calls };
}

export interface Harness {
  ctx: Context;
  dir: string;
  execCalls: string[][];
  stdout: string[];
  stderr: string[];
  run: (...args: string[]) => Promise<{ code: number; json: Record<string, unknown> }>;
  output: () => string;
  cleanup: () => void;
}

export function harness(
  options: {
    fetch?: FetchFn;
    env?: Record<string, string>;
    interactive?: boolean;
    prompter?: Partial<Prompter>;
    stdin?: string;
    platform?: NodeJS.Platform;
    execFails?: boolean;
  } = {},
): Harness {
  const dir = mkdtempSync(join(tmpdir(), 'meta-cli-test-'));
  const stdout: string[] = [];
  const stderr: string[] = [];
  const execCalls: string[][] = [];
  const ctx: Context = {
    io: {
      stdout: (t) => stdout.push(t),
      stderr: (t) => stderr.push(t),
    },
    env: { META_CLI_CONFIG_DIR: dir, ...options.env },
    platform: options.platform ?? 'linux',
    homedir: dir,
    fetch: options.fetch ?? fakeFetch([]).fetch,
    now: () => NOW,
    sleep: () => Promise.resolve(),
    prompter: {
      ask: () => Promise.reject(new Error('unexpected prompt')),
      askSecret: () => Promise.reject(new Error('unexpected prompt')),
      confirm: () => Promise.reject(new Error('unexpected prompt')),
      ...options.prompter,
    },
    readStdin: () => Promise.resolve(options.stdin ?? ''),
    isInteractive: options.interactive ?? false,
    // Never run the real icacls in tests; record what would have run.
    exec: (file, args) => {
      execCalls.push([file, ...args]);
      return options.execFails ? Promise.reject(new Error('icacls failed')) : Promise.resolve();
    },
  };
  return {
    ctx,
    dir,
    execCalls,
    stdout,
    stderr,
    async run(...args) {
      stdout.length = 0;
      const code = await runCli(['node', 'meta-cli', ...args], ctx);
      const last = stdout.at(-1) ?? '{}';
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(last) as Record<string, unknown>;
      } catch {
        // help output is not JSON
      }
      return { code, json };
    },
    output: () => stdout.join('') + stderr.join(''),
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function sampleConfig(overrides: Partial<Config> = {}): Config {
  return {
    version: 1,
    appId: '1234567890',
    appSecret: SECRETS.appSecret,
    user: { id: 'u1', name: 'Test User', accessToken: SECRETS.longToken, expiresAt: 1_790_000_000 },
    apiVersion: 'v26.0',
    pages: [
      {
        id: 'p1',
        name: 'My Shop',
        accessToken: SECRETS.pageToken,
        instagram: { id: 'ig1', username: 'myshop', name: 'My Shop IG' },
      },
      { id: 'p2', name: 'Side Page', accessToken: SECRETS.page2Token, instagram: null },
    ],
    defaultAccount: 'ig1',
    updatedAt: NOW.toISOString(),
    ...overrides,
  };
}

export async function withConfig(h: Harness, config: Config = sampleConfig()): Promise<void> {
  await saveConfig(h.dir, config);
}

export function expectNoSecrets(text: string): void {
  for (const [name, secret] of Object.entries(SECRETS)) {
    if (text.includes(secret)) throw new Error(`secret "${name}" leaked into output`);
  }
}
