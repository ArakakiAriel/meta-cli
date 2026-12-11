export type ErrorCode =
  | 'USAGE_ERROR'
  | 'NOT_CONFIGURED'
  | 'INVALID_CONFIG'
  | 'UNKNOWN_ACCOUNT'
  | 'INVALID_APP_CREDENTIALS'
  | 'TOKEN_EXPIRED'
  | 'MISSING_PERMISSION'
  | 'MESSAGES_ACCESS_DISABLED'
  | 'NO_PAGES'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'GRAPH_ERROR'
  | 'CANCELLED'
  | 'INTERNAL_ERROR';

/** Codes caused by how the CLI was called rather than by Meta or the network. */
const USAGE_CODES: ReadonlySet<ErrorCode> = new Set(['USAGE_ERROR', 'UNKNOWN_ACCOUNT']);

export interface GraphErrorDetails {
  status?: number;
  code?: number;
  subcode?: number;
  type?: string;
  fbtraceId?: string;
}

export interface CliErrorOptions {
  hint?: string;
  graph?: GraphErrorDetails;
}

export class CliError extends Error {
  readonly code: ErrorCode;
  readonly hint: string | undefined;
  readonly graph: GraphErrorDetails | undefined;

  constructor(code: ErrorCode, message: string, options: CliErrorOptions = {}) {
    super(message);
    this.name = 'CliError';
    this.code = code;
    this.hint = options.hint;
    this.graph = options.graph;
  }

  get exitCode(): 1 | 2 {
    return USAGE_CODES.has(this.code) ? 2 : 1;
  }
}

export function toCliError(error: unknown): CliError {
  if (error instanceof CliError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new CliError('INTERNAL_ERROR', message, {
    hint: 'This looks like a bug. Please open an issue with the command you ran (without secrets).',
  });
}
