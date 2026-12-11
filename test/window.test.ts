import { describe, expect, it } from 'vitest';
import { replyWindow } from '../src/messaging/window.js';
import { epochToIso, parseGraphTime } from '../src/time.js';

const now = new Date('2026-12-10T12:00:00.000Z');

describe('replyWindow', () => {
  it('is open within 24 hours of the last inbound message', () => {
    const w = replyWindow(
      [
        { direction: 'outbound', createdTime: '2026-12-10T11:00:00.000Z' },
        { direction: 'inbound', createdTime: '2026-12-10T10:00:00.000Z' },
        { direction: 'inbound', createdTime: '2026-12-09T08:00:00.000Z' },
      ],
      now,
    );
    expect(w.canReply).toBe(true);
    expect(w.lastInboundAt).toBe('2026-12-10T10:00:00.000Z');
    expect(w.expiresAt).toBe('2026-12-11T10:00:00.000Z');
  });

  it('is closed after 24 hours, even if the page replied later', () => {
    const w = replyWindow(
      [
        { direction: 'outbound', createdTime: '2026-12-10T11:00:00.000Z' },
        { direction: 'inbound', createdTime: '2026-12-09T11:59:59.000Z' },
      ],
      now,
    );
    expect(w.canReply).toBe(false);
    expect(w.note).toContain('closed');
  });

  it('is closed exactly at the 24-hour mark', () => {
    const w = replyWindow([{ direction: 'inbound', createdTime: '2026-12-09T12:00:00.000Z' }], now);
    expect(w.canReply).toBe(false);
  });

  it('is unknown when no inbound message was fetched', () => {
    const w = replyWindow(
      [
        { direction: 'outbound', createdTime: '2026-12-10T11:00:00.000Z' },
        { direction: 'inbound', createdTime: null },
        { direction: 'inbound', createdTime: 'garbage' },
      ],
      now,
    );
    expect(w.canReply).toBeNull();
    expect(w.expiresAt).toBeNull();
  });
});

describe('time helpers', () => {
  it('parses Graph timestamps with +0000 offsets', () => {
    expect(parseGraphTime('2026-12-10T10:00:00+0000')?.toISOString()).toBe(
      '2026-12-10T10:00:00.000Z',
    );
    expect(parseGraphTime('2026-12-10T10:00:00-0300')?.toISOString()).toBe(
      '2026-12-10T13:00:00.000Z',
    );
  });

  it('returns null for empty or invalid values', () => {
    expect(parseGraphTime(undefined)).toBeNull();
    expect(parseGraphTime('nope')).toBeNull();
  });

  it('converts epoch seconds to ISO', () => {
    expect(epochToIso(0)).toBe('1970-01-01T00:00:00.000Z');
    expect(epochToIso(null)).toBeNull();
  });
});
