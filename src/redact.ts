const MASK = '***';

/** Query parameters that always carry a secret. */
const SECRET_PARAMS = [
  'access_token',
  'appsecret_proof',
  'client_secret',
  'fb_exchange_token',
  'input_token',
];

/** Object keys whose values are secrets (accessToken, appSecret, access_token…), not tokenExpiresAt. */
const SECRET_KEY = /(token|secret|proof|password)$/i;

/**
 * Meta access tokens: user/page tokens start with "EAA", Instagram Login tokens with "IG".
 * Matching them by shape is a safety net for tokens the redactor was never told about.
 */
const TOKEN_SHAPES = [/\bEAA[A-Za-z0-9]{20,}/g, /\bIG[A-Za-z0-9]{40,}/g];

export function mask(value: string): string {
  if (value.length <= 12) return MASK;
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

export class Redactor {
  private readonly secrets = new Set<string>();

  /** Registers a value that must never be printed. Short values are ignored to avoid noise. */
  register(...values: (string | null | undefined)[]): void {
    for (const value of values) {
      if (value && value.length >= 6) this.secrets.add(value);
    }
  }

  string(input: string): string {
    let out = input;
    // Longest first so a secret that contains another is masked whole.
    for (const secret of [...this.secrets].sort((a, b) => b.length - a.length)) {
      out = out.split(secret).join(mask(secret));
    }
    for (const param of SECRET_PARAMS) {
      out = out.replace(new RegExp(`(${param}=)[^&\\s"']+`, 'g'), `$1${MASK}`);
    }
    for (const shape of TOKEN_SHAPES) {
      out = out.replace(shape, (match) => mask(match));
    }
    return out;
  }

  deep(value: unknown): unknown {
    if (typeof value === 'string') return this.string(value);
    if (Array.isArray(value)) return value.map((item) => this.deep(item));
    if (value !== null && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        out[key] =
          SECRET_KEY.test(key) && typeof item === 'string' && item !== ''
            ? mask(item)
            : this.deep(item);
      }
      return out;
    }
    return value;
  }
}
