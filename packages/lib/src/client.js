import { parseRss } from './rss.js';
import { resolveApiKey } from './credentials.js';

export const DEFAULT_BASE_URL = 'https://sinosignal.dev';
export const VERSION = '0.1.0';

export class SinoSignalApiError extends Error {
  /**
   * @param {number} status HTTP status (0 for network failures)
   * @param {string} message
   * @param {string} [url]
   */
  constructor(status, message, url) {
    super(message);
    this.name = 'SinoSignalApiError';
    this.status = status;
    this.url = url;
  }
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/i;
const TIMEFRAMES = new Set(['24h', '7d', '30d']);

function normalizeBaseUrl(u) {
  const raw = (u || process.env.SINOSIGNAL_API_URL || DEFAULT_BASE_URL).trim();
  return raw.replace(/\/+$/, '');
}

function checkSlug(value, label) {
  if (value === undefined || value === null || value === '') return undefined;
  const s = String(value).trim().toLowerCase();
  if (!SLUG_RE.test(s)) throw new SinoSignalApiError(0, `Invalid ${label} slug "${value}". Use a lowercase slug such as "deepseek" or "kimi-code".`);
  return s;
}

function checkLimit(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new SinoSignalApiError(0, `Invalid limit "${value}". Use a positive integer.`);
  return Math.min(n, 100);
}

/** Parse a release reference: numeric id, "/releases/380", or a full sinosignal.dev release URL. */
export function parseReleaseId(ref) {
  const s = String(ref ?? '').trim();
  const m = /^(?:\d+|(?:https?:\/\/[^/]+)?\/releases\/(\d+)\/?(?:[?#].*)?)$/.exec(s);
  if (!m) return null;
  const id = Number(m[1] ?? s);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

const PRERELEASE_NOISE = /-(canary|alpha|beta|nightly)|-dev\./i;
const PRERELEASE_RC = /(?:^|[^a-z])rc\.?\d*/i;

/** Heuristic used only by the snapshot fallback (the API applies its own server-side rule). */
export function looksLikePrerelease(r) {
  const hay = `${r.version || ''} ${r.title || ''}`;
  if (PRERELEASE_NOISE.test(hay)) return true;
  return PRERELEASE_RC.test(hay);
}

function timeframeCutoff(tf, now = Date.now()) {
  const days = { '24h': 1, '7d': 7, '30d': 30 }[tf];
  return days ? now - days * 86400000 : null;
}

function byNewest(a, b) {
  const ta = Date.parse(a.published_at || '') || 0;
  const tb = Date.parse(b.published_at || '') || 0;
  return tb - ta || b.id - a.id;
}

/**
 * HTTP client for the public SinoSignal JSON API and RSS feeds.
 *
 * Live endpoints used (all GET, on https://sinosignal.dev):
 *   /api/v1/companies
 *   /api/v1/products
 *   /api/v1/releases            ?company &product &category &q &timeframe &tag &prereleases &limit &offset
 *   /api/v1/releases/:id
 *   /api/v1/search              ?q (required) &company &product &category &timeframe &limit &offset
 *   /rss/latest.xml, /rss/company/:slug.xml, /rss/product/:slug.xml
 */
export class SinoSignalClient {
  /**
   * @param {{ baseUrl?: string, apiKey?: string | null, fetch?: typeof fetch, timeoutMs?: number, snapshotFallback?: boolean }} [config]
   */
  constructor(config = {}) {
    this.baseUrl = normalizeBaseUrl(config.baseUrl);
    this.apiKey = config.apiKey === null ? undefined : (config.apiKey ?? resolveApiKey());
    this.fetchImpl = config.fetch ?? globalThis.fetch;
    this.timeoutMs = config.timeoutMs ?? 20000;
    this.snapshotFallback = config.snapshotFallback ?? process.env.SINOSIGNAL_SNAPSHOT_FALLBACK !== '0';
    this._catalog = null;
  }

  get authenticated() {
    return Boolean(this.apiKey);
  }

  headers(accept = 'application/json') {
    const h = { Accept: accept, 'User-Agent': `sinosignal-cli/${VERSION} (+https://github.com/YangWenfeng/sinosignal)` };
    if (this.apiKey) h.Authorization = `Bearer ${this.apiKey}`;
    return h;
  }

  /**
   * Low-level GET. Returns { status, contentType, text, url }.
   * Throws SinoSignalApiError only on network errors / timeouts.
   */
  async rawGet(path, query = {}, accept = 'application/json') {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '' && v !== false) url.searchParams.set(k, v === true ? '1' : String(v));
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(url.toString(), { headers: this.headers(accept), signal: ctrl.signal, redirect: 'follow' });
      const text = await res.text();
      return { status: res.status, contentType: res.headers.get('content-type') || '', text, url: url.toString() };
    } catch (err) {
      const reason = err?.name === 'AbortError' ? `timed out after ${this.timeoutMs}ms` : (err?.cause?.code || err?.message || String(err));
      throw new SinoSignalApiError(0, `Network error requesting ${url}: ${reason}`, url.toString());
    } finally {
      clearTimeout(timer);
    }
  }

  /** GET JSON; throws SinoSignalApiError on non-2xx or non-JSON responses. */
  async getJson(path, query = {}) {
    const r = await this.rawGet(path, query);
    let body = null;
    const isJson = /json/i.test(r.contentType);
    if (isJson) {
      try { body = JSON.parse(r.text); } catch { body = null; }
    }
    if (r.status >= 200 && r.status < 300 && body !== null) return body;
    let msg;
    if (body && typeof body === 'object' && body.error) msg = String(body.error);
    else if (r.status >= 500) msg = `SinoSignal returned HTTP ${r.status} for ${path}. The service may be temporarily degraded; please retry later.`;
    else if (r.status === 404) msg = `Not found: ${path}`;
    else if (r.status === 429) msg = 'Rate limit exceeded. Please retry in a minute.';
    else if (!isJson && r.status < 300) msg = `Unexpected non-JSON response from ${path}`;
    else msg = `HTTP ${r.status} for ${path}`;
    throw new SinoSignalApiError(r.status, msg, r.url);
  }

  /** True when a failed response should trigger the snapshot/RSS fallback. */
  static isFallbackWorthy(err) {
    return err instanceof SinoSignalApiError && (err.status >= 500 || err.status === 0 && false);
  }

  // ---------------- Catalog ----------------

  /** @returns {Promise<{ count: number, companies: Array<{slug:string,name:string,website_url?:string,description?:string}> }>} */
  async listCompanies() {
    const body = await this.getJson('/api/v1/companies');
    const companies = body.companies ?? body.items ?? [];
    return { count: companies.length, companies };
  }

  /**
   * @param {{ company?: string }} [opts]
   * @returns {Promise<{ count: number, products: any[] }>}
   */
  async listProducts(opts = {}) {
    const company = checkSlug(opts.company, 'company');
    // /api/v1/products takes no query parameters; filter by company locally.
    const body = await this.getJson('/api/v1/products');
    let products = body.products ?? body.items ?? [];
    products = products.map(p => ({ ...p, company_slug: p.company_slug ?? p.company?.slug }));
    if (company) products = products.filter(p => p.company_slug === company);
    return { count: products.length, products };
  }

  async catalog() {
    if (!this._catalog) {
      this._catalog = Promise.all([this.listCompanies(), this.listProducts()]).then(([c, p]) => ({
        companies: c.companies,
        products: p.products
      })).catch(err => { this._catalog = null; throw err; });
    }
    return this._catalog;
  }

  // ---------------- Releases ----------------

  /**
   * Latest releases, newest first.
   * @param {{ company?: string, product?: string, category?: string, timeframe?: string, tag?: string, prereleases?: boolean, limit?: number, offset?: number, q?: string }} [opts]
   */
  async listReleases(opts = {}) {
    const company = checkSlug(opts.company, 'company');
    const product = checkSlug(opts.product, 'product');
    const category = checkSlug(opts.category, 'category');
    const timeframe = opts.timeframe ? String(opts.timeframe).trim() : undefined;
    if (timeframe && !TIMEFRAMES.has(timeframe)) throw new SinoSignalApiError(0, `Invalid timeframe "${opts.timeframe}". Use 24h, 7d, or 30d.`);
    const limitGiven = !(opts.limit === undefined || opts.limit === null || opts.limit === '');
    const limit = checkLimit(opts.limit, 20);
    const offset = Math.max(0, Math.floor(Number(opts.offset) || 0));
    const query = {
      company, product, category, timeframe,
      tag: opts.tag ? String(opts.tag).trim() : undefined,
      prereleases: opts.prereleases ? '1' : undefined,
      q: opts.q ? String(opts.q).trim() : undefined,
      // Only send limit when the caller asked for one, so the default listing
      // stays a bare /api/v1/releases request (served from snapshots when degraded).
      limit: limitGiven ? limit : undefined,
      offset: offset || undefined
    };
    const hasQuery = Object.values(query).some(v => v !== undefined);
    try {
      const body = await this.getJson('/api/v1/releases', query);
      const releases = body.releases ?? body.items ?? [];
      return {
        source: 'api',
        plan: body.plan,
        total: body.total ?? releases.length,
        limit: body.limit ?? limit,
        offset: body.offset ?? offset,
        count: releases.length,
        releases
      };
    } catch (err) {
      if (!this.snapshotFallback || !SinoSignalClient.isFallbackWorthy(err)) throw err;
      if (!hasQuery) throw err;
      return this.snapshotReleases({ company, product, category, timeframe, prereleases: Boolean(opts.prereleases), q: query.q, limit, offset }, err);
    }
  }

  /**
   * Keyword search across releases.
   * @param {string} q
   * @param {{ company?: string, product?: string, category?: string, timeframe?: string, limit?: number, offset?: number }} [opts]
   */
  async searchReleases(q, opts = {}) {
    const query = String(q ?? '').trim();
    if (!query) throw new SinoSignalApiError(0, 'Search query must not be empty.');
    const company = checkSlug(opts.company, 'company');
    const product = checkSlug(opts.product, 'product');
    const category = checkSlug(opts.category, 'category');
    const limit = checkLimit(opts.limit, 15);
    const offset = Math.max(0, Math.floor(Number(opts.offset) || 0));
    try {
      const body = await this.getJson('/api/v1/search', { q: query, company, product, category, timeframe: opts.timeframe, limit, offset: offset || undefined });
      const releases = body.releases ?? body.items ?? [];
      return { source: 'api', query, count: releases.length, releases };
    } catch (err) {
      if (!this.snapshotFallback || !SinoSignalClient.isFallbackWorthy(err)) throw err;
      const res = await this.snapshotReleases({ company, product, category, timeframe: opts.timeframe, prereleases: true, q: query, limit, offset, allFeeds: true }, err);
      return { ...res, query };
    }
  }

  /**
   * Full details for one release.
   * @param {number|string} ref numeric id or release URL
   */
  async getRelease(ref) {
    const id = parseReleaseId(ref);
    if (!id) throw new SinoSignalApiError(0, `Invalid release id "${ref}". Use a numeric id such as 380 or a URL like https://sinosignal.dev/releases/380.`);
    try {
      const body = await this.getJson(`/api/v1/releases/${id}`);
      return { source: 'api', release: body.release ?? body };
    } catch (err) {
      if (err instanceof SinoSignalApiError && err.status === 404) {
        throw new SinoSignalApiError(404, `Release ${id} not found.`, err.url);
      }
      // During snapshot fallback, ids without a pre-rendered snapshot return 5xx.
      if (this.snapshotFallback && err instanceof SinoSignalApiError && err.status >= 500) {
        throw new SinoSignalApiError(err.status, `Release ${id} is not available right now (HTTP ${err.status}). It may not exist, or the site is temporarily serving cached snapshots only.`, err.url);
      }
      throw err;
    }
  }

  // ---------------- Snapshot / RSS fallback ----------------

  async fetchRss(path) {
    const r = await this.rawGet(path, {}, 'application/rss+xml');
    if (r.status < 200 || r.status >= 300 || !/<rss/i.test(r.text)) {
      throw new SinoSignalApiError(r.status, `Could not load feed ${path} (HTTP ${r.status}).`, r.url);
    }
    return parseRss(r.text);
  }

  /**
   * Build a release list from the pre-rendered snapshot endpoints that stay
   * available when the filtered JSON API is degraded:
   *   /api/v1/releases (latest 20, full fields), /rss/latest.xml,
   *   /rss/company/:slug.xml, /rss/product/:slug.xml, plus the catalog for
   *   company/product metadata.
   */
  async snapshotReleases(f, cause) {
    const { companies, products } = await this.catalog();
    const productBySlug = new Map(products.map(p => [p.slug, p]));
    const productByName = new Map(products.map(p => [String(p.name).toLowerCase(), p]));
    const companyBySlug = new Map(companies.map(c => [c.slug, c]));

    if (f.company && !companyBySlug.has(f.company)) {
      throw new SinoSignalApiError(404, `Unknown company slug "${f.company}". Known: ${companies.map(c => c.slug).join(', ')}.`);
    }
    if (f.product && !productBySlug.has(f.product)) {
      throw new SinoSignalApiError(404, `Unknown product slug "${f.product}". Run "sinosignal products" to list product slugs.`);
    }

    /** @type {Map<number, any>} */
    const merged = new Map();
    const addJson = (list) => { for (const r of list) merged.set(r.id, { ...r }); };
    const addRss = (list, ctx) => {
      for (const it of list) {
        if (merged.has(it.id)) continue;
        const prod = ctx.product ?? (it.productName ? productByName.get(it.productName.toLowerCase()) : undefined);
        const comp = ctx.company ?? (prod ? companyBySlug.get(prod.company_slug) : undefined);
        merged.set(it.id, {
          id: it.id,
          company: comp ? { slug: comp.slug, name: comp.name } : null,
          product: prod ? { slug: prod.slug, name: prod.name, category: prod.category } : (it.productName ? { slug: null, name: it.productName } : null),
          version: null,
          title: it.title,
          summary: it.summary,
          published_at: it.published_at,
          source_url: null,
          url: it.url
        });
      }
    };

    const tasks = [];
    // The unfiltered JSON snapshot has the richest fields (version, source_url).
    tasks.push(this.getJson('/api/v1/releases').then(b => ({ kind: 'json', list: b.releases ?? b.items ?? [] })).catch(() => null));

    if (f.product) {
      tasks.push(this.fetchRss(`/rss/product/${f.product}.xml`).then(list => ({ kind: 'rss', list, ctx: { product: productBySlug.get(f.product) } })));
    } else if (f.company) {
      tasks.push(this.fetchRss(`/rss/company/${f.company}.xml`).then(list => ({ kind: 'rss', list, ctx: { company: companyBySlug.get(f.company) } })));
    } else if (f.allFeeds) {
      // Search: union every product feed for broader coverage.
      for (const p of products) {
        tasks.push(this.fetchRss(`/rss/product/${p.slug}.xml`).then(list => ({ kind: 'rss', list, ctx: { product: p } })).catch(() => null));
      }
      tasks.push(this.fetchRss('/rss/latest.xml').then(list => ({ kind: 'rss', list, ctx: {} })).catch(() => null));
    } else {
      tasks.push(this.fetchRss('/rss/latest.xml').then(list => ({ kind: 'rss', list, ctx: {} })).catch(() => null));
    }

    const results = (await Promise.all(tasks)).filter(Boolean);
    for (const r of results) if (r.kind === 'json') addJson(r.list);
    for (const r of results) if (r.kind === 'rss') addRss(r.list, r.ctx);

    let list = [...merged.values()];
    if (f.product) list = list.filter(r => r.product?.slug === f.product);
    if (f.company) list = list.filter(r => r.company?.slug === f.company);
    if (f.category) list = list.filter(r => r.product?.category === f.category);
    if (f.timeframe) {
      const cutoff = timeframeCutoff(f.timeframe);
      list = list.filter(r => (Date.parse(r.published_at || '') || 0) >= cutoff);
    }
    if (!f.prereleases) list = list.filter(r => !looksLikePrerelease(r));
    if (f.q) {
      const terms = f.q.toLowerCase().split(/\s+/).filter(Boolean);
      list = list.filter(r => {
        const hay = `${r.title || ''} ${r.summary || ''} ${r.product?.name || ''} ${r.company?.name || ''} ${r.version || ''}`.toLowerCase();
        return terms.every(t => hay.includes(t));
      });
    }
    list.sort(byNewest);
    const total = list.length;
    const page = list.slice(f.offset, f.offset + f.limit);
    return {
      source: 'snapshot',
      fallback_reason: cause?.message,
      total,
      limit: f.limit,
      offset: f.offset,
      count: page.length,
      releases: page,
      notice: 'The filtered JSON API was unavailable, so results were assembled from the public SinoSignal snapshot feeds (RSS + latest JSON). Coverage is limited to the most recent items in those feeds.'
    };
  }
}

export function createClient(config = {}) {
  return new SinoSignalClient(config);
}
