import { Command, CommanderError, InvalidArgumentError, Option } from 'commander';
import { accountsList, accountsUse } from './commands/accounts.js';
import { authLogout, authSetup, authStatus } from './commands/auth.js';
import { inbox, thread } from './commands/messages.js';
import { createRuntime, defaultContext, type Context, type GlobalOptions } from './context.js';
import { CliError } from './errors.js';
import { writeError, writeResult, type CommandResult } from './output.js';
import { Redactor } from './redact.js';
import type { Runtime } from './context.js';
import { VERSION } from './version.js';

function parseLimit(value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 100) {
    throw new InvalidArgumentError('must be an integer between 1 and 100.');
  }
  return n;
}

function parseApiVersion(value: string): string {
  if (!/^v\d+\.\d+$/.test(value)) throw new InvalidArgumentError('must look like v26.0.');
  return value;
}

const accountOption = () =>
  new Option('-a, --account <id>', 'account id, @username or Page name (default: see accounts)');
const limitOption = () =>
  new Option('-l, --limit <n>', 'items per page, 1-100').argParser(parseLimit).default(20);
const afterOption = () => new Option('--after <cursor>', 'cursor from paging.next');
const platformOption = () =>
  new Option('-p, --platform <platform>', 'default: the account platform').choices([
    'messenger',
    'instagram',
  ]);

type Platform = 'messenger' | 'instagram';

/** Builds the CLI. `state.exitCode` is set by whichever command runs. */
export function buildProgram(ctx: Context, state: { exitCode: number }): Command {
  const program = new Command();
  program
    .name('meta-cli')
    .description(
      'Unofficial CLI for the Meta Graph API: Facebook Page and Instagram messages.\nOutput is JSON on stdout; exit code 0 = ok, 1 = API/auth/network error, 2 = usage error.',
    )
    .version(VERSION, '-v, --version')
    .option('--pretty', 'indent the JSON output')
    .option('--verbose', 'log requests to stderr (secrets are always masked)')
    .addOption(
      new Option('--api-version <version>', 'Graph API version, e.g. v26.0')
        .argParser(parseApiVersion)
        .env('META_GRAPH_API_VERSION'),
    )
    .exitOverride()
    .configureOutput({
      writeOut: (text) => {
        ctx.io.stdout(text);
      },
      writeErr: () => undefined,
      outputError: () => undefined,
    })
    .showHelpAfterError(false);

  // `never[]` lets each handler declare its own argument types (commander passes them in order).
  const run =
    (fn: (rt: Runtime, ...args: never[]) => Promise<CommandResult>) =>
    async (...args: unknown[]) => {
      const command = args.at(-1) as Command;
      const globals = command.optsWithGlobals<GlobalOptions>();
      const rt = createRuntime(ctx, globals);
      const pretty = globals.pretty === true;
      try {
        // commander passes (...arguments, options, command)
        const result = await fn(rt, ...(args.slice(0, -1) as never[]));
        state.exitCode = writeResult(ctx.io, rt.redactor, result, pretty);
      } catch (error) {
        state.exitCode = writeError(ctx.io, rt.redactor, error, pretty);
      }
    };

  const auth = program.command('auth').description('configure credentials');
  auth
    .command('setup')
    .description(
      'store your Meta app credentials and Page tokens (prompts for secrets; non-interactive: META_APP_ID, META_APP_SECRET and META_USER_TOKEN or --token-stdin)',
    )
    .option('--app-id <id>', 'Meta App ID (not secret)')
    .option('--token-stdin', 'read the user access token from stdin')
    .action(
      run((rt, opts: { appId?: string; tokenStdin?: boolean }) =>
        authSetup(rt, {
          ...(opts.appId ? { appId: opts.appId } : {}),
          ...(opts.tokenStdin ? { tokenStdin: true } : {}),
        }),
      ),
    );
  auth
    .command('status')
    .description('check the stored token, its permissions and expiry')
    .action(run((rt) => authStatus(rt)));
  auth
    .command('logout')
    .description('delete the stored credentials')
    .option('-y, --yes', 'do not ask for confirmation')
    .action(run((rt, opts: { yes?: boolean }) => authLogout(rt, { yes: opts.yes === true })));

  const accounts = program.command('accounts').description('Facebook Pages and Instagram accounts');
  accounts
    .command('list', { isDefault: true })
    .description('list configured accounts')
    .action(run((rt) => accountsList(rt)));
  accounts
    .command('use')
    .description('set the default account')
    .argument('<account>', 'account id, @username or Page name')
    .action(run((rt, ref: string) => accountsUse(rt, ref)));

  program
    .command('inbox')
    .description('list conversations (newest first)')
    .addOption(accountOption())
    .addOption(platformOption())
    .addOption(limitOption())
    .addOption(afterOption())
    .action(
      run(
        (
          rt,
          opts: {
            account?: string;
            platform?: Platform;
            limit: number;
            after?: string;
          },
        ) => inbox(rt, opts),
      ),
    );

  program
    .command('thread')
    .description('read the messages of a conversation (newest first) and the reply window')
    .argument('<conversation-id>', 'id from the inbox command')
    .addOption(accountOption())
    .addOption(platformOption())
    .addOption(limitOption())
    .addOption(afterOption())
    .action(
      run(
        (
          rt,
          id: string,
          opts: { account?: string; platform?: Platform; limit: number; after?: string },
        ) => thread(rt, id, opts),
      ),
    );

  return program;
}

const QUIET_EXITS = new Set(['commander.helpDisplayed', 'commander.version', 'commander.help']);

export async function runCli(argv: string[], ctx: Context = defaultContext()): Promise<number> {
  const state = { exitCode: 0 };
  const program = buildProgram(ctx, state);
  try {
    if (argv.length <= 2) {
      program.outputHelp();
      return 0;
    }
    await program.parseAsync(argv);
    return state.exitCode;
  } catch (error) {
    if (error instanceof CommanderError) {
      if (QUIET_EXITS.has(error.code)) return 0;
      const message = error.message.replace(/^error: /, '');
      return writeError(
        ctx.io,
        new Redactor(),
        new CliError('USAGE_ERROR', message, { hint: 'Run: meta-cli --help' }),
        argv.includes('--pretty'),
      );
    }
    throw error;
  }
}
