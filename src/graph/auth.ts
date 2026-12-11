import { CliError } from '../errors.js';
import type { Page } from '../config/schema.js';
import type { GraphClient } from './client.js';

export interface LongLivedToken {
  accessToken: string;
  /** Epoch seconds, or null if Meta did not report an expiry. */
  expiresAt: number | null;
}

interface ExchangeResponse {
  access_token: string;
  token_type?: string;
  expires_in?: number;
}

/** Short-lived user token -> long-lived user token (~60 days). */
export async function exchangeForLongLivedToken(
  graph: GraphClient,
  args: { appId: string; appSecret: string; shortToken: string; nowMs: number },
): Promise<LongLivedToken> {
  let res: ExchangeResponse;
  try {
    res = await graph.get<ExchangeResponse>('oauth/access_token', {
      grant_type: 'fb_exchange_token',
      client_id: args.appId,
      client_secret: args.appSecret,
      fb_exchange_token: args.shortToken,
    });
  } catch (error) {
    if (error instanceof CliError && isAppCredentialError(error)) {
      throw new CliError('INVALID_APP_CREDENTIALS', 'Meta rejected the App ID or App Secret.', {
        ...(error.graph ? { graph: error.graph } : {}),
        hint: 'Copy both from your app at developers.facebook.com > App settings > Basic, then run: meta-cli auth setup',
      });
    }
    if (error instanceof CliError && error.code === 'TOKEN_EXPIRED') {
      throw new CliError('TOKEN_EXPIRED', 'The user token is expired or invalid.', {
        ...(error.graph ? { graph: error.graph } : {}),
        hint: 'Generate a new token in the Graph API Explorer (it lasts about an hour) and run: meta-cli auth setup',
      });
    }
    throw error;
  }
  return {
    accessToken: res.access_token,
    expiresAt: res.expires_in ? Math.floor(args.nowMs / 1000) + res.expires_in : null,
  };
}

function isAppCredentialError(error: CliError): boolean {
  const code = error.graph?.code;
  if (code === 101) return true;
  return /client secret|client_id|application id|invalid app/i.test(error.message);
}

export interface Me {
  id: string;
  name: string | null;
}

export async function getMe(graph: GraphClient, token: string): Promise<Me> {
  const me = await graph.get<{ id: string; name?: string }>('me', { fields: 'id,name' }, token);
  return { id: me.id, name: me.name ?? null };
}

interface RawPage {
  id: string;
  name?: string;
  access_token?: string;
  instagram_business_account?: { id: string; username?: string; name?: string };
}

/** Pages the user has a role on, each with its Page token and linked Instagram account. */
export async function getPages(graph: GraphClient, userToken: string): Promise<Page[]> {
  const raw = await graph.getAll<RawPage>(
    'me/accounts',
    {
      fields: 'id,name,access_token,instagram_business_account{id,username,name}',
      limit: 100,
    },
    userToken,
  );
  return raw
    .filter((p): p is RawPage & { access_token: string } => Boolean(p.access_token))
    .map((p) => ({
      id: p.id,
      name: p.name ?? p.id,
      accessToken: p.access_token,
      instagram: p.instagram_business_account
        ? {
            id: p.instagram_business_account.id,
            username: p.instagram_business_account.username ?? null,
            name: p.instagram_business_account.name ?? null,
          }
        : null,
    }));
}

export interface TokenInfo {
  isValid: boolean;
  appId: string | null;
  userId: string | null;
  type: string | null;
  scopes: string[];
  /** Epoch seconds; null means it does not expire (Meta reports 0). */
  expiresAt: number | null;
  dataAccessExpiresAt: number | null;
  error: string | null;
}

interface RawDebug {
  data?: {
    is_valid?: boolean;
    app_id?: string;
    user_id?: string;
    type?: string;
    scopes?: string[];
    expires_at?: number;
    data_access_expires_at?: number;
    error?: { message?: string };
  };
}

export async function debugToken(
  graph: GraphClient,
  args: { inputToken: string; appId: string; appSecret: string },
): Promise<TokenInfo> {
  const raw = await graph.get<RawDebug>(
    'debug_token',
    { input_token: args.inputToken },
    `${args.appId}|${args.appSecret}`,
  );
  const d = raw.data ?? {};
  const epoch = (value: number | undefined) => (value ? value : null);
  return {
    isValid: d.is_valid === true,
    appId: d.app_id ?? null,
    userId: d.user_id ?? null,
    type: d.type ?? null,
    scopes: d.scopes ?? [],
    expiresAt: epoch(d.expires_at),
    dataAccessExpiresAt: epoch(d.data_access_expires_at),
    error: d.error?.message ?? null,
  };
}
