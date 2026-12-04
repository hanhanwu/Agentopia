import { renderTrustHistory } from './trust-history-chart.ts';
import { gaugeColor, renderTrustGauge, renderTrustRadar } from './trust-charts.ts';
import { TRUST_DIMENSIONS, DIMENSION_LABELS, hasDynamicScores, type TrustDimension, type TrustMode } from './trust-v23.ts';
import { mountMochiChat } from './mochi-chat.ts';
import './entry-flow.css';
import {
  fetchTrustReport, watchTrustExplanations, resolveTrustInput,
  type SubjectType, type TrustReport,
} from './trust-score.ts';

import { escapeMarkup as escapeHTML } from './markup.ts';

const shield = '<path d="M16 3 27 7v9c0 7-11 13-11 13S5 23 5 16V7Z M10 16l4 4 8-9"/>';
const globe = '<circle cx="16" cy="16" r="12"/><ellipse cx="16" cy="16" rx="5" ry="12"/><path d="M4 16h24"/>';
const icon = (paths: string) => `<svg class="entry-action__icon" viewBox="0 0 32 32" aria-hidden="true">${paths}</svg>`;

export function mountEntryFlow(options: {
  root: HTMLElement;
  serviceArtwork: (variant: 1 | 2 | 3 | 4 | 5 | 6 | 7) => string;
  mcpLogo: string;
  mochiArtwork: () => string;
  onWorld: () => void;
}) {
  const { root, serviceArtwork, mcpLogo, mochiArtwork, onWorld } = options;
  const host = document.createElement('div');
  host.className = 'entry-flow';
  root.prepend(host);
  const scouts = [
    [108, 225, '#ffad5c'], [1212, 243, '#aa8cff'], [252, 675, '#9be477'],
    [1068, 657, '#61c7ff'], [660, 756, '#ff6fae'], [396, 135, '#5f8dff'], [924, 144, '#ffd166'],
  ] as const;
  host.innerHTML = `
    <section class="entry-splash" aria-label="Agentopia introduction">
      <div class="world-intro__logo" data-text="AGENTOPIA" aria-hidden="true">AGENTOPIA</div>
    </section>
    <section class="entry-portal" aria-label="Agentopia home" hidden>
      <div class="panel-heading"><h2 data-text="AGENTOPIA">AGENTOPIA</h2></div>
      <div class="entry-agent-field" aria-hidden="true">${scouts.map(([x, y, color], i) => `
        <span class="entry-scout" style="left:${x / 14.4}%;top:${y / 9}%;color:${color};--hop-delay:${-i * .42}s">
          <svg viewBox="0 0 276 270">${serviceArtwork((i + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7)}</svg>
        </span>`).join('')}
      </div>
      <div class="entry-actions">
        <button class="gold-button entry-action" type="button" data-open-trust>${icon(shield)}<span>Check Trust Score</span></button>
        <button class="gold-button entry-action" type="button" data-open-world>${icon(globe)}<span>Understand Agents’ World</span></button>
      </div>
    </section>
    <div class="trust-layout" data-trust-layout hidden>
    <main class="studio trust-screen" aria-label="Check Trust Score" hidden>
      <section class="world-panel" aria-label="Agentopia trust input">
        <div class="panel-heading"><h2 data-text="AGENTOPIA">AGENTOPIA</h2></div>
        <div class="world-frame trust-world-frame">
          <button class="gold-button trust-home" type="button" data-trust-home>← Home</button>
          <form class="trust-form" novalidate>
            <div class="trust-subjects" role="group" aria-label="Subject type">
              <button class="gold-button trust-subject" type="button" data-subject="agent" aria-pressed="false">
                <svg viewBox="0 0 276 270" aria-hidden="true">${serviceArtwork(4)}</svg><span>Agent</span>
              </button>
              <button class="gold-button trust-subject" type="button" data-subject="mcp" aria-pressed="false">
                <img src="${mcpLogo}" alt=""/><span>MCP Server</span>
              </button>
            </div>
            <div class="trust-input-slot"><input class="trust-input" name="identifier" aria-label="Identifier" placeholder="Example: https://server.com/mcp" autocomplete="off" spellcheck="false" required hidden disabled/></div>
            <div class="trust-submit-slot"><button class="gold-button trust-submit" type="submit" hidden disabled>Check Trust Score</button></div>
          </form>
        </div>
      </section>
      <aside class="inspector-panel" aria-labelledby="trust-skynet-title">
        <div class="inspector-heading"><h2 id="trust-skynet-title" data-text="SKYNET">SKYNET</h2></div>
        <div class="trust-report" aria-live="polite"></div>
      </aside>
    </main>
    <aside class="mochi-chat" aria-label="Chat with Mochi" hidden></aside></div>`;

  const portal = host.querySelector<HTMLElement>('.entry-portal')!;
  const splash = host.querySelector<HTMLElement>('.entry-splash')!;
  const screen = host.querySelector<HTMLElement>('.trust-screen')!;
  const form = host.querySelector<HTMLFormElement>('.trust-form')!;
  const input = form.querySelector<HTMLInputElement>('.trust-input')!;
  const submit = form.querySelector<HTMLButtonElement>('.trust-submit')!;
  const report = host.querySelector<HTMLElement>('.trust-report')!;
  const layout = host.querySelector<HTMLElement>('[data-trust-layout]')!;
  const chat = mountMochiChat({ layout, panel: host.querySelector<HTMLElement>('.mochi-chat')!, artwork: mochiArtwork, getReport: () => reportData, getMode: () => mode });
  let subject: SubjectType | null = null;
  let gaugeFrame = 0;
  let mode: TrustMode = 'static';
  let historySelected = false;
  let canShowCombined = false;
  let activeDimension: TrustDimension | null = null;
  let reportData: TrustReport | null = null;
  let pending: AbortController | null = null;
  let detailsPending: AbortController | null = null;

  function updateForm() {
    form.querySelectorAll<HTMLButtonElement>('[data-subject]').forEach(button => {
      button.classList.toggle('is-inactive', subject !== null && button.dataset.subject !== subject);
      button.setAttribute('aria-pressed', String(button.dataset.subject === subject));
    });
    input.hidden = subject === null;
    input.disabled = subject === null;
    submit.hidden = subject === null || input.value.trim().length === 0;
    submit.disabled = submit.hidden || pending !== null;
  }

  function clearReport() {
    chat.reset();
    pending?.abort(); pending = null; detailsPending?.abort(); detailsPending = null;
    cancelAnimationFrame(gaugeFrame); mode = 'static'; historySelected = false; delete report.dataset.view; activeDimension = null;
    canShowCombined = false;
    reportData = null; report.setAttribute('aria-busy', 'false');
    report.replaceChildren();
    report.dataset.state = 'empty';
    updateForm();
  }

  function showPortal(focus = true) {
    splash.hidden = true; layout.hidden = true; screen.hidden = true; portal.hidden = false; host.hidden = false;
    if (focus) portal.querySelector<HTMLButtonElement>('[data-open-trust]')!.focus({ preventScroll: true });
  }
  const splashTimer = window.setTimeout(() => showPortal(false), window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1300);

  function renderReport(data: TrustReport) {
    reportData = data;
    const { v23 } = data;
    if (!v23) { showStatus('A score is not available yet. Try checking this endpoint again later.', 'ready'); return; }
    canShowCombined = hasDynamicScores(v23);
    const selected = v23.modes[mode];
    const view = selected.score_display;
    if (!data.history && view.score === null && TRUST_DIMENSIONS.every(d => selected.dimensions[d].score_display.score === null)) {
      showStatus('More evidence is needed to show a trust score for this endpoint. Try again later or check another endpoint.', 'ready');
      return;
    }
    const showOverall = view.score !== null && TRUST_DIMENSIONS.filter(d => selected.dimensions[d].score_display.score !== null).length >= 2;
    report.dataset.state = 'ready';
    report.dataset.view = historySelected ? 'history' : mode;
    const tabs = `<div class="trust-score-pagination" role="tablist" aria-label="Trust score views">${availableViews().map(value =>
      `<button type="button" role="tab" data-mode="${value}" aria-label="${value === 'history' ? 'Monthly trust scores' : value === 'static' ? 'Static scores' : 'Static + Dynamic scores'}" aria-selected="${value === currentView()}" tabindex="${value === currentView() ? 0 : -1}"><span></span></button>`).join('')}</div>`;
    const history = data.history ?? {version: '2.3' as const, through: new Date().toISOString().slice(0,7), points: []};
    report.innerHTML = `
      <div class="trust-score-mode" role="status">${historySelected ? 'Monthly trust scores' : `Static${mode === 'combined' ? ' + <span>Dynamic</span>' : ''}`}</div>
      <div class="trust-report__body">
      ${historySelected ? `${renderTrustHistory(history)}${tabs}` : `${showOverall ? renderTrustGauge(view) : ''}${tabs}${renderTrustRadar(selected, true, layout.classList.contains('has-mochi') ? activeDimension : null)}`}
      </div>
      <button class="trust-mochi-launcher" type="button" data-ask-mochi aria-label="Ask Mochi" aria-expanded="false" aria-controls="trust-mochi-chat"><svg class="mochi-logo" viewBox="0 0 276 270" aria-hidden="true">${mochiArtwork()}</svg></button>`;
    if (activeDimension) refreshDimension();
    cancelAnimationFrame(gaugeFrame);
    if (historySelected || !showOverall) return;
    const liquid = report.querySelector<SVGGElement>('.trust-liquid')!;
    const fill = report.querySelector<SVGUseElement>('.trust-liquid__fill')!;
    const sheen = report.querySelector<SVGUseElement>('.trust-liquid__sheen')!;
    const draw = (progress: number) => {
      liquid.setAttribute('visibility', progress > 0 ? 'visible' : 'hidden');
      // Follow the liquid's position along the full arch, not the final score's color.
      const color = gaugeColor(progress);
      fill.setAttribute('stroke', color);
      for (const path of [fill, sheen]) {
        path.setAttribute('stroke-dasharray', '100 100');
        path.setAttribute('stroke-dashoffset', String(100 - progress * 100));
      }
    };
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !view.ratio) draw(view.ratio);
    else {
      const start = performance.now();
      const animate = (now: number) => {
        const t = Math.min(1, (now - start) / 2400); draw(t * view.ratio);
        if (t < 1) gaugeFrame = requestAnimationFrame(animate);
      };
      draw(0); gaugeFrame = requestAnimationFrame(animate);
    }
  }

  function loadExplanations(data: TrustReport) {
    if (data.explanations_status !== 'pending') return;
    const controller = new AbortController(); detailsPending = controller;
    const timeout = window.setTimeout(() => controller.abort(), 75000);
    void watchTrustExplanations(data, controller.signal, updated => {
      if (detailsPending !== controller || reportData?.export_id !== data.export_id) return;
      reportData = updated; if (activeDimension) refreshDimension();
    }).catch(() => {
      if (detailsPending !== controller || reportData?.export_id !== data.export_id) return;
      reportData.explanations_status = 'unavailable';
      if (reportData.v23) for (const mode of Object.values(reportData.v23.modes)) for (const dimension of Object.values(mode.dimensions))
        if (dimension.guidance_status === 'pending') dimension.guidance_status = 'unavailable';
      if (activeDimension) refreshDimension();
    }).finally(() => { window.clearTimeout(timeout); if (detailsPending === controller) detailsPending = null; });
  }

  function showStatus(message: string, state = 'error') {
    report.dataset.state = state;
    report.innerHTML = `<div class="trust-unavailable"><h3 id="trust-report-message">${escapeHTML(message)}</h3></div>`;
  }

  host.querySelector('[data-open-trust]')!.addEventListener('click', () => {
    subject = null; input.value = ''; input.removeAttribute('aria-invalid');
    input.placeholder = 'Example: https://server.com/mcp';
    clearReport();
    portal.hidden = true; layout.hidden = false; screen.hidden = false;
    form.querySelector<HTMLButtonElement>('[data-subject]')!.focus({ preventScroll: true });
  });
  host.querySelector('[data-open-world]')!.addEventListener('click', () => {
    window.clearTimeout(splashTimer); host.hidden = true; onWorld();
  });
  host.querySelector('[data-trust-home]')!.addEventListener('click', () => { clearReport(); showPortal(); });
  form.querySelectorAll<HTMLButtonElement>('[data-subject]').forEach(button => button.addEventListener('click', () => {
    const selected = button.dataset.subject as SubjectType;
    subject = subject === selected ? null : selected;
    input.value = ''; input.removeAttribute('aria-invalid');
    input.placeholder = subject === 'agent' ? 'Example: agent.example.com' : 'Example: https://server.com/mcp';
    clearReport();
    input.focus({ preventScroll: true });
  }));
  input.addEventListener('input', () => {
    input.removeAttribute('aria-invalid'); clearReport();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (subject === null || !input.value.trim() || pending !== null) return;
    clearReport();
    const result = resolveTrustInput(subject, input.value);
    if (result.status !== 'ready') {
      if (result.status === 'invalid') input.setAttribute('aria-invalid', 'true');
      showStatus(result.message, result.status); return;
    }
    const controller = new AbortController(); pending = controller;
    const deadline = window.setTimeout(() => controller.abort(new Error('The assessment timed out. Try again.')), 125000);
    updateForm();
    showStatus('Calculating the Trust Score...', 'loading'); report.setAttribute('aria-busy', 'true');
    try {
      const data = await fetchTrustReport(result.endpoint, controller.signal, true);
      if (pending === controller) {
        if (data.history && data.status === 'unavailable') historySelected = true;
        renderReport(data); loadExplanations(data);
      }
    } catch {
      if (pending === controller) {
        showStatus('A score is not available right now. Try again shortly or check another endpoint.', 'ready');
      }
    } finally {
      window.clearTimeout(deadline);
      if (pending === controller) { pending = null; updateForm(); report.setAttribute('aria-busy', 'false'); }
    }
  });
  function refreshDimension(opener?: HTMLElement | SVGElement) {
    if (!activeDimension || !reportData?.v23) return;
    const element = opener ?? report.querySelector<SVGGElement>(`[data-dimension="${activeDimension}"]`)!;
    chat.showDimension(element, DIMENSION_LABELS[activeDimension], mode === 'static' ? 'Static' : 'Static + Dynamic', reportData.v23.modes[mode].dimensions[activeDimension], !opener);
  }
  type ScoreView = TrustMode | 'history';
  function availableViews(): ScoreView[] { return canShowCombined ? ['static', 'combined', 'history'] : ['static', 'history']; }
  function currentView(): ScoreView { return historySelected ? 'history' : mode; }
  function selectMode(next: ScoreView, focus = false) {
    if (!reportData || !availableViews().includes(next) || currentView() === next) return;
    historySelected = next === 'history';
    if (!historySelected) { mode = next as TrustMode; chat.modeChanged(); }
    else { activeDimension = null; chat.clearDimension(); }
    renderReport(reportData);
    if (focus) report.querySelector<HTMLButtonElement>(`[data-mode="${next}"]`)!.focus({preventScroll:true});
  }
  function stepView(direction: number, focus = false, wrap = false) {
    const views = availableViews(), index = views.indexOf(currentView()) + direction;
    selectMode(views[wrap ? (index + views.length) % views.length : Math.max(0, Math.min(views.length - 1, index))], focus);
  }
  report.addEventListener('click', event => {
    const target = event.target as Element;
    const tab = target.closest<HTMLElement>('[data-mode]');
    if (tab) {selectMode(tab.dataset.mode as ScoreView, true); return;}
    const dimension = target.closest<SVGGElement>('[data-dimension]');
    if (dimension) {activeDimension = dimension.dataset.dimension as TrustDimension; refreshDimension(dimension); return;}
    const ask = target.closest<HTMLButtonElement>('[data-ask-mochi]');
    if (ask) {activeDimension = null; chat.clearDimension(); chat.toggle(ask);}
  });
  report.addEventListener('keydown', event => {
    const target = event.target as Element;
    if (target.closest('[role="tablist"]') && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
      event.preventDefault();
      if (event.key === 'Home') selectMode('static', true);
      else if (event.key === 'End') selectMode('history', true);
      else stepView(event.key === 'ArrowRight' ? 1 : -1, true, true);
    }
    const dimension = target.closest<SVGGElement>('[data-dimension]');
    if (dimension && ['Enter', ' '].includes(event.key)) {event.preventDefault(); activeDimension = dimension.dataset.dimension as TrustDimension; refreshDimension(dimension);}
  });
  let drag: {x: number; y: number; id: number} | null = null;
  report.addEventListener('pointerdown', event => {
    if (reportData?.v23 && !(event.target as Element).closest('button, [role="button"]')) drag = {x:event.clientX, y:event.clientY, id:event.pointerId};
  });
  report.addEventListener('pointerup', event => {
    if (drag?.id === event.pointerId) {
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) stepView(dx < 0 ? 1 : -1);
    }
    drag = null;
  });
  report.addEventListener('pointercancel', () => {drag = null;});
  let wheelAt = 0;
  report.addEventListener('wheel', event => {
    if (reportData?.v23 && Math.abs(event.deltaX) > Math.abs(event.deltaY) && Math.abs(event.deltaX) > 12) {
      event.preventDefault();
      if (performance.now() - wheelAt > 500) {stepView(event.deltaX > 0 ? 1 : -1); wheelAt = performance.now();}
    }
  }, {passive:false});
  return { showPortal };
}
