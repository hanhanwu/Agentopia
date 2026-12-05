import { describe, expect, it } from 'vitest';
import { parseTrustScores, projectTrustScores } from './trust-scores.ts';
import { parseV23Display } from './trust-v23.ts';

import { scoreFixture } from './trust-scores.fixture.ts';

describe('score-only public contract', () => {
  it.each(['partial','available','unavailable','static_only','not_selected'])('selects one score for %s evidence and keeps measured zero', status => {
    const mode = (score: number, dynamic_status: string) => ({
      score_display: {score,ratio:score/100,maximum:100,rating:'Good',color:'#ffd166'},
      dimensions: Object.fromEntries(['connection','interaction','security'].map(key => [key, {
        score_display:{score,ratio:score/100,maximum:100,rating:'Good',color:'#ffd166'},
        dynamic_status,positive_reasons:[],negative_reasons:[],tips:[],blocked:false,
      }])),
    });
    const display = parseV23Display({version:'2.3',modes:{static:mode(73.3,'not_selected'),combined:mode(0,status)}});
    const result = projectTrustScores('https://example.com/mcp','2026-12-05T00:00:00Z',display);
    const dynamic = ['partial','available'].includes(status);
    expect(result.mode).toBe(dynamic ? 'combined' : 'static');
    expect(result.score).toBe(dynamic ? 0 : 73.3);
    expect(result).not.toHaveProperty('modes');
    expect(parseTrustScores(result)).toEqual(result);
  });
  it('preserves unavailable values and strips nested private data', () => {
    const source = scoreFixture();
    Object.assign(source, { private: 'PRIVATE_SENTINEL' });
    Object.assign(source.dimensions.security, { score: null, private: 'PRIVATE_SENTINEL' });
    const result = parseTrustScores(source);
    expect(result.dimensions.security.score).toBeNull();
    expect(JSON.stringify(result)).not.toContain('PRIVATE_SENTINEL');
  });
  it('rejects non-finite scores, invalid evidence states and unsupported contracts', () => {
    for (const mutate of [
      (p: ReturnType<typeof scoreFixture>) => { p.score = NaN; },
      (p: ReturnType<typeof scoreFixture>) => { p.dimensions.connection.dynamic_status = 'invented'; },
      (p: ReturnType<typeof scoreFixture>) => { p.scoring_version = 'old'; },
      (p: ReturnType<typeof scoreFixture>) => { p.assessed_at = 'yesterday'; },
      (p: ReturnType<typeof scoreFixture>) => { Object.assign(p.dimensions.connection, { score: null }); Object.assign(p.dimensions.security, { score: null }); },
    ]) {
      const p = scoreFixture(); mutate(p); expect(() => parseTrustScores(p)).toThrow();
    }
  });
});
