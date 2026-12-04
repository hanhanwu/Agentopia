import {describe,expect,it} from 'vitest';
import {historyMonths,parseTrustHistory,type TrustHistory} from './trust-history.ts';
import {renderTrustHistory} from './trust-history-chart.ts';
const measured=(score:number)=>({score,source:'measured' as const,source_month:'2026-12',observed_at:'2026-12-03T12:00:00Z',origin:'measured' as const});
const sample:TrustHistory={version:'2.3',through:'2026-12',points:[{month:'2026-12',static:measured(0),combined:measured(71.8)}]};
describe('monthly history contract and charts',()=>{
  it('starts in July2026, retains zero and strips unexpected fields',()=>{
    expect(historyMonths('2026-12')).toEqual(['2026-07','2026-08','2026-09','2026-10','2026-11','2026-12']);
    expect(parseTrustHistory({...sample,private:'SECRET'})).toEqual(sample);
    expect(renderTrustHistory(sample)).toContain('Static: 0.0');
  });
  it('rejects invalid scores, duplicate months and fabricated measured provenance',()=>{
    for(const bad of [-1,101,NaN,'71']){
      const data=structuredClone(sample);data.points[0].static.score=bad as number;
      expect(()=>parseTrustHistory(data)).toThrow();
    }
    expect(()=>parseTrustHistory({...sample,points:[sample.points[0],sample.points[0]]})).toThrow();
    const data=structuredClone(sample);data.points[0].static.observed_at=null as unknown as string;
    expect(()=>parseTrustHistory(data)).toThrow();
  });
  it('breaks paths across missing months and marks PDF estimates and fallbacks',()=>{
    const data=structuredClone(sample);
    data.points.unshift({month:'2026-07',static:{...measured(70),source:'estimated',origin:'estimated',observed_at:null},combined:{...measured(60),source:'historical',origin:'estimated',observed_at:null}});
    const svg=renderTrustHistory(data);
    const paths=[...svg.matchAll(/class="trust-history-line" d="([^"]*)"/gu)];
    expect(paths).toHaveLength(2);expect(paths[0][1].match(/M/gu)).toHaveLength(2);expect(paths[0][1]).not.toContain('L');
    const pdf=renderTrustHistory(data,true);
    expect(pdf).toContain('70.0*');expect(pdf).toContain('60.0†');expect(pdf).toContain('* Estimated');expect(pdf).toContain('† Fallback');
    expect(svg).not.toContain('History unavailable');expect(svg).toContain('nearhalo');
  });
});
