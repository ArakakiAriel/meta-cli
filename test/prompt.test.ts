import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createRuntime, defaultContext } from '../src/context.js';
import { createTerminalPrompter, readAllStdin } from '../src/prompt.js';

function streams() {
  const input = new PassThrough();
  const output = new PassThrough();
  let written = '';
  output.on('data', (chunk: Buffer) => {
    written += chunk.toString();
  });
  return { input, output, written: () => written };
}

describe('terminal prompter', () => {
  it('asks a visible question', async () => {
    const s = streams();
    const prompter = createTerminalPrompter(s.input, s.output);
    const answer = prompter.ask('App ID: ');
    s.input.write('  12345  \n');
    expect(await answer).toBe('12345');
    expect(s.written()).toContain('App ID: ');
  });

  it('does not echo secrets', async () => {
    const s = streams();
    const prompter = createTerminalPrompter(s.input, s.output);
    const answer = prompter.askSecret('Secret: ');
    s.input.write('EAAverysecretvalue\n');
    expect(await answer).toBe('EAAverysecretvalue');
    expect(s.written()).toContain('Secret: ');
    expect(s.written()).not.toContain('verysecret');
  });

  it('confirms only on yes', async () => {
    const s = streams();
    const prompter = createTerminalPrompter(s.input, s.output);
    const yes = prompter.confirm('Delete?');
    s.input.write('y\n');
    expect(await yes).toBe(true);
    const no = prompter.confirm('Delete?');
    s.input.write('\n');
    expect(await no).toBe(false);
  });

  it('turns Ctrl+C or closed input into CANCELLED', async () => {
    const s = streams();
    const prompter = createTerminalPrompter(s.input, s.output);
    const answer = prompter.ask('App ID: ');
    s.input.end();
    await expect(answer).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('reads all of stdin', async () => {
    const input = new PassThrough();
    const result = readAllStdin(input);
    input.write('EAAtoken');
    input.end(Buffer.from('rest\n'));
    expect(await result).toBe('EAAtokenrest');
  });
});

describe('default context', () => {
  it('wires the real process and builds a runtime', () => {
    const ctx = defaultContext();
    expect(ctx.env).toBe(process.env);
    expect(ctx.now()).toBeInstanceOf(Date);
    const rt = createRuntime(ctx, { apiVersion: 'v26.0' });
    expect(rt.graph().version).toBe('v26.0');
    expect(rt.apiVersion).toBe('v26.0');
  });
});
