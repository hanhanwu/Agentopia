import { parseV23Display, type V23Display } from './trust-v23.ts';

/** Score-only integration contract. Neither collection nor this projection calls an LLM. */
export { parseTrustScores, type TrustScores } from './trust-score-response.js';
import type { TrustScores } from './trust-score-response.js';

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
