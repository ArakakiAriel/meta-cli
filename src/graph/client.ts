import { CliError } from '../errors.js';
import type { Redactor } from '../redact.js';
import { mapGraphError, type GraphErrorBody } from './errors.js';
import { appSecretProof } from './proof.js';

/** Current Graph API version (released 2026-07-29). Overridable per call or via config. */
export const DEFAULT_API_VERSION = 'v26.0';
export const GRAPH_BASE_URL = 'https://graph.facebook.com';

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;
export type Params = Record<string, string | number | boolean | undefined>;

export interface GraphClientOptions {
  fetch: FetchFn;
  redactor: Redactor;
  apiVersion?: string;
  appSecret?: string;
  baseUrl?: string;
  /** Retries after a rate-limit response. */
  maxRetries?: number;
  retryDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

export interface GraphPage<T> {
  data: T[];
  next: string | null;
}

interface RawPage<T> {
  data?: T[];
  paging?: { cursors?: { after?: string }; next?: string };
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class GraphClient {
  private readonly fetchFn: FetchFn;
  private readonly redactor: Redactor;
  private readonly apiVersion: string;
  private readonly appSecret: string | undefined;
  private readonly baseUrl: string;
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: (message: string) => void;

  constructor(options: GraphClientOptions) {
    this.fetchFn = options.fetch;
    this.redactor = options.redactor;
    this.apiVersion = options.apiVersion ?? DEFAULT_API_VERSION;
    this.appSecret = options.appSecret;
    this.baseUrl = options.baseUrl ?? GRAPH_BASE_URL;
    this.maxRetries = options.maxRetries ?? 1;
    this.retryDelayMs = options.retryDelayMs ?? 2000;
    this.sleep = options.sleep ?? defaultSleep;
    this.log = options.log ?? (() => undefined);
    if (this.appSecret) this.redactor.register(this.appSecret);
  }

  get version(): string {
    return this.apiVersion;
  }

  url(path: string, params: Params, accessToken?: string): string {
    const url = new URL(`${this.baseUrl}/${this.apiVersion}/${path.replace(/^\/+/, '')}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    if (accessToken) {
      url.searchParams.set('access_token', accessToken);
      if (this.appSecret) {
        url.searchParams.set('appsecret_proof', appSecretProof(accessToken, this.appSecret));
      }
    }
    return url.toString();
  }

  async get<T>(path: string, params: Params = {}, accessToken?: string): Promise<T> {
    if (accessToken) this.redactor.register(accessToken);
    const url = this.url(path, params, accessToken);
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.request<T>(url);
      } catch (error) {
        const retryable = error instanceof CliError && error.code === 'RATE_LIMITED';
        if (!retryable || attempt >= this.maxRetries) throw error;
        this.log(`rate limited, retrying in ${this.retryDelayMs}ms`);
        await this.sleep(this.retryDelayMs);
      }
    }
  }

  /** One page of an edge, with the cursor for the next one (null when there is none). */
  async getPage<T>(path: string, params: Params, accessToken: string): Promise<GraphPage<T>> {
    const raw = await this.get<RawPage<T>>(path, params, accessToken);
    const after = raw.paging?.cursors?.after;
    return { data: raw.data ?? [], next: raw.paging?.next && after ? after : null };
  }

  /** Follows cursors until the edge is exhausted or maxItems is reached. */
  async getAll<T>(path: string, params: Params, accessToken: string, maxItems = 500): Promise<T[]> {
    const items: T[] = [];
    let after: string | undefined;
    do {
      const page = await this.getPage<T>(path, { ...params, after }, accessToken);
      items.push(...page.data);
      after = page.next ?? undefined;
    } while (after && items.length < maxItems);
    return items.slice(0, maxItems);
  }

  private async request<T>(url: string): Promise<T> {
    const safeUrl = this.redactor.string(url);
    this.log(`GET ${safeUrl}`);
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: 'GET',
        headers: { accept: 'application/json' },
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new CliError('NETWORK_ERROR', `Could not reach the Graph API: ${reason}`, {
        hint: 'Check your internet connection and try again.',
      });
    }
    this.log(`-> HTTP ${response.status}`);

    const text = await response.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      throw new CliError('GRAPH_ERROR', `Graph API returned non-JSON (HTTP ${response.status}).`, {
        graph: { status: response.status },
      });
    }

    const graphError = (body as { error?: GraphErrorBody }).error;
    if (!response.ok || graphError) throw mapGraphError(response.status, graphError);
    return body as T;
  }
}
