import { CliError } from '../errors.js';
import type { Config, Page } from './schema.js';

export type Platform = 'messenger' | 'instagram';

export interface Account {
  id: string;
  platform: Platform;
  /** Display name: the Page name or the Instagram @username. */
  name: string;
  username: string | null;
  /** The Page whose token is used to reach this account. */
  pageId: string;
  isDefault: boolean;
}

export function listAccounts(config: Config): Account[] {
  const accounts: Account[] = [];
  for (const page of config.pages) {
    accounts.push({
      id: page.id,
      platform: 'messenger',
      name: page.name,
      username: null,
      pageId: page.id,
      isDefault: config.defaultAccount === page.id,
    });
    if (page.instagram) {
      const ig = page.instagram;
      accounts.push({
        id: ig.id,
        platform: 'instagram',
        name: ig.username ? `@${ig.username}` : (ig.name ?? ig.id),
        username: ig.username,
        pageId: page.id,
        isDefault: config.defaultAccount === ig.id,
      });
    }
  }
  return accounts;
}

/** Accepts an account id, an Instagram @username or an exact Page name (case-insensitive). */
export function findAccount(config: Config, ref: string | undefined): Account {
  const accounts = listAccounts(config);
  if (ref === undefined) {
    const fallback = accounts.find((a) => a.isDefault) ?? accounts[0];
    if (!fallback) {
      throw new CliError('NO_PAGES', 'No Facebook Pages are configured.', {
        hint: 'Run: meta-cli auth setup (your user needs a role on at least one Page)',
      });
    }
    return fallback;
  }
  const needle = ref.trim().toLowerCase();
  const found = accounts.find(
    (a) =>
      a.id === ref.trim() ||
      (a.username !== null && `@${a.username.toLowerCase()}` === needle) ||
      (a.username !== null && a.username.toLowerCase() === needle) ||
      (a.platform === 'messenger' && a.name.toLowerCase() === needle),
  );
  if (!found) {
    throw new CliError('UNKNOWN_ACCOUNT', `No configured account matches "${ref}".`, {
      hint: 'Run: meta-cli accounts',
    });
  }
  return found;
}

export function pageFor(config: Config, account: Account): Page {
  const page = config.pages.find((p) => p.id === account.pageId);
  if (!page) {
    throw new CliError('INVALID_CONFIG', `Account ${account.id} points to a missing Page.`, {
      hint: 'Run: meta-cli auth setup',
    });
  }
  return page;
}
