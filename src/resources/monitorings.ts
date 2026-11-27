import { MonitorHQError } from '../errors.js';
import { normalizeDetail, normalizeHistoryItem, unwrapData } from '../normalize.js';
import type {
  AddMonitoringParams,
  BulkAddResult,
  BulkEntity,
  HistoryItem,
  HistoryParams,
  ListMonitoringsParams,
  MessageResult,
  Monitoring,
  MonitoringDetail,
  MonitoringMutationResult,
  Page,
  Report,
  ReportOptions,
  RiskLevel,
} from '../types.js';
import { Resource } from './base.js';

function uuidPath(uuid: string): string {
  if (typeof uuid !== 'string' || uuid.trim() === '') {
    throw new MonitorHQError('A monitoring uuid is required');
  }
  // Rejects '.', '..' and anything else that URL normalisation could turn into another endpoint.
  if (!/^[0-9a-fA-F-]{36}$/.test(uuid)) {
    throw new MonitorHQError('The monitoring uuid is not in uuid format (36 hex characters and dashes).');
  }
  return `/monitorings/${encodeURIComponent(uuid)}`;
}

function digits(value: string): string {
  return value.replace(/\s+/g, '');
}

function cleanIds<T extends { acn?: string; abn?: string }>(entity: T): T {
  const out = { ...entity };
  if (typeof out.acn === 'string') out.acn = digits(out.acn);
  if (typeof out.abn === 'string') out.abn = digits(out.abn);
  return out;
}

const DEFAULT_MAX_PAGES = 1000;

function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
    }
  }
  const plain = /filename\s*=\s*"([^"]*)"/.exec(header) ?? /filename\s*=\s*([^;]+)/.exec(header);
  return plain?.[1] ? plain[1].trim() : null;
}

export class MonitoringsResource extends Resource {
  async list(params: ListMonitoringsParams = {}): Promise<Page<Monitoring>> {
    const res = await this.http.request({ method: 'GET', path: '/monitorings', query: { ...params } });
    return res.json as Page<Monitoring>;
  }

  async *listAll(params: Omit<ListMonitoringsParams, 'page'> & { maxPages?: number } = {}): AsyncGenerator<Monitoring, void, undefined> {
    const { maxPages = DEFAULT_MAX_PAGES, ...filters } = params;
    const seen = new Set<string>();
    for (let page = 1; page <= maxPages; page++) {
      const result = await this.list({ ...filters, page });
      yield* result.data;
      const next = result.links?.next;
      if (!next || result.data.length === 0 || seen.has(next)) return;
      seen.add(next);
    }
  }

  async findByAcn(acn: string, options: { includeStopped?: boolean } = {}): Promise<Monitoring | null> {
    return this.#findBy({ acn: digits(acn) }, options);
  }

  async findByAbn(abn: string, options: { includeStopped?: boolean } = {}): Promise<Monitoring | null> {
    return this.#findBy({ abn: digits(abn) }, options);
  }

  async #findBy(filter: { acn: string } | { abn: string }, options: { includeStopped?: boolean }): Promise<Monitoring | null> {
    const active = await this.list({ ...filter, per_page: 1 });
    if (active.data[0]) return active.data[0];
    if (!options.includeStopped) return null;
    const stopped = await this.list({ ...filter, is_active: false, per_page: 1 });
    return stopped.data[0] ?? null;
  }

  async add(params: AddMonitoringParams): Promise<MonitoringMutationResult> {
    const res = await this.http.request({ method: 'POST', path: '/monitorings', body: cleanIds(params) });
    return res.json as MonitoringMutationResult;
  }

  async bulkAdd(entities: BulkEntity[]): Promise<BulkAddResult> {
    const res = await this.http.request({ method: 'POST', path: '/monitorings/bulk', body: { entities: entities.map(cleanIds) } });
    return res.json as BulkAddResult;
  }

  async get(uuid: string): Promise<MonitoringDetail> {
    const res = await this.http.request({ method: 'GET', path: uuidPath(uuid) });
    return normalizeDetail(unwrapData<MonitoringDetail>(res.json));
  }

  async history(uuid: string, params: HistoryParams = {}): Promise<Page<HistoryItem>> {
    const res = await this.http.request({ method: 'GET', path: `${uuidPath(uuid)}/history`, query: { ...params } });
    const page = res.json as Page<HistoryItem>;
    return { ...page, data: page.data.map(normalizeHistoryItem) };
  }

  async *historyAll(uuid: string, params: Omit<HistoryParams, 'page'> & { maxPages?: number } = {}): AsyncGenerator<HistoryItem, void, undefined> {
    const { maxPages = DEFAULT_MAX_PAGES, ...filters } = params;
    const seen = new Set<string>();
    for (let page = 1; page <= maxPages; page++) {
      const result = await this.history(uuid, { ...filters, page });
      yield* result.data;
      const next = result.links?.next;
      if (!next || result.data.length === 0 || seen.has(next)) return;
      seen.add(next);
    }
  }

  async update(uuid: string, params: { risk_level: RiskLevel }): Promise<MonitoringMutationResult> {
    const res = await this.http.request({ method: 'PUT', path: uuidPath(uuid), body: { risk_level: params.risk_level } });
    return res.json as MonitoringMutationResult;
  }

  async stop(uuid: string): Promise<MessageResult> {
    const res = await this.http.request({ method: 'DELETE', path: uuidPath(uuid) });
    return res.json as MessageResult;
  }

  async report(uuid: string, options: ReportOptions = {}): Promise<Report> {
    const query = options.includeRecent === undefined ? undefined : { include_recent: options.includeRecent };
    const res = await this.http.request({ method: 'GET', path: `${uuidPath(uuid)}/report`, query: query ?? {}, binary: true });
    return {
      data: res.bytes ?? new Uint8Array(),
      filename: filenameFromDisposition(res.headers.get('content-disposition')),
      contentType: res.headers.get('content-type') ?? 'application/pdf',
    };
  }
}
