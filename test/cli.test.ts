import { afterEach, describe, expect, it } from 'vitest';
import { CliError, toCliError } from '../src/errors.js';
import { writeError, writeResult } from '../src/output.js';
import { Redactor } from '../src/redact.js';
import { VERSION } from '../src/version.js';
import { fakeFetch, harness, SECRETS, withConfig, type Harness } from './helpers.js';

describe('cli', () => {
  let h: Harness;
  afterEach(() => {
    h.cleanup();
  });

  it('prints help with no arguments and for --help', async () => {
    h = harness();
    expect((await h.run()).code).toBe(0);
    expect(h.stdout.join('')).toContain('Usage: meta-cli');
    expect((await h.run('inbox', '--help')).code).toBe(0);
    expect(h.stdout.join('')).toContain('--account');
  });

  it('prints the version', async () => {
    h = harness();
    expect((await h.run('--version')).code).toBe(0);
    expect(h.stdout.join('')).toContain(VERSION);
  });

  it('turns unknown commands and options into JSON usage errors', async () => {
    h = harness();
    const unknown = await h.run('nope');
    expect(unknown.code).toBe(2);
    expect(unknown.json.error).toMatchObject({ code: 'USAGE_ERROR', hint: 'Run: meta-cli --help' });

    const pretty = await h.run('--pretty', 'nope');
    expect(pretty.code).toBe(2);
    expect(h.stdout.at(-1)).toContain('\n  "ok": false');
  });

  it('never accepts secrets as arguments', async () => {
    h = harness();
    for (const flag of ['--app-secret', '--token', '--access-token']) {
      const { code, json } = await h.run('auth', 'setup', flag, SECRETS.shortToken);
      expect(code).toBe(2);
      expect(JSON.stringify(json)).not.toContain(SECRETS.shortToken);
    }
  });

  it('validates --api-version and uses it for requests', async () => {
    h = harness();
    expect((await h.run('--api-version', '26', 'accounts')).code).toBe(2);

    const f = fakeFetch([{ path: 'p1/conversations', body: { data: [] } }]);
    h.cleanup();
    h = harness({ fetch: f.fetch });
    await withConfig(h);
    await h.run('--api-version', 'v27.0', 'inbox');
    expect(f.calls[0]?.pathname).toBe('/v27.0/p1/conversations');
  });

  it('reads the API version from META_GRAPH_API_VERSION', async () => {
    const f = fakeFetch([{ path: 'p1/conversations', body: { data: [] } }]);
    h = harness({ fetch: f.fetch, env: { META_GRAPH_API_VERSION: 'v24.0' } });
    await withConfig(h);
    await h.run('inbox');
    expect(f.calls[0]?.pathname).toBe('/v24.0/p1/conversations');
  });

  it('logs to stderr only with --verbose, always masked', async () => {
    const f = fakeFetch([{ path: 'p1/conversations', body: { data: [] } }]);
    h = harness({ fetch: f.fetch });
    await withConfig(h);
    await h.run('inbox');
    expect(h.stderr).toEqual([]);
    await h.run('--verbose', 'inbox');
    const log = h.stderr.join('');
    expect(log).toContain('[meta-cli] GET https://graph.facebook.com/v26.0/p1/conversations');
    expect(log).not.toContain(SECRETS.pageToken);
    expect(log).not.toContain(SECRETS.appSecret);
  });
});

describe('output and errors', () => {
  it('wraps results in an ok envelope', () => {
    const out: string[] = [];
    const io = { stdout: (t: string) => out.push(t), stderr: () => undefined };
    expect(writeResult(io, new Redactor(), { data: { a: 1 } }, false)).toBe(0);
    expect(out[0]).toBe('{"ok":true,"data":{"a":1}}\n');
  });

  it('turns unexpected errors into INTERNAL_ERROR with exit code 1', () => {
    const out: string[] = [];
    const io = { stdout: (t: string) => out.push(t), stderr: () => undefined };
    expect(writeError(io, new Redactor(), new Error('boom'), false)).toBe(1);
    expect(JSON.parse(out[0] ?? '')).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL_ERROR', message: 'boom' },
    });
    expect(toCliError('text').message).toBe('text');
  });

  it('uses exit code 2 only for usage problems', () => {
    expect(new CliError('USAGE_ERROR', 'x').exitCode).toBe(2);
    expect(new CliError('UNKNOWN_ACCOUNT', 'x').exitCode).toBe(2);
    expect(new CliError('TOKEN_EXPIRED', 'x').exitCode).toBe(1);
  });
});
