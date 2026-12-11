import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { CliError } from '../src/errors.js';
import { DEFAULT_API_VERSION, GraphClient, type FetchFn } from '../src/graph/client.js';
import { mapGraphError } from '../src/graph/errors.js';
import { appSecretProof } from '../src/graph/proof.js';
import { Redactor } from '../src/redact.js';
import { fakeFetch, SECRETS } from './helpers.js';

function client(fetch: FetchFn, extra: Partial<ConstructorParameters<typeof GraphClient>[0]> = {}) {
  return new GraphClient({
    fetch,
    redactor: new Redactor(),
    appSecret: SECRETS.appSecret,
    sleep: () => Promise.resolve(),
    ...extra,
  });
}

describe('appSecretProof', () => {
  it('is the hex HMAC-SHA256 of the token keyed with the app secret', () => {
    const expected = createHmac('sha256', 'secret').update('token').digest('hex');
    expect(appSecretProof('token', 'secret')).toBe(expected);
  });
});

describe('GraphClient', () => {
  it('builds versioned URLs with token and proof, skipping undefined params', async () => {
    const f = fakeFetch([{ path: 'me', body: { id: '1' } }]);
    await client(f.fetch).get('me', { fields: 'id', after: undefined }, SECRETS.pageToken);
    const url = f.calls[0];
    expect(url?.pathname).toBe(`/${DEFAULT_API_VERSION}/me`);
    expect(url?.searchParams.get('fields')).toBe('id');
    expect(url?.searchParams.has('after')).toBe(false);
    expect(url?.searchParams.get('access_token')).toBe(SECRETS.pageToken);
    expect(url?.searchParams.get('appsecret_proof')).toBe(
      appSecretProof(SECRETS.pageToken, SECRETS.appSecret),
    );
  });

  it('honours a custom API version and omits proof without an app secret', async () => {
    const f = fakeFetch([{ path: 'me', body: {} }]);
    const c = new GraphClient({ fetch: f.fetch, redactor: new Redactor(), apiVersion: 'v25.0' });
    expect(c.version).toBe('v25.0');
    await c.get('/me', {}, 'tok');
    expect(f.calls[0]?.pathname).toBe('/v25.0/me');
    expect(f.calls[0]?.searchParams.has('appsecret_proof')).toBe(false);
  });

  it('returns the next cursor only when Meta reports a next page', async () => {
    const f = fakeFetch([
      { path: 'a', body: { data: [1], paging: { cursors: { after: 'C1' }, next: 'https://x' } } },
      { path: 'b', body: { data: [2], paging: { cursors: { after: 'C2' } } } },
      { path: 'c', body: {} },
    ]);
    const c = client(f.fetch);
    expect(await c.getPage('a', {}, 't')).toEqual({ data: [1], next: 'C1' });
    expect(await c.getPage('b', {}, 't')).toEqual({ data: [2], next: null });
    expect(await c.getPage('c', {}, 't')).toEqual({ data: [], next: null });
  });

  it('follows cursors in getAll and stops at maxItems', async () => {
    const fetch: FetchFn = (input) => {
      const after = new URL(input).searchParams.get('after');
      const n = after ? Number(after) : 0;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: [n, n + 1],
            paging: { cursors: { after: String(n + 2) }, next: n < 4 ? 'more' : undefined },
          }),
        ),
      );
    };
    expect(await client(fetch).getAll<number>('x', {}, 't')).toEqual([0, 1, 2, 3, 4, 5]);
    expect(await client(fetch).getAll<number>('x', {}, 't', 3)).toEqual([0, 1, 2]);
  });

  it('retries once on rate limit, then succeeds', async () => {
    let calls = 0;
    const fetch: FetchFn = () => {
      calls++;
      return Promise.resolve(
        calls === 1
          ? new Response(JSON.stringify({ error: { code: 4, message: 'slow down' } }), {
              status: 400,
            })
          : new Response(JSON.stringify({ ok: 1 })),
      );
    };
    const sleep = vi.fn(() => Promise.resolve());
    expect(await client(fetch, { sleep }).get('x')).toEqual({ ok: 1 });
    expect(sleep).toHaveBeenCalledOnce();
  });

  it('gives up after the retry budget', async () => {
    const f = fakeFetch([{ path: 'x', status: 429, body: {} }]);
    await expect(client(f.fetch).get('x')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(f.calls).toHaveLength(2);
  });

  it('does not retry other errors', async () => {
    const f = fakeFetch([{ path: 'x', status: 400, body: { error: { code: 190 } } }]);
    await expect(client(f.fetch).get('x')).rejects.toMatchObject({ code: 'TOKEN_EXPIRED' });
    expect(f.calls).toHaveLength(1);
  });

  it('maps network failures and non-JSON bodies', async () => {
    const down: FetchFn = () => Promise.reject(new Error('ECONNRESET'));
    await expect(client(down).get('x')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    const html: FetchFn = () => Promise.resolve(new Response('<html>', { status: 502 }));
    await expect(client(html).get('x')).rejects.toMatchObject({
      code: 'GRAPH_ERROR',
      graph: { status: 502 },
    });
  });

  it('treats an error body as a failure even with HTTP 200', async () => {
    const f = fakeFetch([{ path: 'x', body: { error: { code: 100, message: 'bad field' } } }]);
    await expect(client(f.fetch).get('x')).rejects.toMatchObject({
      code: 'GRAPH_ERROR',
      message: 'bad field',
    });
  });

  it('logs requests with secrets masked', async () => {
    const lines: string[] = [];
    const f = fakeFetch([{ path: 'me', body: {} }]);
    await client(f.fetch, { log: (m) => lines.push(m) }).get('me', {}, SECRETS.pageToken);
    const joined = lines.join('\n');
    expect(joined).toContain('access_token=***');
    expect(joined).not.toContain(SECRETS.pageToken);
    expect(joined).toContain('HTTP 200');
  });
});

describe('mapGraphError', () => {
  it.each([
    [190, 400, 'TOKEN_EXPIRED'],
    [102, 400, 'TOKEN_EXPIRED'],
    [10, 400, 'MISSING_PERMISSION'],
    [200, 403, 'MISSING_PERMISSION'],
    [230, 400, 'MISSING_PERMISSION'],
    [4, 400, 'RATE_LIMITED'],
    [17, 400, 'RATE_LIMITED'],
    [32, 400, 'RATE_LIMITED'],
    [613, 400, 'RATE_LIMITED'],
    [80006, 400, 'RATE_LIMITED'],
    [100, 400, 'GRAPH_ERROR'],
  ])('code %i -> %s', (code, status, expected) => {
    expect(mapGraphError(status, { code, message: 'm' }).code).toBe(expected);
  });

  it('keeps Meta details and prefers the user-facing message', () => {
    const err = mapGraphError(400, {
      code: 190,
      error_subcode: 463,
      type: 'OAuthException',
      fbtrace_id: 'trace',
      message: 'internal',
      error_user_msg: 'Session expired',
    });
    expect(err).toBeInstanceOf(CliError);
    expect(err.message).toBe('Session expired');
    expect(err.graph).toEqual({
      status: 400,
      code: 190,
      subcode: 463,
      type: 'OAuthException',
      fbtraceId: 'trace',
    });
    expect(err.hint).toContain('auth setup');
  });

  it('explains when an Instagram account blocks apps from its DMs', () => {
    const err = mapGraphError(400, {
      code: 200,
      message: '(#200) The account owner has disabled access to Instagram Direct messages.',
    });
    expect(err.code).toBe('MESSAGES_ACCESS_DISABLED');
    expect(err.hint).toContain('Allow access to messages');
  });

  it('handles a missing body', () => {
    expect(mapGraphError(429, undefined).code).toBe('RATE_LIMITED');
    expect(mapGraphError(500, undefined).message).toBe('Graph API returned HTTP 500');
  });
});
