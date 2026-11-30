import { describe, expect, it } from 'vitest';
import { gaugeColor, renderTrustGauge, renderTrustRadar } from './trust-charts.ts';
import { parseV23Display } from './trust-v23.ts';

describe('shared trust charts', () => {
  it.each([[0,'#f87171'],[.24999,'#f87171'],[.25,'#ffad5c'],[.49999,'#ffad5c'],[.5,'#ffd166'],[.74999,'#ffd166'],[.75,'#9be477'],[1,'#9be477']] as const)('uses the full arch progress color at %s', (progress,color) => {
    expect(gaugeColor(progress)).toBe(color);
  });
  it('keeps zero liquid hidden and renders a PDF final frame using the same color mapping', () => {
    const view={score:60,ratio:.6,maximum:100,rating:'Good',color:'#000000'};
    expect(renderTrustGauge(view,'static',false)).toContain('stroke="#ffd166"');
    expect(renderTrustGauge({...view,score:0,ratio:0},'zero',false)).toContain('visibility="hidden"');
    expect(renderTrustGauge(view)).toContain('visibility="hidden"');
    expect(renderTrustGauge(view,'combined',false)).toContain('href="#combined"');
  });
  it('preserves website interactions while excluding interactive elements from PDF charts', () => {
    const display={score:60,ratio:.6,maximum:100,rating:'Good',color:'#ffd166'};
    const card={score_display:display,positive_reasons:[],negative_reasons:[],tips:[],blocked:false,dynamic_status:'partial'};
    const mode={score_display:display,dimensions:{connection:card,interaction:card,security:card}};
    const selected=parseV23Display({version:'2.3',modes:{static:mode,combined:mode}}).modes.static;
    expect(renderTrustRadar(selected,true,'interaction')).toContain('aria-expanded="true"');
    expect(renderTrustRadar(selected,true)).toContain('role="button"');
    expect(renderTrustRadar(selected)).not.toContain('role="button"');
    expect(renderTrustRadar(selected)).not.toContain('trust-radar__hit');
  });
});
