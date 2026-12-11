export const STANDARD_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface ReplyWindow {
  /** null when it cannot be known from the messages fetched. */
  canReply: boolean | null;
  lastInboundAt: string | null;
  expiresAt: string | null;
  policy: 'standard-24h';
  note: string;
}

/**
 * Meta only allows a standard reply within 24 hours of the person's last message.
 * Tags such as HUMAN_AGENT (7 days, requires App Review) are not considered here.
 */
export function replyWindow(
  messages: readonly { direction: 'inbound' | 'outbound'; createdTime: string | null }[],
  now: Date,
): ReplyWindow {
  let last: number | null = null;
  for (const message of messages) {
    if (message.direction !== 'inbound' || !message.createdTime) continue;
    const time = Date.parse(message.createdTime);
    if (!Number.isNaN(time) && (last === null || time > last)) last = time;
  }
  if (last === null) {
    return {
      canReply: null,
      lastInboundAt: null,
      expiresAt: null,
      policy: 'standard-24h',
      note: 'No message from the other person among the messages fetched; the window is unknown.',
    };
  }
  const expires = last + STANDARD_WINDOW_MS;
  const canReply = now.getTime() < expires;
  return {
    canReply,
    lastInboundAt: new Date(last).toISOString(),
    expiresAt: new Date(expires).toISOString(),
    policy: 'standard-24h',
    note: canReply
      ? 'A standard reply is allowed until expiresAt.'
      : 'The 24-hour window has closed; Meta will reject a standard reply until the person writes again.',
  };
}
