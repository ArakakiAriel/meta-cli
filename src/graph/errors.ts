import { CliError, type GraphErrorDetails } from '../errors.js';

export interface GraphErrorBody {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
  fbtrace_id?: string;
  error_user_msg?: string;
}

/** Throttling codes: app, user, page and business-use-case limits. */
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613]);

function isRateLimit(code: number | undefined, status: number): boolean {
  if (status === 429) return true;
  if (code === undefined) return false;
  return RATE_LIMIT_CODES.has(code) || (code >= 80000 && code <= 80014);
}

function isPermission(code: number | undefined): boolean {
  return code === 10 || code === 230 || (code !== undefined && code >= 200 && code <= 299);
}

export function mapGraphError(status: number, body: GraphErrorBody | undefined): CliError {
  const code = body?.code;
  const graph: GraphErrorDetails = { status };
  if (code !== undefined) graph.code = code;
  if (body?.error_subcode !== undefined) graph.subcode = body.error_subcode;
  if (body?.type !== undefined) graph.type = body.type;
  if (body?.fbtrace_id !== undefined) graph.fbtraceId = body.fbtrace_id;
  const message = body?.error_user_msg ?? body?.message ?? `Graph API returned HTTP ${status}`;

  if (code === 190 || code === 102) {
    return new CliError('TOKEN_EXPIRED', message, {
      graph,
      hint: 'The access token is expired or was revoked. Run: meta-cli auth setup',
    });
  }
  // Not a token problem: the Instagram account itself blocks apps from reading its DMs.
  if (/disabled access to Instagram Direct/i.test(message)) {
    return new CliError('MESSAGES_ACCESS_DISABLED', message, {
      graph,
      hint: 'In the Instagram app of that account: Settings > Messages and story replies > Message controls > Connected tools > turn on "Allow access to messages".',
    });
  }
  if (isPermission(code)) {
    return new CliError('MISSING_PERMISSION', message, {
      graph,
      hint: 'Run: meta-cli auth status (it lists the missing permissions), then generate a new token with them and run: meta-cli auth setup',
    });
  }
  if (isRateLimit(code, status)) {
    return new CliError('RATE_LIMITED', message, {
      graph,
      hint: 'Meta is throttling this app or account. Wait a few minutes before retrying.',
    });
  }
  return new CliError('GRAPH_ERROR', message, { graph });
}
