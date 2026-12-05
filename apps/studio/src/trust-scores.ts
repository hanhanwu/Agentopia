import { parseV23Display, preferredTrustMode, type V23Display } from './trust-v23.ts';

/** Score-only integration contract. Neither collection nor this projection calls an LLM. */
export { parseTrustScores, type TrustScores } from './trust-score-response.js';
import type { TrustScores } from './trust-score-response.js';

export function projectTrustScores(endpoint: string, assessedAt: string, display: V23Display): TrustScores {
  const validated = parseV23Display(display), mode = preferredTrustMode(validated);
  const source = validated.modes[mode];
  const dimension = (key: 'connection' | 'interaction' | 'security') => ({
    score: source.dimensions[key].score_display.score,
    dynamic_status: source.dimensions[key].dynamic_status,
  });
  const dimensions = { connection: dimension('connection'), interaction: dimension('interaction'), security: dimension('security') };
  return { schema_version: '3.0', scoring_version: '2.3', subject: { endpoint }, assessed_at: assessedAt,
    dynamic_evidence_source: 'retained', mode,
    score: Object.values(dimensions).filter(d => d.score !== null).length >= 2 ? source.score_display.score : null, dimensions };
}
