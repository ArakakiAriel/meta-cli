import { homedir } from 'node:os';
import { configDir } from './config/paths.js';
import type { ExecFn } from './config/permissions.js';
import type { Config } from './config/schema.js';
import { saveConfig, type SaveResult } from './config/store.js';
import { GraphClient, type FetchFn } from './graph/client.js';
import type { Io } from './output.js';
import { createTerminalPrompter, readAllStdin, type Prompter } from './prompt.js';
import { Redactor } from './redact.js';

/** Everything a command touches in the outside world, injectable for tests. */
export interface Context {
  io: Io;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  homedir: string;
  fetch: FetchFn;
  now: () => Date;
  sleep?: (ms: number) => Promise<void>;
  prompter: Prompter;
  readStdin: () => Promise<string>;
  /** True when a human can answer prompts. */
  isInteractive: boolean;
  /** Runs external programs (icacls on Windows). Defaults to child_process.execFile. */
  exec?: ExecFn;
}

export interface GlobalOptions {
  pretty?: boolean;
  verbose?: boolean;
  apiVersion?: string;
}

/** Per-invocation state built from the context and the global flags. */
export interface Runtime {
  ctx: Context;
  redactor: Redactor;
  configDir: string;
  apiVersion: string | undefined;
  log: (message: string) => void;
  graph: (options?: { appSecret?: string; apiVersion?: string }) => GraphClient;
  /** Saves the config restricted to the current user. */
  save: (config: Config) => Promise<SaveResult>;
}

export function defaultContext(): Context {
  return {
    io: {
      stdout: (text) => process.stdout.write(text),
      stderr: (text) => process.stderr.write(text),
    },
    env: process.env,
    platform: process.platform,
    homedir: homedir(),
    fetch: (input, init) => fetch(input, init),
    now: () => new Date(),
    prompter: createTerminalPrompter(),
    readStdin: () => readAllStdin(),
    isInteractive: process.stdin.isTTY && process.stderr.isTTY,
  };
}

export function createRuntime(ctx: Context, options: GlobalOptions): Runtime {
  const redactor = new Redactor();
  const log = (message: string) => {
    if (options.verbose) ctx.io.stderr(`[meta-cli] ${redactor.string(message)}\n`);
  };
  const flagVersion = options.apiVersion ?? ctx.env.META_GRAPH_API_VERSION;
  const dir = configDir(ctx);
  return {
    ctx,
    redactor,
    configDir: dir,
    save: (config) =>
      saveConfig(dir, config, {
        platform: ctx.platform,
        env: ctx.env,
        ...(ctx.exec ? { exec: ctx.exec } : {}),
      }),
    apiVersion: flagVersion,
    log,
    graph: (graphOptions = {}) => {
      const apiVersion = flagVersion ?? graphOptions.apiVersion;
      return new GraphClient({
        fetch: ctx.fetch,
        redactor,
        log,
        ...(apiVersion ? { apiVersion } : {}),
        ...(graphOptions.appSecret ? { appSecret: graphOptions.appSecret } : {}),
        ...(ctx.sleep ? { sleep: ctx.sleep } : {}),
      });
    },
  };
}
