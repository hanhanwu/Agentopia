/** Public selected-score contract shared by Studio's bridge and the SDK. */
export type TrustScores = {
  schema_version: '3.0';
  scoring_version: '2.3';
  subject: { endpoint: string };
  assessed_at: string;
  dynamic_evidence_source: 'retained';
  mode: 'static' | 'combined';
  score: number | null;
  dimensions: Record<'connection' | 'interaction' | 'security', {
    score: number | null;
    dynamic_status: string;
  }>;
};

/** Revalidate and allowlist every public value at each proxy boundary. */
export function parseTrustScores(value: unknown): TrustScores {
  const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  const invalid = (): never => { throw new Error('Invalid score-only response.'); };
  if (!record(value) || value.schema_version !== '3.0' || value.scoring_version !== '2.3'
      || value.dynamic_evidence_source !== 'retained' || !record(value.subject)
      || typeof value.subject.endpoint !== 'string' || typeof value.assessed_at !== 'string'
      || !/^\d{4}-\d{2}-\d{2}T/u.test(value.assessed_at) || !Number.isFinite(Date.parse(value.assessed_at))
      || !['static', 'combined'].includes(String(value.mode)) || !record(value.dimensions)) return invalid();
  const score = (v: unknown): number | null => {
    if (v === null || typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100) return v;
    return invalid();
  };
  const dimension = (key: 'connection' | 'interaction' | 'security') => {
    const d = (value.dimensions as Record<string, unknown>)[key];
    if (!record(d) || typeof d.dynamic_status !== 'string'
        || !['not_selected', 'static_only', 'unavailable', 'partial', 'available'].includes(d.dynamic_status)) return invalid();
    return { score: score(d.score), dynamic_status: d.dynamic_status };
  };
  const dimensions = { connection: dimension('connection'), interaction: dimension('interaction'), security: dimension('security') };
  const overall = score(value.score);
  const dynamic = Object.values(dimensions).some(d => ['partial', 'available'].includes(d.dynamic_status));
  if (overall !== null && Object.values(dimensions).filter(d => d.score !== null).length < 2
      || (value.mode === 'combined') !== dynamic) return invalid();
  return { schema_version: '3.0', scoring_version: '2.3', subject: { endpoint: value.subject.endpoint },
    assessed_at: value.assessed_at, dynamic_evidence_source: 'retained', mode: value.mode as TrustScores['mode'], score: overall, dimensions };
}
