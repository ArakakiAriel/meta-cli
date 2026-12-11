import { findAccount, pageFor, type Account, type Platform } from '../config/accounts.js';
import type { Config, Page } from '../config/schema.js';
import { loadConfig } from '../config/store.js';
import type { Runtime } from '../context.js';
import { CliError } from '../errors.js';
import type { GraphClient } from '../graph/client.js';
import { listConversations, listMessages } from '../graph/conversations.js';
import { replyWindow } from '../messaging/window.js';
import { UNTRUSTED_NOTICE, type CommandResult } from '../output.js';

export interface ListOptions {
  account?: string;
  limit?: number;
  after?: string;
}

interface Target {
  config: Config;
  account: Account;
  page: Page;
  selfIds: Set<string>;
  graph: GraphClient;
}

async function target(rt: Runtime, accountRef: string | undefined): Promise<Target> {
  const config = await loadConfig(rt.configDir);
  rt.redactor.register(config.appSecret, config.user.accessToken);
  for (const p of config.pages) rt.redactor.register(p.accessToken);
  const account = findAccount(config, accountRef);
  const page = pageFor(config, account);
  const selfIds = new Set([page.id, ...(page.instagram ? [page.instagram.id] : [])]);
  const graph = rt.graph({ appSecret: config.appSecret, apiVersion: config.apiVersion });
  return { config, account, page, selfIds, graph };
}

function accountSummary(account: Account) {
  return { id: account.id, platform: account.platform, name: account.name };
}

export async function inbox(
  rt: Runtime,
  options: ListOptions & { platform?: Platform },
): Promise<CommandResult> {
  const t = await target(rt, options.account);
  const platform = options.platform ?? t.account.platform;
  if (t.account.platform === 'instagram' && platform === 'messenger') {
    throw new CliError(
      'USAGE_ERROR',
      `${t.account.name} is an Instagram account. Use its Facebook Page (${t.page.name}) for Messenger.`,
    );
  }
  if (platform === 'instagram' && !t.page.instagram) {
    throw new CliError('USAGE_ERROR', `The Page ${t.page.name} has no linked Instagram account.`, {
      hint: 'Link a Business or Creator Instagram account to the Page, then run: meta-cli auth setup',
    });
  }
  const result = await listConversations(t.graph, {
    pageId: t.page.id,
    pageToken: t.page.accessToken,
    platform,
    selfIds: t.selfIds,
    limit: options.limit ?? 20,
    after: options.after,
  });
  return {
    data: {
      account: { ...accountSummary(t.account), platform },
      conversations: result.data,
    },
    paging: { next: result.next },
    notice: UNTRUSTED_NOTICE,
  };
}

export async function thread(
  rt: Runtime,
  conversationId: string,
  options: ListOptions & { platform?: Platform },
): Promise<CommandResult> {
  const t = await target(rt, options.account);
  const platform = options.platform ?? t.account.platform;
  const result = await listMessages(t.graph, {
    conversationId,
    pageToken: t.page.accessToken,
    platform,
    selfIds: t.selfIds,
    limit: options.limit ?? 20,
    after: options.after,
  });
  // Messages come newest first; the window is only meaningful on the first page.
  const window = options.after ? null : replyWindow(result.data, rt.ctx.now());
  return {
    data: {
      account: { ...accountSummary(t.account), platform },
      conversationId,
      window,
      messages: result.data,
    },
    paging: { next: result.next },
    notice: UNTRUSTED_NOTICE,
  };
}
