import type { HistoryQuery, HistoryResponse } from '@funding-guard/contracts';
export function pageWhere(query: HistoryQuery) {
  return query.beforeAt && query.beforeId
    ? {
        OR: [
          { recordedAt: { lt: new Date(query.beforeAt) } },
          { recordedAt: new Date(query.beforeAt), id: { lt: query.beforeId } },
        ],
      }
    : {};
}
export function pageResult<R extends { id: string; recordedAt: Date }, T>(
  rows: R[],
  limit: number,
  map: (row: R) => T,
): HistoryResponse<T> {
  const visible = rows.slice(0, limit);
  const last = visible.at(-1);
  return {
    items: visible.map(map),
    next:
      rows.length > limit && last
        ? { beforeAt: last.recordedAt.toISOString(), beforeId: last.id }
        : null,
  };
}
