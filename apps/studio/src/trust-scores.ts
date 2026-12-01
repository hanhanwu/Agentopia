import { parseV23Display, type V23Display } from './trust-v23.ts';

/** Score-only integration contract. Neither collection nor this projection calls an LLM. */
export type TrustScores = {
  schema_version: '2.0';
  scoring_version: '2.3';
  subject: { endpoint: string };
  assessed_at: string;
  dynamic_evidence_source: 'retained';
  modes: Record<'static' | 'combined', {
    score: number | null;
    dimensions: Record<'connection' | 'interaction' | 'security', {
      score: number | null;
      dynamic_status: string;
    }>;
  }>;
};

export function projectTrustScores(endpoint: string, assessedAt: string, display: V23Display): TrustScores {
  const validated = parseV23Display(display);
  const mode = (name: 'static' | 'combined') => {
    const source = validated.modes[name];
    const dimension = (key: 'connection' | 'interaction' | 'security') => ({
      score: source.dimensions[key].score_display.score,
      dynamic_status: source.dimensions[key].dynamic_status,
    });
    return { score: source.score_display.score, dimensions: {
      connection: dimension('connection'), interaction: dimension('interaction'), security: dimension('security'),
    } };
  };
  return { schema_version: '2.0', scoring_version: '2.3', subject: { endpoint }, assessed_at: assessedAt,
    dynamic_evidence_source: 'retained', modes: { static: mode('static'), combined: mode('combined') } };
}

/** Revalidate and allowlist every public value at each proxy boundary. */
export function parseTrustScores(value: unknown): TrustScores {
  const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  const invalid = (): never => { throw new Error('Invalid score-only response.'); };
  if (!record(value) || value.schema_version !== '2.0' || value.scoring_version !== '2.3'
      || value.dynamic_evidence_source !== 'retained' || !record(value.subject)
      || typeof value.subject.endpoint !== 'string' || typeof value.assessed_at !== 'string'
      || !/^\d{4}-\d{2}-\d{2}T/u.test(value.assessed_at) || !Number.isFinite(Date.parse(value.assessed_at))
      || !record(value.modes)) return invalid();
  const score = (v: unknown): number | null => {
    if (v === null || typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100) return v;
    return invalid();
  };
  const mode = (name: 'static' | 'combined') => {
    const source = value.modes as Record<string, unknown>;
    const item = source[name];
    if (!record(item) || !record(item.dimensions)) return invalid();
    const dimension = (key: 'connection' | 'interaction' | 'security') => {
      const d = (item.dimensions as Record<string, unknown>)[key];
      if (!record(d) || typeof d.dynamic_status !== 'string'
          || !['not_selected', 'static_only', 'unavailable', 'partial', 'available'].includes(d.dynamic_status)) return invalid();
      return { score: score(d.score), dynamic_status: d.dynamic_status };
    };
    const dimensions = { connection: dimension('connection'), interaction: dimension('interaction'), security: dimension('security') };
    const overall = score(item.score);
    if (overall !== null && Object.values(dimensions).filter(d => d.score !== null).length < 2) return invalid();
    return { score: overall, dimensions };
  };
  return { schema_version: '2.0', scoring_version: '2.3', subject: { endpoint: value.subject.endpoint },
    assessed_at: value.assessed_at, dynamic_evidence_source: 'retained', modes: { static: mode('static'), combined: mode('combined') } };
}
