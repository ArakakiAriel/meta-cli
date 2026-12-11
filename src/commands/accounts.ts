import { findAccount, listAccounts } from '../config/accounts.js';
import { loadConfig } from '../config/store.js';
import type { Runtime } from '../context.js';
import type { CommandResult } from '../output.js';

export async function accountsList(rt: Runtime): Promise<CommandResult> {
  const config = await loadConfig(rt.configDir);
  return { data: { accounts: listAccounts(config) } };
}

export async function accountsUse(rt: Runtime, ref: string): Promise<CommandResult> {
  const config = await loadConfig(rt.configDir);
  const account = findAccount(config, ref);
  await rt.save({
    ...config,
    defaultAccount: account.id,
    updatedAt: rt.ctx.now().toISOString(),
  });
  return { data: { default: { ...account, isDefault: true } } };
}
