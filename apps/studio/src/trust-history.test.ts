import {describe,expect,it} from 'vitest';
import {historyMonths,parseTrustHistory,selectedHistoryPoints,type TrustHistory,type HistoryValue} from './trust-history.ts';
import {renderTrustHistory} from './trust-history-chart.ts';
const measured=(score:number):HistoryValue=>({score,source:'measured',source_month:'2026-12',observed_at:'2026-12-03T12:00:00Z',origin:'measured'});
const sample:TrustHistory={version:'2.3',through:'2026-12',points:[{month:'2026-12',static:measured(0),combined:measured(71.8)}]};
describe('single-score monthly history',()=>{
  it('starts in July2026, preserves zero and prefers measured combined evidence',()=>{
    expect(historyMonths('2026-12')).toEqual(['2026-07','2026-08','2026-09','2026-10','2026-11','2026-12']);
    expect(parseTrustHistory({...sample,private:'SECRET'})).toEqual(sample);
    const data=structuredClone(sample);data.points[0].combined.score=0;
    expect(selectedHistoryPoints(data)[0]).toMatchObject({mode:'combined',value:{score:0}});
    expect(renderTrustHistory(data)).toContain('Static + Dynamic: 0.0');
    expect(renderTrustHistory(data).match(/<circle[^>]+filter=/gu)).toHaveLength(1);
  });
  it('rejects invalid scores, duplicate months, fabricated measured provenance and basis',()=>{
    for(const bad of [-1,101,NaN,'71']){
      const data=structuredClone(sample);data.points[0].static.score=bad as number;
      expect(()=>parseTrustHistory(data)).toThrow();
    }
    expect(()=>parseTrustHistory({...sample,points:[sample.points[0],sample.points[0]]})).toThrow();
    const data=structuredClone(sample);data.points[0].static.observed_at=null;
    expect(()=>parseTrustHistory(data)).toThrow();
    const invalid=structuredClone(sample);Object.assign(invalid.points[0].combined,{basis:'unknown'});
    expect(()=>parseTrustHistory(invalid)).toThrow();
  });
  it('breaks paths across missing months and prints only selected provenance',()=>{
    const data=structuredClone(sample);
    data.points.unshift({month:'2026-07',static:{...measured(70),source:'historical'},combined:{...measured(60),source:'estimated',origin:'estimated',observed_at:null,basis:'combined'}});
    expect(renderTrustHistory(data)).not.toContain('class="trust-history-line"');
    const pdf=renderTrustHistory(data,true);
    expect(pdf).toContain('60.0*');expect(pdf).not.toContain('70.0†');
    expect(pdf).toContain('Estimated');expect(pdf).not.toContain('* Estimated');expect(pdf).not.toContain('† Fallback');
    expect(pdf).toContain('viewBox="0 0 536 580"');
    expect(pdf).not.toMatch(/<text[^>]*>Monthly trust scores/u);
    expect(pdf).not.toContain('History unavailable');expect(pdf).toContain('nearhalo');
  });
  it('uses blue for Static substitutions, including their estimated and historical descendants',()=>{
    const data=structuredClone(sample);
    data.points[0].combined={...measured(71.8),source:'static',basis:'static'};
    data.points.unshift({month:'2026-07',static:measured(42),combined:{...measured(60),source:'estimated',origin:'estimated',observed_at:null}});
    expect(selectedHistoryPoints(data).map(p=>p.mode)).toEqual(['static','static']);
    const svg=renderTrustHistory(data);
    expect(svg).not.toMatch(/<text[^>]*>Static/u);
    expect(svg).toContain('Static: 42.0');expect(svg).not.toContain('Static + Dynamic:');
    expect(svg.match(/stroke="#61c7ff" stroke-width="2" filter=/gu)).toHaveLength(2);
    const carried=structuredClone(data);carried.points[1].combined.source='historical';
    expect(selectedHistoryPoints(carried)[1].mode).toBe('static');
  });
  it('uses one colored segment per adjacent pair, falling back to this month’s Static',()=>{
    const data=structuredClone(sample);
    data.points.unshift({month:'2026-11',static:measured(68),combined:{...measured(81),source:'historical',basis:'combined'}});
    expect(selectedHistoryPoints(data).map(p=>p.mode)).toEqual(['static','combined']);
    expect(renderTrustHistory(data).match(/class="trust-history-line"/gu)).toHaveLength(1);
    expect(renderTrustHistory(data)).toContain('stroke="#45ff8a" stroke-width="3"');
  });
  it('conservatively uses Static for an estimate with an untraceable basis',()=>{
    const data=structuredClone(sample);Object.assign(data.points[0].combined,{source:'estimated',origin:'estimated',observed_at:null});
    expect(selectedHistoryPoints(data)[0].mode).toBe('static');
  });
});
