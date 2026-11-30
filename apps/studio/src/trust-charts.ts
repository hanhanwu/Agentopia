/** Canonical website and PDF chart geometry. These render display values only. */
import { escapeMarkup } from './markup.ts';
import { TRUST_DIMENSIONS, DIMENSION_LABELS, type ScoreDisplay, type V23Display, type TrustDimension } from './trust-v23.ts';

export function gaugeColor(progress: number): string {
  return progress < .25 ? '#f87171' : progress < .5 ? '#ffad5c' : progress < .75 ? '#ffd166' : '#9be477';
}

export function renderTrustGauge(view: ScoreDisplay, id = 'score-arc', animated = true): string {
  return `<svg class="trust-score-gauge" viewBox="0 0 500 314" role="img" aria-label="${escapeMarkup(`Score ${view.score} of ${view.maximum}. ${view.rating ?? ''}`)}">
        <defs><path id="${escapeMarkup(id)}" d="M78 272 A172 172 0 0 1 422 272" pathLength="100"/></defs>
        <path d="M64 272 A186 186 0 0 1 436 272 A14 14 0 0 1 408 272 A158 158 0 0 0 92 272 A14 14 0 0 1 64 272 Z" fill="none" stroke="#7d9cae" stroke-opacity=".55" stroke-width="1.5"/>
        <g fill="none" stroke-linecap="round" class="trust-liquid" visibility="${animated || !view.ratio ? 'hidden' : 'visible'}">
          <use href="#${escapeMarkup(id)}" class="trust-liquid__fill" stroke-width="28" ${animated ? '' : `stroke="${gaugeColor(view.ratio)}" stroke-dasharray="${view.ratio * 100} 100"`}/>
          <use href="#${escapeMarkup(id)}" class="trust-liquid__sheen" transform="translate(0 -5)" stroke="white" stroke-opacity=".23" stroke-width="3" ${animated ? '' : `stroke-dasharray="${view.ratio * 100} 100"`}/>
        </g>
        <g fill="none" stroke="#8aa5b8" stroke-opacity=".8" stroke-width="1.5">
          <path d="M138.2771 160.2771 L118.4781 140.4781 M250 114 L250 86 M361.7229 160.2771 L381.5219 140.4781"/>
        </g>
        <g fill="#8aa5b8" font-size="14" font-weight="600" text-anchor="middle">
          <text x="48.5943" y="180.575">Poor</text><text x="166.575" y="62.5943">Fair</text>
          <text x="333.425" y="62.5943">Good</text><text x="451.4057" y="180.575">Very Good</text>
        </g>
        <text x="250" y="238" text-anchor="middle" fill="#c9efff" font-size="68" font-weight="750">${view.score ?? '—'}</text>
        <text x="250" y="286" text-anchor="middle" fill="#61c7ff" font-size="36" font-weight="600">${view.rating ?? ''}</text>
        <g fill="#8aa5b8" font-size="18" font-weight="600" text-anchor="middle"><text x="78" y="312">0</text><text x="422" y="312">${view.maximum}</text></g>
      </svg>`;
}

export function renderTrustRadar(selected: V23Display['modes']['static'], interactive = false, activeDimension: TrustDimension | null = null): string {
  const view = selected.score_display;
  const point = (score: number | null, index: number) => {
  const angle = (-90 + index * 120) * Math.PI / 180;
  const radius = (score ?? 0) / 100 * 140;
  return [250 + Math.cos(angle) * radius, 226 + Math.sin(angle) * radius];
};
  const points = TRUST_DIMENSIONS.map((d, i) => point(selected.dimensions[d].score_display.score ?? 100, i));
  const radarLabels = [[250, 50, 74], [434, 328, 352], [66, 328, 352]];
  return `<svg class="trust-radar" viewBox="0 0 500 380" aria-label="Connection, Capability and Security scores" style="--score-color:${view.color}">
        <g fill="none" stroke="#29445b" stroke-width="1">${[35,70,105,140].map(r => `<circle cx="250" cy="226" r="${r}"/>`).join('')}
        ${TRUST_DIMENSIONS.map((_, i) => {const [x,y] = point(100, i); return `<path d="M250 226L${x} ${y}"/>`;}).join('')}</g>
        ${TRUST_DIMENSIONS.every(d => selected.dimensions[d].score_display.score !== null) ? `<polygon class="trust-radar__area" points="${points.map(p => p.join(',')).join(' ')}"/>` : ''}
        ${TRUST_DIMENSIONS.map((d, i) => {
          const value = selected.dimensions[d].score_display.score;
          const [x,y] = points[i], [lx,ly,vy] = radarLabels[i];
          return `<text class="trust-radar__label" x="${lx}" y="${ly}">${DIMENSION_LABELS[d]}</text><text class="trust-radar__value" x="${lx}" y="${vy}">${value === null ? '—' : value.toFixed(1)}</text>
          <g ${interactive ? `role="button" tabindex="0" data-dimension="${d}" aria-label="${DIMENSION_LABELS[d]} ${value ?? 'unavailable'}: reasons and improvement tips" aria-controls="trust-mochi-chat" aria-expanded="${activeDimension === d}"` : ''}>
            ${interactive ? `<circle class="trust-radar__hit" cx="${x}" cy="${y}" r="22"/>` : ''}
            <circle class="trust-radar__point" cx="${x}" cy="${y}" r="4" ${value === null ? 'style="fill:#030b12;stroke:#7d9cae"' : ''}/>
          </g>`;
        }).join('')}
      </svg>`;
}
