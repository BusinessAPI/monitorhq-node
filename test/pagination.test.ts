import { describe, expect, it } from 'vitest';
import { BASE, UUID, client, json, mockFetch, monitoringRow, page } from './helpers.js';

const row = (n: number) => ({ ...monitoringRow, uuid: `u${n}` });
const hist = (n: number) => ({ history_id: n, type: 'abn_registration', metadata: [] });

describe('listAll', () => {
  it('walks pages until links.next is null', async () => {
    const m = mockFetch(
      json(page([row(1), row(2)], `${BASE}/monitorings?page=2`, 1)),
      json(page([row(3)], `${BASE}/monitorings?page=3`, 2)),
      json(page([row(4)], null, 3)),
    );
    const seen: string[] = [];
    for await (const item of client(m).monitorings.listAll({ per_page: 2, risk_level: 'high' })) seen.push(item.uuid);
    expect(seen).toEqual(['u1', 'u2', 'u3', 'u4']);
    expect(m.calls.map((c) => new URL(c.url).searchParams.get('page'))).toEqual(['1', '2', '3']);
    expect(new URL(m.calls[0]!.url).searchParams.get('risk_level')).toBe('high');
  });

  it('stops on an empty page even if next is set', async () => {
    const m = mockFetch(json(page([], `${BASE}/monitorings?page=2`)));
    const seen = [];
    for await (const item of client(m).monitorings.listAll()) seen.push(item);
    expect(seen).toEqual([]);
    expect(m.calls).toHaveLength(1);
  });

  it('can be abandoned early without fetching more pages', async () => {
    const m = mockFetch(json(page([row(1), row(2)], `${BASE}/monitorings?page=2`)));
    for await (const item of client(m).monitorings.listAll()) {
      expect(item.uuid).toBe('u1');
      break;
    }
    expect(m.calls).toHaveLength(1);
  });
});

describe('historyAll', () => {
  it('walks history pages, keeping the filters', async () => {
    const m = mockFetch(json(page([hist(1), hist(2)], 'next')), json(page([hist(3)], null)));
    const ids: number[] = [];
    for await (const item of client(m).monitorings.historyAll(UUID, { detected_since: '2026-10-12T00:00:00Z' })) {
      ids.push(item.history_id);
      expect(item.metadata).toEqual({});
    }
    expect(ids).toEqual([1, 2, 3]);
    const [path, rawQuery] = m.calls[0]!.url.split('?') as [string, string];
    expect(path).toBe(`${BASE}/monitorings/${UUID}/history`);
    expect(rawQuery.split('&').sort()).toEqual(['detected_since=2026-10-12T00%3A00%3A00Z', 'page=1']);
    expect(m.calls[1]!.url).toContain('page=2');
    expect(m.calls[1]!.url).toContain('detected_since=');
  });
});
