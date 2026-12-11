import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { CliError } from './errors.js';

export interface Prompter {
  ask(question: string): Promise<string>;
  /** Input is not echoed. */
  askSecret(question: string): Promise<string>;
  confirm(question: string): Promise<boolean>;
}

/**
 * Prompts are written to stderr so stdout only ever carries the JSON result.
 */
export function createTerminalPrompter(
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stderr,
): Prompter {
  async function read(question: string, secret: boolean): Promise<string> {
    let muted = false;
    const sink = new Writable({
      write(chunk: Buffer | string, _encoding, callback) {
        if (!muted) output.write(chunk);
        callback();
      },
    });
    const rl = createInterface({ input, output: sink, terminal: true });
    const controller = new AbortController();
    // Ctrl+C, or the input closing (Ctrl+D, empty pipe), cancels instead of hanging forever.
    rl.on('SIGINT', () => {
      controller.abort();
    });
    rl.once('close', () => {
      controller.abort();
    });
    try {
      const pending = rl.question(question, { signal: controller.signal });
      muted = secret;
      const answer = await pending;
      if (secret) output.write('\n');
      return answer.trim();
    } catch {
      output.write('\n');
      throw new CliError('CANCELLED', 'Cancelled by the user.');
    } finally {
      rl.close();
    }
  }

  return {
    ask: (question) => read(question, false),
    askSecret: (question) => read(question, true),
    async confirm(question) {
      const answer = await read(`${question} [y/N] `, false);
      return /^y(es)?$/i.test(answer);
    },
  };
}

export async function readAllStdin(input: NodeJS.ReadableStream = process.stdin): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of input) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}
