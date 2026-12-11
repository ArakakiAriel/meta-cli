import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { configFile } from '../src/config/paths.js';
import { loadConfig } from '../src/config/store.js';
import {
  expectNoSecrets,
  fakeFetch,
  harness,
  NOW,
  sampleConfig,
  SECRETS,
  withConfig,
  type Harness,
  type Route,
} from './helpers.js';

const ALL_GRANTED = [
  'pages_show_list',
  'pages_manage_metadata',
  'pages_messaging',
  'pages_read_engagement',
  'pages_manage_posts',
  'instagram_basic',
  'instagram_manage_messages',
  'instagram_content_publish',
  'pages_read_user_content',
  'pages_manage_engagement',
  'instagram_manage_comments',
];

function setupRoutes(overrides: Partial<Record<string, Route>> = {}): Route[] {
  const base: Record<string, Route> = {
    exchange: {
      path: 'oauth/access_token',
      body: { access_token: SECRETS.longToken, token_type: 'bearer', expires_in: 5_184_000 },
    },
    me: { path: 'me', body: { id: 'u1', name: 'Test User' } },
    accounts: {
      path: 'me/accounts',
      body: {
        data: [
          {
            id: 'p1',
            name: 'My Shop',
            access_token: SECRETS.pageToken,
            instagram_business_account: { id: 'ig1', username: 'myshop', name: 'My Shop IG' },
          },
          { id: 'p2', name: 'Side Page', access_token: SECRETS.page2Token },
          { id: 'p3', name: 'No token page' },
        ],
      },
    },
    debug: {
      path: 'debug_token',
      body: {
        data: {
          is_valid: true,
          app_id: '1234567890',
          user_id: 'u1',
          type: 'USER',
          scopes: ALL_GRANTED,
          expires_at: Math.floor(NOW.getTime() / 1000) + 5_184_000,
          data_access_expires_at: Math.floor(NOW.getTime() / 1000) + 7_776_000,
        },
      },
    },
  };
  return Object.values({ ...base, ...overrides }).filter((r): r is Route => r !== undefined);
}

const ENV = {
  META_APP_ID: '1234567890',
  META_APP_SECRET: SECRETS.appSecret,
  META_USER_TOKEN: SECRETS.shortToken,
};

describe('auth setup', () => {
  let h: Harness;
  afterEach(() => {
    h.cleanup();
  });

  it('exchanges the token, stores Pages with Instagram and reports permissions', async () => {
    const f = fakeFetch(setupRoutes());
    h = harness({ fetch: f.fetch, env: ENV });
    const { code, json } = await h.run('auth', 'setup');

    expect(code).toBe(0);
    const data = json.data as Record<string, unknown>;
    expect(data.tokenExpiresAt).toBe('2027-02-08T12:00:00.000Z');
    expect((data.accounts as { id: string }[]).map((a) => a.id)).toEqual(['p1', 'ig1', 'p2']);
    expect((data.permissions as { ready: boolean }[]).every((p) => p.ready)).toBe(true);

    const exchange = f.calls.find((u) => u.pathname.endsWith('oauth/access_token'));
    expect(exchange?.searchParams.get('grant_type')).toBe('fb_exchange_token');
    expect(exchange?.searchParams.get('fb_exchange_token')).toBe(SECRETS.shortToken);

    const config = await loadConfig(h.dir);
    expect(config.user.accessToken).toBe(SECRETS.longToken);
    expect(config.pages.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(config.defaultAccount).toBe('ig1');
    expect(config.apiVersion).toBe('v26.0');
    expectNoSecrets(h.output());
  });

  it('reads the token from stdin and keeps a still-valid default account', async () => {
    h = harness({
      fetch: fakeFetch(setupRoutes()).fetch,
      env: { META_APP_SECRET: SECRETS.appSecret },
      stdin: SECRETS.shortToken + '\n',
    });
    await withConfig(h, sampleConfig({ defaultAccount: 'p2', apiVersion: 'v25.0' }));
    const { code } = await h.run('auth', 'setup', '--app-id', '1234567890', '--token-stdin');
    expect(code).toBe(0);
    const config = await loadConfig(h.dir);
    expect(config.defaultAccount).toBe('p2');
    expect(config.apiVersion).toBe('v25.0');
  });

  it('prompts for everything when interactive, hiding secrets', async () => {
    const asked: string[] = [];
    h = harness({
      fetch: fakeFetch(setupRoutes()).fetch,
      interactive: true,
      prompter: {
        ask: (q) => {
          asked.push(`ask:${q}`);
          return Promise.resolve('1234567890');
        },
        askSecret: (q) => {
          asked.push(`secret:${q}`);
          return Promise.resolve(
            q.startsWith('App Secret') ? SECRETS.appSecret : SECRETS.shortToken,
          );
        },
      },
    });
    const { code } = await h.run('auth', 'setup');
    expect(code).toBe(0);
    expect(asked).toEqual([
      'ask:App ID: ',
      'secret:App Secret (hidden): ',
      'secret:User access token (hidden): ',
    ]);
    expect(h.stderr.join('')).toContain('pages_messaging');
    expectNoSecrets(h.output());
  });

  it('fails with a usage error when not interactive and values are missing', async () => {
    h = harness({ env: { META_APP_ID: '123' } });
    const { code, json } = await h.run('auth', 'setup');
    expect(code).toBe(2);
    expect(json.error).toMatchObject({ code: 'USAGE_ERROR' });
    expect((json.error as { message: string }).message).toContain('META_APP_SECRET');
  });

  it('rejects empty interactive answers', async () => {
    h = harness({ interactive: true, prompter: { ask: () => Promise.resolve('') } });
    const { code } = await h.run('auth', 'setup');
    expect(code).toBe(2);
  });

  it('rejects a non-numeric App ID', async () => {
    h = harness({ env: { ...ENV, META_APP_ID: 'abc' } });
    const { code, json } = await h.run('auth', 'setup');
    expect(code).toBe(2);
    expect(json.error).toMatchObject({ code: 'USAGE_ERROR' });
  });

  it('maps a wrong App Secret to INVALID_APP_CREDENTIALS and saves nothing', async () => {
    const routes = setupRoutes({
      exchange: {
        path: 'oauth/access_token',
        status: 400,
        body: {
          error: { code: 1, type: 'OAuthException', message: 'Error validating client secret.' },
        },
      },
    });
    h = harness({ fetch: fakeFetch(routes).fetch, env: ENV });
    const { code, json } = await h.run('auth', 'setup');
    expect(code).toBe(1);
    expect(json.error).toMatchObject({ code: 'INVALID_APP_CREDENTIALS' });
    expect(existsSync(configFile(h.dir))).toBe(false);
  });

  it('explains an expired short-lived token', async () => {
    const routes = setupRoutes({
      exchange: {
        path: 'oauth/access_token',
        status: 400,
        body: { error: { code: 190, message: 'Session has expired' } },
      },
    });
    h = harness({ fetch: fakeFetch(routes).fetch, env: ENV });
    const { json } = await h.run('auth', 'setup');
    expect(json.error).toMatchObject({ code: 'TOKEN_EXPIRED' });
    expect((json.error as { hint: string }).hint).toContain('Graph API Explorer');
  });

  it('passes other exchange errors through', async () => {
    const routes = setupRoutes({
      exchange: { path: 'oauth/access_token', status: 500, body: { error: { code: 2 } } },
    });
    h = harness({ fetch: fakeFetch(routes).fetch, env: ENV });
    const { json } = await h.run('auth', 'setup');
    expect(json.error).toMatchObject({ code: 'GRAPH_ERROR' });
  });

  it('fails with NO_PAGES when the user has no Pages', async () => {
    const routes = setupRoutes({ accounts: { path: 'me/accounts', body: { data: [] } } });
    h = harness({ fetch: fakeFetch(routes).fetch, env: ENV });
    const { json } = await h.run('auth', 'setup');
    expect(json.error).toMatchObject({ code: 'NO_PAGES' });
    expect(existsSync(configFile(h.dir))).toBe(false);
  });

  it('still saves when the permission check fails', async () => {
    const routes = setupRoutes({
      debug: { path: 'debug_token', status: 500, body: { error: { code: 2 } } },
    });
    h = harness({ fetch: fakeFetch(routes).fetch, env: ENV });
    const { code, json } = await h.run('auth', 'setup');
    expect(code).toBe(0);
    const data = json.data as { permissions: unknown; warnings: string[]; tokenExpiresAt: string };
    expect(data.permissions).toBeNull();
    expect(data.warnings).toEqual([
      'Could not read the token permissions. Run: meta-cli auth status',
    ]);
    // Falls back to the expiry from the token exchange.
    expect(data.tokenExpiresAt).toBe('2027-02-08T12:00:00.000Z');
  });

  it('prefers debug_token expiry over the exchange response', async () => {
    const routes = setupRoutes({
      debug: {
        path: 'debug_token',
        body: { data: { is_valid: true, scopes: ALL_GRANTED, expires_at: 0 } },
      },
    });
    h = harness({ fetch: fakeFetch(routes).fetch, env: ENV });
    const { json } = await h.run('auth', 'setup');
    expect((json.data as { tokenExpiresAt: unknown }).tokenExpiresAt).toBeNull();
    expect((await loadConfig(h.dir)).user.expiresAt).toBeNull();
  });

  it('stores a null expiry when neither response has one', async () => {
    const routes = setupRoutes({
      exchange: { path: 'oauth/access_token', body: { access_token: SECRETS.longToken } },
      debug: { path: 'debug_token', status: 500, body: { error: { code: 2 } } },
    });
    h = harness({ fetch: fakeFetch(routes).fetch, env: ENV });
    await h.run('auth', 'setup');
    expect((await loadConfig(h.dir)).user.expiresAt).toBeNull();
  });

  it('warns about missing permissions and what they block', async () => {
    const routes = setupRoutes({
      debug: {
        path: 'debug_token',
        body: {
          data: {
            is_valid: true,
            scopes: ALL_GRANTED.filter((s) => s !== 'instagram_manage_messages'),
          },
        },
      },
    });
    h = harness({ fetch: fakeFetch(routes).fetch, env: ENV });
    const { code, json } = await h.run('auth', 'setup');
    expect(code).toBe(0);
    const warnings = (json.data as { warnings: string[] }).warnings;
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('instagram_manage_messages');
    expect(warnings[0]).toContain('instagram.read, instagram.reply');
  });

  it('has no warnings when everything is granted', async () => {
    h = harness({ fetch: fakeFetch(setupRoutes()).fetch, env: ENV });
    const { json } = await h.run('auth', 'setup');
    expect((json.data as { warnings: string[] }).warnings).toEqual([]);
    expect((json.data as { dataAccessExpiresAt: string }).dataAccessExpiresAt).toBe(
      '2027-03-10T12:00:00.000Z',
    );
  });

  it('restricts the config to the current user on Windows', async () => {
    h = harness({
      fetch: fakeFetch(setupRoutes()).fetch,
      env: { ...ENV, USERDOMAIN: 'PC', USERNAME: 'me' },
      platform: 'win32',
    });
    const { code } = await h.run('auth', 'setup');
    expect(code).toBe(0);
    expect(h.execCalls).toEqual([
      ['icacls', h.dir, '/inheritance:r', '/grant:r', 'PC\\me:(OI)(CI)F'],
      ['icacls', configFile(h.dir), '/inheritance:r', '/grant:r', 'PC\\me:F'],
    ]);
  });

  it('warns when the config could not be restricted', async () => {
    h = harness({
      fetch: fakeFetch(setupRoutes()).fetch,
      env: ENV,
      platform: 'win32',
      execFails: true,
    });
    const { code, json } = await h.run('auth', 'setup');
    expect(code).toBe(0);
    expect((json.data as { warnings: string[] }).warnings[0]).toContain('Could not restrict');
  });

  it('does not call icacls outside Windows', async () => {
    h = harness({ fetch: fakeFetch(setupRoutes()).fetch, env: ENV, platform: 'darwin' });
    await h.run('auth', 'setup');
    expect(h.execCalls).toEqual([]);
  });
});

describe('auth status', () => {
  let h: Harness;
  afterEach(() => {
    h.cleanup();
  });

  it('reports scopes, features and expiry without leaking secrets', async () => {
    const f = fakeFetch(setupRoutes());
    h = harness({ fetch: f.fetch });
    await withConfig(h);
    const { code, json } = await h.run('auth', 'status', '--verbose');
    expect(code).toBe(0);
    const data = json.data as Record<string, unknown>;
    expect(data.valid).toBe(true);
    expect(data.warnings).toEqual([]);
    expect(data.accounts).toBe(3);
    const debug = f.calls[0];
    expect(debug?.searchParams.get('input_token')).toBe(SECRETS.longToken);
    expect(debug?.searchParams.get('access_token')).toBe(`1234567890|${SECRETS.appSecret}`);
    expectNoSecrets(h.output());
  });

  it('lists missing permissions per feature', async () => {
    const routes = setupRoutes({
      debug: {
        path: 'debug_token',
        body: { data: { is_valid: true, scopes: ['pages_show_list', 'pages_messaging'] } },
      },
    });
    h = harness({ fetch: fakeFetch(routes).fetch });
    await withConfig(h);
    const { json } = await h.run('auth', 'status');
    const features = (json.data as { features: { feature: string; missing: string[] }[] }).features;
    expect(features.find((f) => f.feature === 'instagram.read')?.missing).toEqual([
      'pages_manage_metadata',
      'instagram_basic',
      'instagram_manage_messages',
    ]);
    expect((json.data as { expiresAt: unknown }).expiresAt).toBeNull();
  });

  it('warns when the token or data access expire within 7 days', async () => {
    const soon = Math.floor(NOW.getTime() / 1000) + 3600;
    const routes = setupRoutes({
      debug: {
        path: 'debug_token',
        body: {
          data: { is_valid: true, scopes: [], expires_at: soon, data_access_expires_at: soon },
        },
      },
    });
    h = harness({ fetch: fakeFetch(routes).fetch });
    await withConfig(h);
    const { json } = await h.run('auth', 'status');
    expect((json.data as { warnings: string[] }).warnings).toHaveLength(2);
  });

  it('fails with TOKEN_EXPIRED when the token is invalid', async () => {
    const routes = setupRoutes({
      debug: {
        path: 'debug_token',
        body: { data: { is_valid: false, error: { message: 'Session has expired' } } },
      },
    });
    h = harness({ fetch: fakeFetch(routes).fetch });
    await withConfig(h);
    const { code, json } = await h.run('auth', 'status');
    expect(code).toBe(1);
    expect(json.error).toMatchObject({ code: 'TOKEN_EXPIRED', message: 'Session has expired' });
  });

  it('uses a generic message when Meta gives no reason', async () => {
    const routes = setupRoutes({ debug: { path: 'debug_token', body: {} } });
    h = harness({ fetch: fakeFetch(routes).fetch });
    await withConfig(h);
    const { json } = await h.run('auth', 'status');
    expect(json.error).toMatchObject({ code: 'TOKEN_EXPIRED' });
  });

  it('fails with NOT_CONFIGURED before setup', async () => {
    h = harness();
    const { code, json } = await h.run('auth', 'status');
    expect(code).toBe(1);
    expect(json.error).toMatchObject({ code: 'NOT_CONFIGURED' });
  });
});

describe('auth logout', () => {
  let h: Harness;
  afterEach(() => {
    h.cleanup();
  });

  it('deletes with --yes', async () => {
    h = harness();
    await withConfig(h);
    const { code, json } = await h.run('auth', 'logout', '--yes');
    expect(code).toBe(0);
    expect((json.data as { removed: boolean }).removed).toBe(true);
    expect(existsSync(configFile(h.dir))).toBe(false);
  });

  it('refuses without --yes when not interactive', async () => {
    h = harness();
    await withConfig(h);
    const { code } = await h.run('auth', 'logout');
    expect(code).toBe(2);
    expect(existsSync(configFile(h.dir))).toBe(true);
  });

  it('asks for confirmation when interactive', async () => {
    h = harness({ interactive: true, prompter: { confirm: () => Promise.resolve(false) } });
    await withConfig(h);
    const declined = await h.run('auth', 'logout');
    expect(declined.json.error).toMatchObject({ code: 'CANCELLED' });
    expect(existsSync(configFile(h.dir))).toBe(true);

    h.ctx.prompter.confirm = () => Promise.resolve(true);
    const accepted = await h.run('auth', 'logout');
    expect(accepted.code).toBe(0);
  });
});
