import { statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findAccount, listAccounts, pageFor } from '../src/config/accounts.js';
import { configDir, configFile } from '../src/config/paths.js';
import { deleteConfig, loadConfig, saveConfig } from '../src/config/store.js';
import { CliError } from '../src/errors.js';
import { harness, sampleConfig, type Harness } from './helpers.js';

describe('configDir', () => {
  const home = '/home/me';
  it('uses META_CLI_CONFIG_DIR when set', () => {
    expect(
      configDir({ env: { META_CLI_CONFIG_DIR: '/x' }, platform: 'linux', homedir: home }),
    ).toBe('/x');
  });
  it('uses APPDATA on Windows', () => {
    expect(
      configDir({
        env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' },
        platform: 'win32',
        homedir: home,
      }),
    ).toBe(join('C:\\Users\\me\\AppData\\Roaming', 'meta-cli'));
  });
  it('falls back to the home folder on Windows without APPDATA', () => {
    expect(configDir({ env: {}, platform: 'win32', homedir: home })).toBe(
      join(home, 'AppData', 'Roaming', 'meta-cli'),
    );
  });
  it('uses XDG_CONFIG_HOME, then ~/.config elsewhere', () => {
    expect(configDir({ env: { XDG_CONFIG_HOME: '/xdg' }, platform: 'linux', homedir: home })).toBe(
      join('/xdg', 'meta-cli'),
    );
    expect(configDir({ env: {}, platform: 'darwin', homedir: home })).toBe(
      join(home, '.config', 'meta-cli'),
    );
  });
});

describe('config store', () => {
  let h: Harness;
  afterEach(() => {
    h.cleanup();
  });

  it('round-trips a config', async () => {
    h = harness();
    const config = sampleConfig();
    await saveConfig(h.dir, config);
    expect(await loadConfig(h.dir)).toEqual(config);
  });

  it.skipIf(process.platform === 'win32')(
    'writes the file readable only by the owner',
    async () => {
      h = harness();
      await saveConfig(h.dir, sampleConfig());
      expect(statSync(configFile(h.dir)).mode & 0o777).toBe(0o600);
    },
  );

  it('reports NOT_CONFIGURED when there is no file', async () => {
    h = harness();
    await expect(loadConfig(h.dir)).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
  });

  it('reports INVALID_CONFIG for broken JSON', async () => {
    h = harness();
    writeFileSync(configFile(h.dir), '{not json');
    await expect(loadConfig(h.dir)).rejects.toMatchObject({ code: 'INVALID_CONFIG' });
  });

  it('reports INVALID_CONFIG for a wrong shape, naming the fields', async () => {
    h = harness();
    writeFileSync(configFile(h.dir), JSON.stringify({ version: 1, appId: '' }));
    const error = (await loadConfig(h.dir).catch((e: unknown) => e)) as CliError;
    expect(error.code).toBe('INVALID_CONFIG');
    expect(error.message).toContain('appId');
  });

  it('refuses to save an invalid config', async () => {
    h = harness();
    await expect(saveConfig(h.dir, { ...sampleConfig(), apiVersion: '26' })).rejects.toThrow();
  });

  it('deletes the config and tells whether something was removed', async () => {
    h = harness();
    await saveConfig(h.dir, sampleConfig());
    expect(await deleteConfig(h.dir)).toBe(true);
    expect(await deleteConfig(h.dir)).toBe(false);
  });
});

describe('accounts', () => {
  const config = sampleConfig();

  it('lists each Page and its linked Instagram account', () => {
    expect(listAccounts(config).map((a) => [a.id, a.platform, a.name, a.isDefault])).toEqual([
      ['p1', 'messenger', 'My Shop', false],
      ['ig1', 'instagram', '@myshop', true],
      ['p2', 'messenger', 'Side Page', false],
    ]);
  });

  it('names an Instagram account without username by its name or id', () => {
    const c = sampleConfig({
      pages: [
        {
          id: 'p',
          name: 'P',
          accessToken: 'tok',
          instagram: { id: 'i', username: null, name: null },
        },
      ],
    });
    expect(listAccounts(c)[1]?.name).toBe('i');
  });

  it('finds by id, @username, username or Page name', () => {
    expect(findAccount(config, 'p2').id).toBe('p2');
    expect(findAccount(config, '@MyShop').id).toBe('ig1');
    expect(findAccount(config, 'myshop').id).toBe('ig1');
    expect(findAccount(config, 'side page').id).toBe('p2');
  });

  it('uses the default, then the first account, when no ref is given', () => {
    expect(findAccount(config, undefined).id).toBe('ig1');
    expect(findAccount({ ...config, defaultAccount: null }, undefined).id).toBe('p1');
  });

  it('fails clearly for unknown refs and empty configs', () => {
    expect(() => findAccount(config, 'nope')).toThrow(
      expect.objectContaining({ code: 'UNKNOWN_ACCOUNT' }),
    );
    expect(() => findAccount({ ...config, pages: [] }, undefined)).toThrow(
      expect.objectContaining({ code: 'NO_PAGES' }),
    );
  });

  it('resolves the Page that owns an account', () => {
    expect(pageFor(config, findAccount(config, 'ig1')).id).toBe('p1');
    const orphan = { ...findAccount(config, 'p2'), pageId: 'gone' };
    expect(() => pageFor(config, orphan)).toThrow(
      expect.objectContaining({ code: 'INVALID_CONFIG' }),
    );
  });
});
