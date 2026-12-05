/** Monthly display records are separate from the current scoring calculation. */
export type HistorySource = 'measured' | 'estimated' | 'historical' | 'static' | 'pending';
export type HistoryValue = {
  score: number | null;
  source: HistorySource;
  source_month: string | null;
  observed_at: string | null;
  origin: 'measured' | 'estimated' | 'pending';
  basis?: 'static' | 'combined';
};
export type HistoryPoint = { month: string; static: HistoryValue; combined: HistoryValue };
export type TrustHistory = { version: '2.3'; through: string; points: HistoryPoint[] };
export const HISTORY_START = '2026-07';
const month = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/u.test(value);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const invalid = (): never => { throw new Error('Invalid monthly trust history.'); };
export function historyMonths(through: string): string[] {
  if (!month(through) || through < HISTORY_START) return invalid();
  const result: string[] = [];
  const end = new Date(`${through}-01T00:00:00Z`);
  for (const date = new Date(`${HISTORY_START}-01T00:00:00Z`); date <= end; date.setUTCMonth(date.getUTCMonth() + 1)) {
    if (result.length >= 600) return invalid();
    result.push(date.toISOString().slice(0, 7));
  }
  return result;
}
export function parseTrustHistory(value: unknown): TrustHistory {
  if (!object(value) || value.version !== '2.3' || !month(value.through) || !Array.isArray(value.points) || value.points.length > 600) return invalid();
  const allowed = new Set(historyMonths(value.through));
  const seen = new Set<string>();
  const item = (value: unknown): HistoryValue => {
    if (!object(value) || !['measured','estimated','historical','static','pending'].includes(String(value.source))
        || !['measured','estimated','pending'].includes(String(value.origin))
        || (value.basis !== undefined && !['static','combined'].includes(String(value.basis)))
        || !(value.score === null || typeof value.score === 'number' && Number.isFinite(value.score) && value.score >= 0 && value.score <= 100)
        || !(value.source_month === null || month(value.source_month))
        || !(value.observed_at === null || typeof value.observed_at === 'string' && /^\d{4}-\d{2}-\d{2}T/u.test(value.observed_at) && Number.isFinite(Date.parse(value.observed_at)))
        || (value.score === null) !== (value.source === 'pending')
        || (value.source === 'measured' && (value.origin !== 'measured' || value.observed_at === null))
        || (value.source === 'estimated' && (value.origin !== 'estimated' || value.observed_at !== null))) return invalid();
    return { score: value.score as number | null, source: value.source as HistorySource,
      source_month: value.source_month as string | null, observed_at: value.observed_at as string | null, origin: value.origin as HistoryValue['origin'],
      ...(value.basis === undefined ? {} : {basis: value.basis as 'static' | 'combined'}) };
  };
  const points = value.points.map(point => {
    if (!object(point) || !month(point.month) || !allowed.has(point.month) || seen.has(point.month)) return invalid();
    seen.add(point.month);
    return { month: point.month, static: item(point.static), combined: item(point.combined) };
  }).sort((a,b) => a.month.localeCompare(b.month));
  return {version: '2.3', through: value.through, points};
}
/** Resolve one monthly value without treating a static substitution as dynamic evidence. */
export function selectedHistoryPoints(history: TrustHistory): {month: string; mode: 'static' | 'combined'; value: HistoryValue}[] {
  const indexed = new Map(history.points.map(point => [point.month, point]));
  const combinedBasis = (point: HistoryPoint, seen = new Set<string>()): boolean => {
    const value = point.combined;
    if (value.score === null || value.source === 'static') return false;
    if (value.basis) return value.basis === 'combined';
    if (value.source === 'measured') return true;
    // Old estimates/fallbacks did not record their basis. Follow their saved source,
    // rather than guessing from score equality or the current assessment's mode.
    if (!value.source_month || seen.has(point.month)) return false;
    seen.add(point.month);
    const source = indexed.get(value.source_month);
    return source ? combinedBasis(source, seen) : false;
  };
  return history.points.map(point => {
    const combined = combinedBasis(point);
    const mode = combined && (point.combined.source !== 'historical' || point.static.score === null) ? 'combined' : 'static';
    return {month: point.month, mode, value: point[mode]};
  });
}
export function historySourceLabel(value: HistoryValue): string {
  return value.source === 'measured' ? 'Measured' : value.source === 'estimated' ? 'Estimated'
    : value.source === 'historical' ? `Historical fallback${value.origin === 'estimated' ? ' from estimate' : ''}`
    : value.source === 'static' ? `Static fallback${value.origin === 'estimated' ? ' from estimate' : ''}` : 'Pending';
}
