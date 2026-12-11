import { describe, expect, it } from 'vitest';
import { mask, Redactor } from '../src/redact.js';

describe('mask', () => {
  it('keeps only the edges of long values', () => {
    expect(mask('EAAG1234567890abcdef')).toBe('EAAG…cdef');
  });

  it('hides short values completely', () => {
    expect(mask('short')).toBe('***');
  });
});

describe('Redactor', () => {
  it('masks registered secrets anywhere in a string', () => {
    const r = new Redactor();
    r.register('mysupersecretvalue123');
    expect(r.string('error with mysupersecretvalue123 inside')).toBe('error with mysu…e123 inside');
  });

  it('ignores very short or empty values when registering', () => {
    const r = new Redactor();
    r.register('', null, undefined, 'abc');
    expect(r.string('abc')).toBe('abc');
  });

  it('masks secret query parameters in URLs', () => {
    const r = new Redactor();
    const url =
      'https://graph.facebook.com/v26.0/me?fields=id&access_token=abc123&appsecret_proof=ff00&client_secret=s3&fb_exchange_token=t&input_token=i';
    const out = r.string(url);
    for (const param of [
      'access_token',
      'appsecret_proof',
      'client_secret',
      'fb_exchange_token',
      'input_token',
    ]) {
      expect(out).toContain(`${param}=***`);
    }
    expect(out).toContain('fields=id');
  });

  it('masks unregistered Meta token shapes as a safety net', () => {
    const r = new Redactor();
    const token = 'EAA' + 'x'.repeat(30);
    expect(r.string(`token ${token}.`)).not.toContain(token);
  });

  it('masks secret-looking keys and nested strings in objects', () => {
    const r = new Redactor();
    r.register('registeredsecret');
    const out = r.deep({
      accessToken: 'plainvaluethatislong',
      nested: [{ note: 'has registeredsecret' }],
      count: 3,
      empty: null,
    }) as Record<string, unknown>;
    expect(out.accessToken).toBe('plai…long');
    expect(JSON.stringify(out.nested)).not.toContain('registeredsecret');
    expect(out.count).toBe(3);
    expect(
      r.deep({ tokenExpiresAt: '2027-02-08T12:00:00.000Z', app_secret: 'abcdefghijklmnop' }),
    ).toEqual({ tokenExpiresAt: '2027-02-08T12:00:00.000Z', app_secret: 'abcd…mnop' });
    expect(out.empty).toBeNull();
  });
});
