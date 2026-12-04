type Rule = { selector: string; width?: number; fixedWidth?: boolean; height?: number; centerWhen?: string };
const rules: Rule[] = [
  { selector: '.app-shell .world-frame', width: 600, height: 620 },
  { selector: '.evidence-viewport', width: 620, centerWhen: '[data-intake-evidence]:not([hidden])' },
  { selector: '.publication-tip-content', width: 860 },
  { selector: '.trust-world-frame', width: 500, height: 500 },
  { selector: '.trust-report:not([data-view="history"]) .trust-report__body', width: 500 },
  { selector: '.trust-report[data-view="history"] .trust-report__body', width: 500, fixedWidth: true },
  { selector: '.trust-unavailable' },
  { selector: '.mochi-chat__dimension' },
  { selector: '.portable-steps' },
  { selector: '.portable-studio [data-portable-codes]' },
];

/** Fit complete illustrated content inside its panel, without cropping or scroll
 * areas. Inputs/navigation stay outside fitted evidence; chat history scrolls. */
export function installContentFitting(root: HTMLElement, onFit?: () => void) {
  const fitted = new Map<HTMLElement, { stage: HTMLDivElement; rule: Rule }>();
  let frame = 0;
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  const sizes = new ResizeObserver(schedule);

  function update() {
    frame = 0;
    for (const [viewport, entry] of fitted) {
      if (!viewport.isConnected || entry.stage.parentElement !== viewport) {
        sizes.unobserve(viewport); sizes.unobserve(entry.stage); fitted.delete(viewport);
      }
    }
    for (const rule of rules) for (const viewport of root.querySelectorAll<HTMLElement>(rule.selector)) {
      if (fitted.has(viewport)) continue;
      const stage = document.createElement('div');
      stage.className = 'fit-stage';
      stage.append(...viewport.childNodes);
      viewport.append(stage);
      viewport.classList.add('fit-viewport');
      fitted.set(viewport, { stage, rule });
      sizes.observe(viewport); sizes.observe(stage);
    }
    for (const [viewport, { stage, rule }] of fitted) {
      if (!viewport.getClientRects().length) continue;
      const css = getComputedStyle(viewport);
      const left = parseFloat(css.paddingLeft), top = parseFloat(css.paddingTop);
      const width = viewport.clientWidth - left - parseFloat(css.paddingRight);
      const height = viewport.clientHeight - top - parseFloat(css.paddingBottom);
      if (width <= 0 || height <= 0) continue;
      stage.style.width = `${rule.fixedWidth ? rule.width : Math.max(rule.width ?? 0, width)}px`;
      stage.style.height = rule.height ? `${Math.max(rule.height, height)}px` : 'auto';
      // Expand former scrollers instead of treating their clipped bounds as the
      // complete content. Decorative masks (e.g. scene backgrounds) stay intact.
      for (const element of stage.querySelectorAll<HTMLElement>('*')) {
        if (element.classList.contains('fit-expanded')) continue;
        const style = getComputedStyle(element);
        if (/(auto|scroll)/u.test(`${style.overflowX} ${style.overflowY}`)) element.classList.add('fit-expanded');
      }
      let naturalWidth = Math.max(stage.offsetWidth, stage.scrollWidth);
      if (naturalWidth > stage.offsetWidth) stage.style.width = `${naturalWidth}px`;
      naturalWidth = Math.max(stage.offsetWidth, stage.scrollWidth);
      const naturalHeight = Math.max(stage.offsetHeight, stage.scrollHeight);
      const scale = Math.min(1, width / Math.max(1, naturalWidth), height / Math.max(1, naturalHeight));
      stage.style.transform = `scale(${scale})`;
      stage.style.left = `${left + Math.max(0, (width - naturalWidth * scale) / 2)}px`;
      const centered = rule.centerWhen && viewport.querySelector(rule.centerWhen);
      stage.style.top = `${top + (centered ? Math.max(0, (height - naturalHeight * scale) / 2) : 0)}px`;
      viewport.dataset.fitScale = String(scale);
    }
    onFit?.();
  }
  // A newly revealed table must be fitted in this microtask, before its first
  // paint. Waiting a frame can briefly crop an animation's evidence panel.
  const changes = new MutationObserver(() => { cancelAnimationFrame(frame); update(); });
  changes.observe(root, { childList: true, subtree: true, characterData: true,
    attributes: true, attributeFilter: ['hidden', 'class', 'data-step', 'data-query-phase', 'data-state'] });
  window.addEventListener('resize', schedule);
  void document.fonts.ready.then(schedule);
  schedule();
  return () => {
    changes.disconnect(); sizes.disconnect(); cancelAnimationFrame(frame);
    window.removeEventListener('resize', schedule);
  };
}
