import { escapeMarkup as esc } from './markup.ts';
import { historyMonths, historySourceLabel, selectedHistoryPoints, type TrustHistory } from './trust-history.ts';

/** Approved PDF plot geometry, in the review SVG's coordinate system. */
export const HISTORY_PDF_LAYOUT = {width:536,height:580,x:70,y:72,plotWidth:408,plotHeight:400} as const;

/** Canonical monthly geometry: website500x692; compact PDF536x580. */
export function renderTrustHistory(history: TrustHistory, pdf = false, id = 'monthly-history'): string {
  const months = historyMonths(history.through), count = months.length;
  const x = pdf ? HISTORY_PDF_LAYOUT.x : 54, y = pdf ? HISTORY_PDF_LAYOUT.y : 144,
    w = pdf ? HISTORY_PDF_LAYOUT.plotWidth : 408, h = pdf ? HISTORY_PDF_LAYOUT.plotHeight : 470;
  const fs = pdf ? 20 : 13;
  const keys = ['static','combined'] as const;
  const colors = {static:'#61c7ff',combined:'#45ff8a'}, names = {static:'Static',combined:'Static + Dynamic'};
  const indexed = new Map(selectedHistoryPoints(history).map(point => [point.month, point]));
  const xx = (i: number) => x + (count === 1 ? w / 2 : i * w / (count - 1));
  const text = (tx: number, ty: number, value: string, color = '#a7cadf', anchor = 'start', size = fs, weight?: number) =>
    `<text x="${tx}" y="${ty}" fill="${color}" font-size="${size}"${weight ? ` font-weight="${weight}"` : ''} text-anchor="${anchor}">${esc(value)}</text>`;
  const label = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleString('en-US',{month:'short',timeZone:'UTC'});
  const filters = keys.map(key => `<filter id="${esc(id)}-${key}-line" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB">
    <feGaussianBlur in="SourceGraphic" stdDeviation="2.5" result="blur"/><feFlood flood-color="${colors[key]}" flood-opacity=".65"/><feComposite in2="blur" operator="in"/>
    <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <filter id="${esc(id)}-${key}-point" x="-200%" y="-200%" width="500%" height="500%" color-interpolation-filters="sRGB">
    <feGaussianBlur in="SourceGraphic" stdDeviation="9" result="wideblur"/><feFlood flood-color="${colors[key]}" flood-opacity=".65"/><feComposite in2="wideblur" operator="in" result="widehalo"/>
    <feGaussianBlur in="SourceGraphic" stdDeviation="3.5" result="nearblur"/><feFlood flood-color="${colors[key]}"/><feComposite in2="nearblur" operator="in" result="nearhalo"/>
    <feMerge><feMergeNode in="widehalo"/><feMergeNode in="nearhalo"/><feMergeNode in="nearhalo"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`).join('');
  const grid=[0,25,50,75,100].map(value=>{
    const yy=y+h*(1-value/100);
    return `<path d="M${x} ${yy}H${x+w}" stroke="#29445b" opacity=".7"/>${text(x-16,yy+fs*.34,String(value),'#a7cadf','end')}`;
  }).join('');
  const stride=Math.max(1,Math.ceil(count/12));
  const ticks=months.map((m,i)=>{
    if(i%stride && i!==count-1 && !m.endsWith('-01'))return '';
    const year=months[0].slice(0,4)!==history.through.slice(0,4) && (i===0||m.endsWith('-01')) ? ` '${m.slice(2,4)}` : '';
    return `<path d="M${xx(i)} ${y+h}v6" stroke="#456278"/>${text(xx(i),y+h+(pdf?34:24),label(m)+year,'#a7cadf','middle')}`;
  }).join('');
  let lines='', dots='';
  let previous: {x:number;y:number} | null = null;
  months.forEach((month,i)=>{
    const selected=indexed.get(month), value=selected?.value;
    if(!selected || value?.score==null){previous=null;return;}
    const key=selected.mode, px=xx(i), py=y+h*(1-value.score/100);
    if(previous) lines+=`<path class="trust-history-line" d="M${previous.x} ${previous.y}L${px} ${py}" fill="none" stroke="${colors[key]}" stroke-width="${pdf?4:3}" stroke-linecap="round" filter="url(#${esc(id)}-${key}-line)"/>`;
    previous={x:px,y:py};
    const description=`${month} · ${names[key]}: ${value.score.toFixed(1)} · ${historySourceLabel(value)}${value.observed_at?` · Assessed ${value.observed_at}`:''}${value.source_month?` · Source month ${value.source_month}`:''}`;
    dots+=`<g role="img" tabindex="${pdf?'-1':'0'}" aria-label="${esc(description)}"><title>${esc(description)}</title>
      <circle cx="${px}" cy="${py}" r="${pdf?8:7}" fill="${key==='static'?'#d5f4ff':'#d7ffe4'}" stroke="${colors[key]}" stroke-width="2" filter="url(#${esc(id)}-${key}-point)"/>
      <circle cx="${px}" cy="${py}" r="3.2" fill="${key==='static'?'#f6fdff':'#f3fff6'}" pointer-events="none"/></g>`;
    if(pdf){
      const marker=value.source==='estimated'?'*':['historical','static'].includes(value.source)?'†':'';
      dots+=text(px,py-24,value.score.toFixed(1)+marker,colors[key],i===0?'start':i===count-1?'end':'middle',20,600);
    }
  });
  return `<svg class="trust-history-chart" viewBox="0 0 ${pdf?`${HISTORY_PDF_LAYOUT.width} ${HISTORY_PDF_LAYOUT.height}`:'500 692'}" preserveAspectRatio="xMidYMin meet" role="img" aria-label="Monthly trust scores from ${months[0]} to ${history.through}. Point details identify estimates and fallbacks. UTC calendar months." font-family="ui-monospace,SFMono-Regular,Menlo,monospace">
    <defs>${filters}</defs>${grid}
    ${pdf ? '' : `<path d="M${x} ${y}V${y+h}H${x+w}" fill="none" stroke="#456278"/>`}${ticks}
    ${text(x+w/2,y+h+(pdf?61:51),history.through.slice(0,4),'#a7cadf','middle')}${lines}${dots}
    </svg>`;
}
