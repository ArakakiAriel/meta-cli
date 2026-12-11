import { join } from 'node:path';

export interface PathEnv {
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  homedir: string;
}

/** Directory that holds meta-cli's config. Always outside any project folder. */
export function configDir({ env, platform, homedir }: PathEnv): string {
  const override = env.META_CLI_CONFIG_DIR;
  if (override) return override;
  if (platform === 'win32') {
    return join(env.APPDATA ?? join(homedir, 'AppData', 'Roaming'), 'meta-cli');
  }
  return join(env.XDG_CONFIG_HOME ?? join(homedir, '.config'), 'meta-cli');
}

export function configFile(dir: string): string {
  return join(dir, 'config.json');
}
