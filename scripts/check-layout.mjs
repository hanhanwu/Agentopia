import assert from 'node:assert/strict';
import { createServer, preview } from 'vite';
import { chromium } from 'playwright';

// Use synthetic scores so responsive checks need no scorer, database or provider.
const display = { score: 60, ratio: .6, maximum: 100, rating: 'Good', color: '#ffd166' };
const mode = () => ({ score_display: display, dimensions: Object.fromEntries(
  ['connection', 'interaction', 'security'].map(d => [d, { score_display: display,
    positive_reasons: ['Discovery completed and the server returned its list of tools.', 'The endpoint answered the connection check.'],
    negative_reasons: ['Some advertised inputs were not fully described.', 'A saved response took longer than expected.'],
    assessment_notes: ['Saved observations are snapshots rather than continuous monitoring.'],
    tips: ['Check the missing input descriptions and repeat the assessment.', 'Review slow responses before repeating the timing checks.', 'Verify the behavior using a complete set of example requests.'],
    tip_estimated_gains: [1, 2, 3], tips_gain: 5,
    dynamic_status: 'available', blocked: false }]),
) });
const payload = { schema_version: '2.0', report: { export_id: 'synthetic-export-reference',
  subject: { endpoint: 'https://example.com/mcp' }, status: 'partial',
  summary: { passed_rules: 2, failed_rules: 1, skipped_rules: 0, unknown_rules: 0 },
  presentation: { score_display: display, tips_version: '1.0', tips_gain: 0, passed: [], failed: [], tips: [],
    passed_empty: '', failed_empty: '', tips_empty: '' },
  v23: { version: '2.3', modes: { static: mode(), combined: mode() } },
} };

async function checkNavigation(page, width, height, selectors = ['[data-publication-tip-back]', '[data-publication-portable]']) {
  for (const selector of selectors) {
    assert(await page.locator(selector).evaluate(button => {
      const rect = button.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth
        && button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    }), `${selector} is obscured before scrolling at ${width}×${height}`);
  }
}

const production = process.argv.includes('--production');
const requestedSize = process.argv.slice(2).find(argument => !argument.startsWith('--'));
const server = production
  ? await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: false, open: false } })
  : await createServer({ server: { host: '127.0.0.1', port: 0, strictPort: false, open: false } });
let browser;
try {
  if (!production) await server.listen();
  const origin = server.resolvedUrls.local[0];
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch());
  const sizes = [[1440, 780], [1366, 768], [1280, 720], [1280, 600], [1024, 640], [1920, 1080], [390, 844], [320, 568]];
  const selectedSizes = sizes.filter(([w, h]) => !requestedSize || requestedSize === `${w}x${h}`);
  assert(selectedSizes.length, `Unknown viewport: ${requestedSize}`);
  for (const [width, height] of selectedSizes) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    let checked = 0;
    page.on('pageerror', error => errors.push(error.message));
    let assessment = 'success';
    let releaseAssessment;
    await page.route('**/api/trust-score/v1**', async route => {
      if (route.request().url().endsWith('/chat')) {
        await route.fulfill({ json: { session_id: 'synthetic-session-reference', reply: 'How can I help? Here are a few things to check before you repeat this assessment.' } });
        return;
      }
      if (assessment === 'loading') await new Promise(resolve => { releaseAssessment = resolve; });
      if (assessment === 'error') { await route.fulfill({ status: 503, json: { error: 'The assessment service is unavailable. Try again shortly.' } }); return; }
      const data = structuredClone(payload);
      if (assessment.startsWith('guidance-')) {
        const status = assessment === 'guidance-pending' ? 'pending' : 'unavailable';
        data.report.explanations_status = status;
        for (const mode of Object.values(data.report.v23.modes)) for (const dimension of Object.values(mode.dimensions)) dimension.guidance_status = status;
      }
      if (assessment === 'static') for (const dimension of Object.values(data.report.v23.modes.combined.dimensions)) dimension.dynamic_status = 'unavailable';
      if (assessment === 'partial-dynamic') {
        const dimensions = data.report.v23.modes.combined.dimensions;
        dimensions.connection.dynamic_status = 'partial';
        dimensions.interaction.dynamic_status = dimensions.security.dynamic_status = 'unavailable';
      }
      if (assessment === 'limited') for (const mode of Object.values(data.report.v23.modes)) {
        for (const dimension of Object.values(mode.dimensions)) dimension.dynamic_status = 'unavailable';
        for (const name of ['connection', 'interaction']) Object.assign(mode.dimensions[name], {
          score_display: {...display, score: null, ratio: 0, rating: null},
          positive_reasons: [], negative_reasons: [], tips: [], tip_estimated_gains: [], tips_gain: null,
          assessment_notes: ['The server requested sign-in, so protected features could not be checked.'],
        });
      }
      if (assessment === 'unavailable') {
        data.report.status = 'unavailable';
        const displays = [data.report.presentation.score_display];
        for (const mode of Object.values(data.report.v23.modes)) {
          displays.push(mode.score_display);
          for (const dimension of Object.values(mode.dimensions)) {
            displays.push(dimension.score_display); dimension.dynamic_status = 'unavailable';
            dimension.tip_estimated_gains = dimension.tips.map(() => null); dimension.tips_gain = null;
          }
        }
        for (const display of displays) Object.assign(display, { score: null, ratio: 0, rating: null });
      }
      await route.fulfill({ json: data });
    });
    let exportState = 'ready';
    const exportId = '11111111-1111-4111-8111-111111111111';
    await page.route('**/api/portable**', route => {
      const request = route.request();
      if (request.method() === 'DELETE') return route.fulfill({ status: 204 });
      if (request.url().endsWith('/gif')) return route.fulfill({ contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64') });
      if (exportState === 'request-error') return route.fulfill({ status: 503, json: { error: 'The export queue is full. Wait a moment before submitting the selected scenes again.' } });
      return route.fulfill({ status: request.method() === 'POST' ? 202 : 200, json: {
        id: exportId, state: exportState, progress: exportState === 'ready' ? 100 : 33,
        ...(exportState === 'error' ? { error: 'The selected scenes could not be rendered.' } : {}),
      } });
    });
    const check = async (screen, selectors = []) => {
      checked++;
      const { width, height } = page.viewportSize();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
      const metrics = await page.evaluate(selectors => ({
        width: innerWidth, height: innerHeight,
        pageWidth: document.documentElement.scrollWidth, pageHeight: document.documentElement.scrollHeight,
        scrollers: Array.from(document.querySelectorAll('body *')).filter(element => {
          if (!(element instanceof HTMLElement) || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
            || element.closest('.mochi-chat__messages, .mochi-chat__composer, .mochi-chat__dimension')) return false;
          const css = getComputedStyle(element);
          return /auto|scroll/u.test(css.overflowX) && element.scrollWidth > element.clientWidth + 1
            || /auto|scroll/u.test(css.overflowY) && element.scrollHeight > element.clientHeight + 1;
        }).map(element => element.className),
        clippedStages: Array.from(document.querySelectorAll('.fit-viewport')).filter(viewport => {
          if (!viewport.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
          const stage = viewport.querySelector(':scope > .fit-stage');
          const scale = Number(viewport.dataset.fitScale);
          return !stage || !scale || stage.scrollWidth * scale > viewport.clientWidth + 1
            || stage.scrollHeight * scale > viewport.clientHeight + 1;
        }).map(element => element.className),
        offscreen: Array.from(document.querySelectorAll('h2, h3, h4, table, .event-history__item, .publication-path, .publication-tip-explanation, .result-board, .endpoint-path-stage, .discovery-path-map, .discovery-path-node, .ard-endpoint-leaf, button, input, textarea, pre'))
          .filter(element => {
            if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
              || element.closest('.mochi-chat__messages, .mochi-chat__dimension, [aria-hidden="true"]')
              || element.matches('.world-agent, .entry-scout')) return false;
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && (rect.left < -1 || rect.top < -1 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1);
          }).slice(0, 10).map(element => `${element.tagName}.${element.className}: ${element.textContent.slice(0, 60)}`),
        elements: selectors.map(selector => {
          const element = document.querySelector(selector);
          const rect = element.getBoundingClientRect();
          return { selector, left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
        }),
      }), selectors);
      assert(metrics.pageWidth <= width + 1, `${screen} overflows horizontally at ${width}×${height}: ${JSON.stringify(metrics)}`);
      assert.deepEqual(metrics.scrollers, [], `${screen} requires panel scrolling at ${width}×${height}`);
      assert.deepEqual(metrics.clippedStages, [], `${screen} crops fitted content at ${width}×${height}`);
      assert.deepEqual(metrics.offscreen, [], `${screen} has offscreen elements at ${width}×${height}`);
      {
        assert(metrics.pageHeight <= height + 1, `${screen} scrolls the page at ${width}×${height}: ${JSON.stringify(metrics)}`);
        for (const rect of metrics.elements) {
          assert(rect.width > 0 && rect.height > 0 && rect.left >= -1 && rect.right <= width + 1 && rect.top >= -1 && rect.bottom <= height + 1,
            `${screen} control outside viewport at ${width}×${height}: ${JSON.stringify(rect)}`);
        }
      }
    };
    await page.goto(origin);
    await page.locator('[data-open-trust]').waitFor({ state: 'visible' });
    await check('home', ['[data-open-trust]', '[data-open-world]']);
    await page.locator('[data-open-trust]').click();
    await check('empty trust form', ['[data-subject="agent"]', '[data-subject="mcp"]', '[data-trust-home]']);
    await page.locator('[data-subject="agent"]').click();
    await page.locator('.trust-input').fill('agent.example.com');
    await page.locator('.trust-submit').click();
    await check('Agent scoring unavailable', ['.trust-unavailable']);
    await page.locator('[data-subject="mcp"]').click();
    await page.locator('.trust-input').fill('not an endpoint');
    await page.locator('.trust-submit').click();
    await check('invalid MCP endpoint', ['.trust-unavailable']);
    await page.locator('.trust-input').fill('https://example.com/mcp');
    await check('trust form', ['.trust-subjects', '.trust-input', '.trust-submit']);
    assessment = 'loading';
    await page.locator('.trust-submit').click();
    await page.waitForFunction(() => document.querySelector('.trust-report')?.dataset.state === 'loading');
    await check('assessment loading', ['.trust-unavailable']);
    await page.waitForFunction(() => document.querySelector('.trust-report')?.getAttribute('aria-busy') === 'true');
    assessment = 'success'; releaseAssessment();
    await page.locator('.trust-score-gauge').waitFor({ state: 'visible' });
    await check('trust result', ['.trust-score-gauge', '.trust-radar', '[data-mode="score"]']);
    {
      const mode = 'combined';
      for (const dimension of ['connection', 'interaction', 'security']) {
        await page.locator(`[data-dimension="${dimension}"]`).click();
        const card = page.locator('.mochi-chat__dimension');
        assert.equal(await card.locator('.fit-stage').count(), 0, 'Dimension guidance must not scale its typography');
        assert.equal(await card.locator('h3').textContent(), {connection:'Connection', interaction:'Capability', security:'Security'}[dimension]);
        const typography = await card.locator('li').first().evaluate(el => ({font:getComputedStyle(el).fontSize,line:getComputedStyle(el).lineHeight}));
        assert.deepEqual(typography,{font:'14px',line:'22px'});
        await card.evaluate(el => {el.scrollTop = el.scrollHeight;});
        assert(await card.locator('.mochi-chat__suggestions li').last().evaluate(el => {
          const box=el.getBoundingClientRect(), bounds=el.closest('.mochi-chat__dimension').getBoundingClientRect();
          return box.bottom<=bounds.bottom+1 && box.top>=bounds.top;
        }), 'The last improvement tip must be reachable by scrolling');
        await card.evaluate(el => {el.scrollTop = 0;});
        await check(`Mochi ${mode} ${dimension}`, ['.mochi-chat__header', '.mochi-chat__composer', '.mochi-chat__dimension', '.trust-radar']);
        await page.locator('.mochi-chat__close').click();
      }
    }
    await page.locator('[data-dimension="connection"]').click();
    for (let turn = 0; turn < 8; turn++) {
      await page.waitForFunction(() => document.querySelector('.mochi-chat__composer')?.getAttribute('aria-busy') === 'false');
      await page.locator('.mochi-chat__composer textarea').fill(`What should I check next? ${turn}`);
      await page.locator('.mochi-chat__composer button').click();
    }
    await check('Mochi conversation history', ['.mochi-chat__header', '.mochi-chat__composer']);
    assert(await page.locator('.mochi-chat__messages').evaluate(element => element.scrollHeight > element.clientHeight), 'Conversation history must remain scrollable');
    await page.locator('.mochi-chat__close').click();
    for (const state of ['error', 'unavailable', 'static', 'limited', 'partial-dynamic', 'guidance-pending', 'guidance-unavailable']) {
      assessment = state;
      await page.locator('.trust-submit').click();
      await page.waitForFunction(() => document.querySelector('.trust-report')?.getAttribute('aria-busy') === 'false');
      assert.equal(await page.locator('.trust-report').getAttribute('data-state'), 'ready', `Unexpected assessment state for ${state}`);
      if (state === 'error' || state === 'unavailable') {
        assert(await page.locator('.trust-unavailable').isVisible(), 'An empty assessment needs a helpful next step');
        assert.equal(await page.locator('.trust-score-gauge').count(), 0, 'Do not show an empty score gauge');
        assert(!(await page.locator('.trust-report').innerText()).includes('assessment service'), 'Do not surface service diagnostics');
      }
      if (state === 'static') { assert.equal(await page.locator('[data-mode]').count(), 2); assert.equal(await page.locator('.trust-score-mode').textContent(), 'Static'); }
      if (state === 'limited') {
        assert.equal(await page.locator('.trust-score-gauge').count(), 0, 'Show dimension data without an overall gauge when only one dimension is assessed');
        assert(!(await page.locator('.trust-report').innerText()).includes('Limited checks'));
        assert.equal(await page.locator('.trust-radar__value').allTextContents().then(values => values.join(',')), '—,—,60.0');
        await check('limited static evidence', ['.trust-radar']);
      }
      if (state === 'partial-dynamic') {
        await page.locator('[data-mode="score"]').click();
        assert.equal(await page.locator('.trust-evidence-note').count(), 0);
        await check('partial dynamic score', ['.trust-score-gauge', '.trust-radar']);
      }
      await check(`assessment ${state}`);
      if (state.startsWith('guidance-')) {
        await page.locator('[data-dimension="connection"]').click();
        if (state === 'guidance-pending') {
          await page.locator('.mochi-chat__preparing').waitFor();
          assert(await page.locator('.trust-score-gauge').isVisible(), 'Scores must remain visible while explanations are pending');
          assessment = 'success';
          await page.locator('.mochi-chat__preparing').waitFor({state:'hidden'});
          assert(await page.locator('.mochi-chat__dimension').isVisible(), 'The open dimension must refresh when explanations finish');
        }
        await check(state, ['.mochi-chat__dimension', '.mochi-chat__composer']);
        await page.locator('.mochi-chat__close').click();
      }
    }
    assessment = 'success';
    await page.locator('[data-trust-home]').click();
    await page.locator('[data-open-world]').click();
    await page.locator('[data-app-shell]:not([inert])').waitFor({ state: 'visible' });
    await check('walkthrough', ['[data-chat-form]']);
    await page.locator('[data-chat-input]').fill('Search for flights');
    await page.locator('[data-chat-send]').click();
    await page.locator('[data-endpoint-fallback-yes]').waitFor({ state: 'visible' });
    await check('endpoint choice', ['[data-endpoint-fallback-yes]', '[data-endpoint-fallback-no]', '[data-chat-form]']);
    await page.locator('[data-endpoint-fallback-yes]').click();
    await page.locator('[data-chat-form].is-agent-query-ready').waitFor({ state: 'visible' });
    await page.locator('[data-chat-send]').click();
    // Check before clicking: Playwright clicks automatically scroll hidden controls into view.
    await page.locator('[data-publication-portable]').waitFor({ state: 'visible' });
    const completedRun = await page.evaluate(() => JSON.parse(sessionStorage.getItem('agentopia.dev.activity-events.v2')));
    await check('publication navigation', ['[data-publication-tip-back]', '[data-publication-portable]']);
    await checkNavigation(page, width, height);
    if (width === 1280) {
      // Replay the actual completed run with normal motion as well. This catches
      // transforms or animation layers obscuring the navigation during playback.
      const saved = await page.evaluate(() => sessionStorage.getItem('agentopia.dev.activity-events.v2'));
      assert(saved, 'Expected a recorded walkthrough');
      const normal = await browser.newPage({ viewport: { width, height }, reducedMotion: 'no-preference' });
      await normal.addInitScript(saved => sessionStorage.setItem('agentopia.dev.activity-events.v2', saved), saved);
      await normal.goto(origin);
      await normal.locator('[data-open-world]').click();
      await normal.locator('[data-publication-portable]').waitFor({ state: 'visible' });
      await checkNavigation(normal, width, height);
      await normal.locator('.publication-tip-content').evaluate(element => { element.scrollTop = element.scrollHeight; });
      await checkNavigation(normal, width, height);
      if (process.env.AGENTOPIA_LAYOUT_SCREENSHOT) {
        await normal.locator('.publication-tip-content').evaluate(element => { element.scrollTop = 0; });
        await normal.screenshot({ path: process.env.AGENTOPIA_LAYOUT_SCREENSHOT });
      }
      await normal.close();
      const intro = await browser.newPage({ viewport: { width, height }, reducedMotion: 'no-preference' });
      await intro.goto(origin);
      await intro.locator('[data-open-world]').click();
      await checkNavigation(intro, width, height, ['[data-intro-skip]', '.walkthrough-intro-home']);
      await intro.locator('.walkthrough-intro-home').click();
      await intro.locator('[data-open-world]').click();
      await intro.locator('[data-intro-skip]').click();
      await intro.locator('[data-app-shell]:not([inert])').waitFor({ state: 'visible' });
      await intro.close();
    }
    await page.locator('[data-publication-portable]').click();
    await check('portable', ['[data-portable-submit]', '[data-portable-back]', '.portable-preview']);
    await page.locator('.portable-step input[value="step-5"]').check();
    await page.waitForFunction(() => Array.from(document.querySelectorAll('[data-portable-live] iframe'))
      .some(frame => !frame.hidden && frame.contentWindow?.agentopiaCapture));
    for (const scene of ['intro', 'step-1', 'step-2', 'step-3', 'step-4', 'step-5', 'step-6', 'step-7', 'step-8', 'suggestion']) {
      await page.locator('.portable-step input:checked').uncheck();
      await page.locator(`.portable-step input[value="${scene}"]`).check();
      await page.waitForFunction(() => Array.from(document.querySelectorAll('[data-portable-live] iframe'))
        .some(frame => !frame.hidden && frame.contentWindow?.agentopiaCapture));
      await check(`portable preview ${scene}`);
    }
    await page.evaluate(() => { window.showSaveFilePicker = undefined; });
    for (const state of ['queued', 'rendering']) {
      exportState = state;
      await page.locator('[data-portable-submit]').click();
      await page.locator('[data-portable-cancel]').waitFor({ state: 'visible' });
      await check(`export ${state}`, ['[data-portable-cancel]', '[data-portable-submit]']);
      await page.locator('[data-portable-cancel]').click();
      await page.waitForFunction(() => !document.querySelector('[data-portable-submit]').disabled);
      await check('export cancelled');
    }
    for (const state of ['error', 'request-error']) {
      exportState = state;
      await page.locator('[data-portable-submit]').click();
      await page.waitForFunction(() => document.querySelector('[data-portable-status]').textContent.includes('Try Submit again.'));
      await check(`export ${state}`);
    }
    exportState = 'ready';
    const download = page.waitForEvent('download');
    await page.locator('[data-portable-submit]').click();
    await download;
    await page.locator('[data-portable-codes]').waitFor({ state: 'visible' });
    await check('saved GIF and embed codes', ['[data-code="markdown"]', '[data-code="html"]', '[data-portable-submit]']);
    await page.locator('.portable-step input[value="intro"]').check();
    const filename = `Agentopia animation [${'complete walkthrough '.repeat(6).trim()}].gif`;
    await page.evaluate(filename => {
      window.showSaveFilePicker = async () => ({ name: filename, createWritable: async () => ({ write: async () => {}, close: async () => {}, abort: async () => {} }) });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } });
    }, filename);
    await page.locator('[data-portable-submit]').click();
    await page.waitForFunction(() => document.querySelector('[data-code="markdown"]').textContent.includes('complete%20walkthrough'));
    await check('long saved filename');
    for (const code of ['markdown', 'html']) {
      await page.locator(`[data-copy="${code}"]`).click();
      await check(`copy ${code}`);
    }
    await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Clipboard unavailable'); }; });
    await page.locator('[data-copy="markdown"]').click();
    await check('clipboard fallback');
    await page.locator('[data-portable-back]').click();
    await check('return from portable', ['[data-publication-portable]']);
    // Audit every recorded intermediate state, including both registry replies,
    // query handoff phases and all three endpoint discovery tabs.
    for (let index = 0; index < completedRun.length; index++) {
      const prefix = completedRun.slice(0, index + 1);
      await page.evaluate(run => sessionStorage.setItem('agentopia.dev.activity-events.v2', JSON.stringify(run)), prefix);
      await page.reload();
      await page.locator('[data-open-world]').click();
      await check(`walkthrough event ${completedRun[index].type}`);
      if (['task.requested', 'search.intent-derived'].includes(completedRun[index].type)) {
        const offset = await page.locator('.request-flight__mochi').evaluate(mochi => {
          const character = mochi.getBoundingClientRect();
          const panel = document.querySelector('.evidence-viewport').getBoundingClientRect();
          return Math.abs((character.top + character.bottom) / 2 - (panel.top + panel.bottom) / 2);
        });
        assert(offset <= 2, `Step 1 Mochi is not centered at ${width}×${height}: ${offset}px`);
      }
      if (completedRun[index].type === 'endpoints.discovery-started') {
        await page.waitForFunction(() => document.querySelector('[data-endpoint-path-stage]')?.dataset.explorable === 'true');
        for (const mechanism of ['ard', 'dns-aid', 'ans']) {
          await page.locator(`[data-endpoint-path-select="${mechanism}"]`).click();
          await check(`discovery ${mechanism}`, ['.result-board', '[data-endpoint-path-stage]']);
          await page.locator(`[data-discovery-path-panel="${mechanism}"]`).evaluate(element => Promise.all(
            element.getAnimations({ subtree: true }).filter(animation => animation.effect.getComputedTiming().iterations !== Infinity)
              .map(animation => animation.finished.catch(() => {}))));
          await check(`discovery ${mechanism} fully revealed`, ['.result-board', '[data-endpoint-path-stage]']);
          if (width === 1280) {
            await page.setViewportSize({ width: 1024, height: 640 });
            await check(`discovery ${mechanism} resized`);
            await page.setViewportSize({ width, height });
            await check(`discovery ${mechanism} restored size`);
            if (process.env.AGENTOPIA_LAYOUT_SCREENSHOT) await page.screenshot({ path: process.env.AGENTOPIA_LAYOUT_SCREENSHOT.replace(/\.png$/u, `-${mechanism}.png`) });
          }
        }
      }
    }
    await page.evaluate(run => sessionStorage.setItem('agentopia.dev.activity-events.v2', JSON.stringify(run)), completedRun.filter(event => event.type !== 'publication.tip-shown'));
    await page.reload();
    await page.locator('[data-open-world]').click();
    const timelineCount = await page.locator('[data-event-history-list] button').count();
    for (let index = 0; index < timelineCount; index++) {
      await page.locator('[data-event-history-list] button').nth(index).click();
      await check(`timeline replay ${index + 1}`, ['[data-return-live]']);
      await page.locator('[data-return-live]').click();
      await check(`return from timeline replay ${index + 1}`);
    }
    const endpointIndex = completedRun.findIndex(event => event.type === 'endpoints.interaction-completed');
    await page.evaluate(run => sessionStorage.setItem('agentopia.dev.activity-events.v2', JSON.stringify(run)), completedRun.slice(0, endpointIndex + 1));
    await page.reload();
    await page.locator('[data-open-world]').click();
    await page.locator('[data-endpoint-fallback-no]').click();
    await page.locator('[data-chat-form].is-agent-query-ready').waitFor({ state: 'visible' });
    await check('declined alternate agent');
    await page.locator('[data-chat-send]').click();
    await page.waitForFunction(() => document.querySelector('.world-scene')?.dataset.queryPhase === 'answered');
    await check('original agent query results');
    assert.deepEqual(errors, [], `Browser errors at ${width}×${height}`);
    console.info(`${production ? 'Production' : 'Development'} layout passed at ${width}×${height}: ${checked} states`);
    await page.close();
  }
} finally {
  await browser?.close();
  if (production) await new Promise(resolve => server.httpServer.close(resolve));
  else await server.close();
}
