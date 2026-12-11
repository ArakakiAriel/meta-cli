import type { Platform } from '../config/accounts.js';
import { parseGraphTime } from '../time.js';
import type { GraphClient, GraphPage } from './client.js';

export interface Participant {
  id: string;
  name: string | null;
  username: string | null;
  isSelf: boolean;
}

export interface Conversation {
  id: string;
  platform: Platform;
  updatedTime: string | null;
  unreadCount: number | null;
  messageCount: number | null;
  participants: Participant[];
}

export interface Attachment {
  id: string | null;
  mimeType: string | null;
  name: string | null;
  url: string | null;
}

/**
 * What a message is, so an agent can tell an empty-looking message (a story mention, a shared
 * post) from a text one. Checked in this order: unsupported, story, share, attachment, text.
 */
export type MessageType =
  'text' | 'story_mention' | 'story_reply' | 'share' | 'attachment' | 'unsupported' | 'empty';

export interface StoryRef {
  kind: 'mention' | 'reply';
  id: string | null;
  url: string | null;
}

export interface Share {
  url: string | null;
  name: string | null;
}

export interface Message {
  id: string;
  createdTime: string | null;
  direction: 'inbound' | 'outbound';
  type: MessageType;
  from: Participant | null;
  text: string | null;
  story: StoryRef | null;
  shares: Share[];
  attachments: Attachment[];
  untrusted: true;
}

interface RawParticipant {
  id: string;
  name?: string;
  username?: string;
}

interface RawConversation {
  id: string;
  updated_time?: string;
  unread_count?: number;
  message_count?: number;
  participants?: { data?: RawParticipant[] };
}

interface RawAttachment {
  id?: string;
  mime_type?: string;
  name?: string;
  file_url?: string;
  image_data?: { url?: string };
  video_data?: { url?: string };
}

interface RawStoryRef {
  id?: string;
  link?: string;
}

interface RawMessage {
  id: string;
  created_time?: string;
  from?: RawParticipant;
  message?: string;
  attachments?: { data?: RawAttachment[] };
  story?: { mention?: RawStoryRef; reply_to?: RawStoryRef };
  shares?: { data?: { link?: string; name?: string }[] };
  is_unsupported?: boolean;
}

/**
 * Instagram messages carry stories, shares and an unsupported flag that Messenger messages do not
 * have; asking Messenger for them fails, so the field list depends on the platform.
 */
const MESSAGE_FIELDS: Record<Platform, string> = {
  messenger: 'id,created_time,from,to,message,attachments,shares',
  instagram: 'id,created_time,from,to,message,attachments,shares,story,is_unsupported',
};

function storyRef(raw: RawMessage['story']): StoryRef | null {
  if (raw?.mention) {
    return { kind: 'mention', id: raw.mention.id ?? null, url: raw.mention.link ?? null };
  }
  if (raw?.reply_to) {
    return { kind: 'reply', id: raw.reply_to.id ?? null, url: raw.reply_to.link ?? null };
  }
  return null;
}

function messageType(
  m: RawMessage,
  story: StoryRef | null,
  shares: Share[],
  attachments: Attachment[],
): MessageType {
  if (m.is_unsupported) return 'unsupported';
  if (story) return story.kind === 'mention' ? 'story_mention' : 'story_reply';
  if (shares.length > 0) return 'share';
  if (attachments.length > 0) return 'attachment';
  return m.message ? 'text' : 'empty';
}

function iso(value: string | undefined): string | null {
  return parseGraphTime(value)?.toISOString() ?? null;
}

function participant(raw: RawParticipant, selfIds: ReadonlySet<string>): Participant {
  // Messenger also returns a page-scoped email; it is deliberately dropped.
  return {
    id: raw.id,
    name: raw.name ?? null,
    username: raw.username ?? null,
    isSelf: selfIds.has(raw.id),
  };
}

export async function listConversations(
  graph: GraphClient,
  args: {
    pageId: string;
    pageToken: string;
    platform: Platform;
    selfIds: ReadonlySet<string>;
    limit: number;
    after?: string | undefined;
  },
): Promise<GraphPage<Conversation>> {
  const page = await graph.getPage<RawConversation>(
    `${args.pageId}/conversations`,
    {
      platform: args.platform,
      fields: 'id,updated_time,unread_count,message_count,participants',
      limit: args.limit,
      after: args.after,
    },
    args.pageToken,
  );
  return {
    next: page.next,
    data: page.data.map((c) => ({
      id: c.id,
      platform: args.platform,
      updatedTime: iso(c.updated_time),
      unreadCount: c.unread_count ?? null,
      messageCount: c.message_count ?? null,
      participants: (c.participants?.data ?? []).map((p) => participant(p, args.selfIds)),
    })),
  };
}

export async function listMessages(
  graph: GraphClient,
  args: {
    conversationId: string;
    pageToken: string;
    platform: Platform;
    selfIds: ReadonlySet<string>;
    limit: number;
    after?: string | undefined;
  },
): Promise<GraphPage<Message>> {
  const page = await graph.getPage<RawMessage>(
    `${args.conversationId}/messages`,
    { fields: MESSAGE_FIELDS[args.platform], limit: args.limit, after: args.after },
    args.pageToken,
  );
  return {
    next: page.next,
    // Meta may return more items than `limit`; never pass more than asked on to the caller.
    data: page.data.slice(0, args.limit).map((m) => {
      const from = m.from ? participant(m.from, args.selfIds) : null;
      const story = storyRef(m.story);
      const shares = (m.shares?.data ?? []).map((s) => ({
        url: s.link ?? null,
        name: s.name ?? null,
      }));
      const attachments = (m.attachments?.data ?? []).map((a) => ({
        id: a.id ?? null,
        mimeType: a.mime_type ?? null,
        name: a.name ?? null,
        url: a.image_data?.url ?? a.video_data?.url ?? a.file_url ?? null,
      }));
      return {
        id: m.id,
        createdTime: iso(m.created_time),
        direction: from?.isSelf ? 'outbound' : 'inbound',
        type: messageType(m, story, shares, attachments),
        from,
        text: m.message ? m.message : null,
        story,
        shares,
        attachments,
        untrusted: true,
      };
    }),
  };
}
