import { listAccounts } from '../config/accounts.js';
import { configFile } from '../config/paths.js';
import type { Config } from '../config/schema.js';
import { deleteConfig, loadConfig } from '../config/store.js';
import type { Runtime } from '../context.js';
import { CliError } from '../errors.js';
import {
  debugToken,
  exchangeForLongLivedToken,
  getMe,
  getPages,
  type TokenInfo,
} from '../graph/auth.js';
import { DEFAULT_API_VERSION } from '../graph/client.js';
import type { CommandResult } from '../output.js';
import { ALL_SCOPES, featureStatus, type FeatureStatus } from '../scopes.js';
import { epochToIso } from '../time.js';

export interface SetupOptions {
  appId?: string;
  tokenStdin?: boolean;
}

const SETUP_GUIDE = `
meta-cli setup — you need your own Meta app (free, development mode is enough):
  1. developers.facebook.com > My Apps > Create app (type: Business).
  2. App settings > Basic: copy the App ID and App Secret.
  3. Graph API Explorer: select your app, add these permissions and generate a User token:
     ${ALL_SCOPES.join(', ')}
Secrets you type here are not echoed and are stored only in your user config folder.

`;

async function value(
  rt: Runtime,
  current: string | undefined,
  ask: () => Promise<string>,
  missingMessage: string,
): Promise<string> {
  if (current?.trim()) return current.trim();
  if (!rt.ctx.isInteractive) throw new CliError('USAGE_ERROR', missingMessage);
  const answer = await ask();
  if (!answer) throw new CliError('USAGE_ERROR', missingMessage);
  return answer;
}

async function tryLoad(dir: string): Promise<Config | null> {
  try {
    return await loadConfig(dir);
  } catch {
    return null;
  }
}

export async function authSetup(rt: Runtime, options: SetupOptions): Promise<CommandResult> {
  const { ctx } = rt;
  const needsPrompt =
    ctx.isInteractive &&
    !(options.appId ?? ctx.env.META_APP_ID) &&
    !ctx.env.META_APP_SECRET &&
    !options.tokenStdin;
  if (needsPrompt) ctx.io.stderr(SETUP_GUIDE);

  const appId = await value(
    rt,
    options.appId ?? ctx.env.META_APP_ID,
    () => ctx.prompter.ask('App ID: '),
    'Missing App ID. Pass --app-id or set META_APP_ID.',
  );
  if (!/^\d+$/.test(appId)) {
    throw new CliError('USAGE_ERROR', 'The App ID must contain only digits.');
  }
  const appSecret = await value(
    rt,
    ctx.env.META_APP_SECRET,
    () => ctx.prompter.askSecret('App Secret (hidden): '),
    'Missing App Secret. Set META_APP_SECRET (it is never accepted as a command-line argument).',
  );
  rt.redactor.register(appSecret);
  const shortToken = await value(
    rt,
    options.tokenStdin ? await ctx.readStdin() : ctx.env.META_USER_TOKEN,
    () => ctx.prompter.askSecret('User access token (hidden): '),
    'Missing user token. Pipe it with --token-stdin or set META_USER_TOKEN.',
  );
  rt.redactor.register(shortToken);

  const previous = await tryLoad(rt.configDir);
  const apiVersion = rt.apiVersion ?? previous?.apiVersion ?? DEFAULT_API_VERSION;
  const graph = rt.graph({ appSecret, apiVersion });

  const longLived = await exchangeForLongLivedToken(graph, {
    appId,
    appSecret,
    shortToken,
    nowMs: ctx.now().getTime(),
  });
  rt.redactor.register(longLived.accessToken);
  const me = await getMe(graph, longLived.accessToken);
  const pages = await getPages(graph, longLived.accessToken);
  if (pages.length === 0) {
    throw new CliError('NO_PAGES', 'This user has no Facebook Pages the app can access.', {
      hint: 'You need a role on a Page, and the token needs pages_show_list. Instagram must be a Business or Creator account linked to that Page.',
    });
  }

  let info: TokenInfo | null = null;
  try {
    info = await debugToken(graph, { inputToken: longLived.accessToken, appId, appSecret });
  } catch (error) {
    rt.log(`could not read token permissions: ${String(error)}`);
  }
  // debug_token is Meta's source of truth (null = does not expire); the exchange response can
  // disagree with it, so it is only the fallback.
  const expiresAt = info ? info.expiresAt : longLived.expiresAt;

  const ids = new Set(pages.flatMap((p) => [p.id, ...(p.instagram ? [p.instagram.id] : [])]));
  const first = pages[0];
  const fallbackDefault = first?.instagram?.id ?? first?.id ?? null;
  const config: Config = {
    version: 1,
    appId,
    appSecret,
    user: {
      id: me.id,
      name: me.name,
      accessToken: longLived.accessToken,
      expiresAt,
    },
    apiVersion,
    pages,
    defaultAccount:
      previous?.defaultAccount && ids.has(previous.defaultAccount)
        ? previous.defaultAccount
        : fallbackDefault,
    updatedAt: ctx.now().toISOString(),
  };
  const saved = await rt.save(config);

  const permissions = info ? featureStatus(info.scopes) : null;
  const notes: string[] = [];
  if (!saved.ownerOnly) {
    notes.push(
      `Could not restrict ${saved.file} to your user. Check its permissions: it contains your tokens.`,
    );
  }
  if (permissions === null) {
    notes.push('Could not read the token permissions. Run: meta-cli auth status');
  } else {
    notes.push(...missingPermissionWarnings(permissions));
  }

  return {
    data: {
      configFile: saved.file,
      apiVersion,
      user: { id: me.id, name: me.name },
      tokenExpiresAt: epochToIso(expiresAt),
      dataAccessExpiresAt: info ? epochToIso(info.dataAccessExpiresAt) : null,
      accounts: listAccounts(config),
      permissions,
      warnings: notes,
    },
  };
}

function missingPermissionWarnings(permissions: FeatureStatus[]): string[] {
  const blocked = permissions.filter((p) => !p.ready);
  if (blocked.length === 0) return [];
  const missing = [...new Set(blocked.flatMap((p) => p.missing))].sort();
  return [
    `Some features will not work until the token has: ${missing.join(', ')}. ` +
      `Blocked: ${blocked.map((p) => p.feature).join(', ')}. ` +
      'Add the permissions in your app use cases, generate a new token in the Graph API Explorer and run: meta-cli auth setup',
  ];
}

function warnings(info: TokenInfo, now: Date): string[] {
  const out: string[] = [];
  const soon = now.getTime() / 1000 + 7 * 24 * 3600;
  if (info.expiresAt !== null && info.expiresAt < soon) {
    out.push('The user token expires within 7 days. Run: meta-cli auth setup with a new token.');
  }
  if (info.dataAccessExpiresAt !== null && info.dataAccessExpiresAt < soon) {
    out.push(
      'Data access expires within 7 days. Generate a new token and run: meta-cli auth setup.',
    );
  }
  return out;
}

export async function authStatus(rt: Runtime): Promise<CommandResult> {
  const config = await loadConfig(rt.configDir);
  rt.redactor.register(config.appSecret, config.user.accessToken);
  const graph = rt.graph({ appSecret: config.appSecret, apiVersion: config.apiVersion });
  const info = await debugToken(graph, {
    inputToken: config.user.accessToken,
    appId: config.appId,
    appSecret: config.appSecret,
  });
  if (!info.isValid) {
    throw new CliError('TOKEN_EXPIRED', info.error ?? 'The stored user token is no longer valid.', {
      hint: 'Generate a new token in the Graph API Explorer and run: meta-cli auth setup',
    });
  }
  return {
    data: {
      valid: true,
      configFile: configFile(rt.configDir),
      apiVersion: rt.apiVersion ?? config.apiVersion,
      appId: config.appId,
      user: { id: config.user.id, name: config.user.name },
      expiresAt: epochToIso(info.expiresAt),
      dataAccessExpiresAt: epochToIso(info.dataAccessExpiresAt),
      scopes: info.scopes,
      features: featureStatus(info.scopes),
      accounts: listAccounts(config).length,
      warnings: warnings(info, rt.ctx.now()),
    },
  };
}

export async function authLogout(rt: Runtime, options: { yes?: boolean }): Promise<CommandResult> {
  if (!options.yes) {
    if (!rt.ctx.isInteractive) {
      throw new CliError('USAGE_ERROR', 'Refusing to delete credentials without --yes.');
    }
    const ok = await rt.ctx.prompter.confirm('Delete the stored meta-cli credentials?');
    if (!ok) throw new CliError('CANCELLED', 'Nothing was deleted.');
  }
  const removed = await deleteConfig(rt.configDir);
  return {
    data: {
      removed,
      configFile: configFile(rt.configDir),
      note: 'Only the local credentials were deleted. To revoke the app’s access, remove it in your Facebook settings under Business Integrations.',
    },
  };
}
