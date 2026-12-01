import { describe, expect, it } from 'vitest';
import { parseTrustScores } from './trust-scores.ts';

import { scoreFixture } from './trust-scores.fixture.ts';

describe('score-only public contract', () => {
  it('preserves unavailable values and strips nested private data', () => {
    const source = scoreFixture();
    Object.assign(source, { private: 'PRIVATE_SENTINEL' });
    Object.assign(source.modes.combined.dimensions.security, { score: null, private: 'PRIVATE_SENTINEL' });
    const result = parseTrustScores(source);
    expect(result.modes.combined.dimensions.security.score).toBeNull();
    expect(JSON.stringify(result)).not.toContain('PRIVATE_SENTINEL');
  });
  it('rejects non-finite scores, invalid evidence states and unsupported contracts', () => {
    for (const mutate of [
      (p: ReturnType<typeof scoreFixture>) => { p.modes.static.score = NaN; },
      (p: ReturnType<typeof scoreFixture>) => { p.modes.static.dimensions.connection.dynamic_status = 'invented'; },
      (p: ReturnType<typeof scoreFixture>) => { p.scoring_version = 'old'; },
      (p: ReturnType<typeof scoreFixture>) => { p.assessed_at = 'yesterday'; },
      (p: ReturnType<typeof scoreFixture>) => { Object.assign(p.modes.static.dimensions.connection, { score: null }); Object.assign(p.modes.static.dimensions.security, { score: null }); },
    ]) {
      const p = scoreFixture(); mutate(p); expect(() => parseTrustScores(p)).toThrow();
    }
  });
});
