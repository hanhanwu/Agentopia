// Run from the repository root, where Playwright is installed:
// node packages/mcp/scripts/check-marketplace.mjs /tmp/agentopia-marketplace-audit
// Public browser checks only: does not install clients or invoke scoring tools.
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const output = path.resolve(process.argv[2] ?? '/tmp/agentopia-marketplace-audit');
await mkdir(output, { recursive: true });
const listing = 'https://mcpize.com/mcp/agentopia-trust-score';
const platforms = ['Claude', 'Codex', 'Cursor', 'VS Code', 'Antigravity', 'ChatGPT',
  'Copilot CLI', 'Devin Desktop', 'Cline', 'Zed', 'OpenCode', 'Gemini CLI', 'Kiro'];
const report = { checkedAt: new Date().toISOString(), listing, platforms: [], pages: [], errors: [], guidanceFindings: [] };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  // Intercept only the navigation side effect; run the real button handler and
  // inspect its payload without opening applications or changing client config.
  report.installNavigationIntercepted = true;
  await page.route('**/assets/mcp._slug-*.js', async route => {
    const response = await route.fetch();
    const source = await response.text();
    const body = source.replace(/window\.location\.href=([A-Za-z_$][\w$]*)/g, 'window.__auditDeepLink=$1');
    await route.fulfill({ response, body });
  });
  await page.addInitScript(() => {
    window.open = url => { window.__auditDeepLink = String(url); return null; };
  });
  page.setDefaultTimeout(12_000);
  page.on('pageerror', error => report.errors.push(error.message));
  const response = await page.goto(listing, { waitUntil: 'networkidle' });
  report.listingStatus = response.status();
  report.browserVersion = browser.version();
  const heading = page.getByRole('heading', { name: 'Connect Agentopia Trust Score', exact: true });
  // Use the rendered section rather than hard-coded hashed component classes.
  const panel = heading.locator('xpath=ancestor::section[1]');
  if (!await panel.count()) throw new Error('Connection section was not found.');
  report.initialText = await panel.innerText();
  report.auxiliaryLinks = await panel.locator('a').evaluateAll(links => links.map(a => ({
    text: a.innerText, href: a.href,
  })));
  for (const label of platforms) {
    const entry = { label, copies: [], links: [], codes: [], issues: [] };
    report.platforms.push(entry);
    try {
      const more = panel.getByRole('button', { name: '+9 more', exact: true });
      if (await more.isVisible()) await more.click();
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      await panel.getByRole('button', { name: new RegExp(`(?:^|\\s)${escaped}$`) }).click();
      for (const details of await panel.locator('details').all()) {
        if (await details.getAttribute('open') === null) await details.locator('summary').click();
      }
      entry.text = await panel.innerText();
      entry.codes = await panel.locator('pre').allTextContents();
      entry.links = await panel.locator('a').evaluateAll(links => links.map(a => ({ text: a.innerText, href: a.href })));
      if (['Cursor', 'VS Code', 'Kiro'].includes(label)) {
        await page.evaluate(() => { window.__auditDeepLink = null; });
        await panel.getByRole('button', { name: `Install in ${label}`, exact: true }).click();
        entry.installUrl = await page.evaluate(() => window.__auditDeepLink);
        if (!entry.installUrl) entry.issues.push('Install button did not produce a URL');
        else {
          const url = new URL(entry.installUrl);
          entry.installConfig = label === 'VS Code'
            ? JSON.parse(decodeURIComponent(url.search.slice(1)))
            : JSON.parse(label === 'Cursor'
              ? Buffer.from(url.searchParams.get('config'), 'base64').toString('utf8')
              : url.searchParams.get('config'));
          if (entry.installConfig.url !== 'https://agentopia-trust-score.mcpize.run') {
            entry.issues.push('Install URL does not contain the listing endpoint');
          }
        }
      }
      const copies = panel.locator('button[aria-label^="Copy"]');
      for (let i = 0; i < await copies.count(); i++) {
        const button = copies.nth(i);
        if (!await button.isVisible()) continue;
        const name = await button.getAttribute('aria-label');
        await page.evaluate(() => navigator.clipboard.writeText('audit-copy-sentinel'));
        await button.click();
        await page.waitForFunction(() => navigator.clipboard.readText().then(t => t !== 'audit-copy-sentinel'));
        const value = await page.evaluate(() => navigator.clipboard.readText());
        const visible = await panel.innerText();
        const matchesDisplay = visible.includes(value);
        entry.copies.push({ name, value, matchesDisplay });
        if (!matchesDisplay) entry.issues.push(`${name}: clipboard value does not match visible text`);
        if (name === 'Copy config' && value.trim().startsWith('{')) {
          try { JSON.parse(value); } catch { entry.issues.push('Copied configuration is not valid JSON'); }
        }
      }
      await panel.screenshot({ path: path.join(output, `${label.toLowerCase().replaceAll(' ', '-')}.png`) });
      entry.browserResult = entry.issues.length ? 'failed' : 'passed';
      entry.clientExecution = 'not tested by this script';
    } catch (error) {
      entry.browserResult = 'failed';
      entry.issues.push(error.message);
    }
  }
  for (const label of ['Terminal', 'Code']) {
    await panel.getByRole('button', { name: label, exact: true }).click();
    for (const details of await panel.locator('details').all()) {
      if (await details.getAttribute('open') === null) await details.locator('summary').click();
    }
    const entry = { label, text: await panel.innerText(), copies: [] };
    report.pages.push(entry);
    // Code language tabs have their own distinct copy payloads.
    const languages = label === 'Code' ? ['TypeScript', 'Python', 'cURL'] : [null];
    for (const language of languages) {
      if (language) {
        const tab = panel.getByRole('button', { name: new RegExp(`^${language}$`, 'i') });
        if (!await tab.count()) { entry.copies.push({ language, result: 'tab not found' }); continue; }
        await tab.click();
      }
      const texts = await panel.locator('pre').allTextContents();
      const buttons = panel.locator('button[aria-label^="Copy"]');
      for (const button of await buttons.all()) {
        if (!await button.isVisible()) continue;
        await page.evaluate(() => navigator.clipboard.writeText('audit-copy-sentinel'));
        await button.click();
        await page.waitForFunction(() => navigator.clipboard.readText().then(t => t !== 'audit-copy-sentinel'));
        const value = await page.evaluate(() => navigator.clipboard.readText());
        entry.copies.push({ language, name: await button.getAttribute('aria-label'), value,
          matchesDisplay: (await panel.innerText()).includes(value), displayedCode: texts });
      }
    }
    await panel.screenshot({ path: path.join(output, `${label.toLowerCase()}.png`) });
  }
  for (const label of ['Try in browser', 'API Docs']) {
    const target = await panel.getByRole('link', { name: label, exact: true }).getAttribute('href');
    const next = await context.newPage();
    const response = await next.goto(new URL(target, listing).href, { waitUntil: 'networkidle' });
    if (label === 'API Docs') {
      // A successful document response can still leave the app in a skeleton.
      await next.waitForFunction(() => /get_trust_score/.test(document.body.innerText), undefined, { timeout: 15_000 }).catch(() => {});
    }
    const text = await next.locator('body').innerText();
    report.pages.push({ label, status: response.status(), url: next.url(), text,
      contentResult: label === 'API Docs' ? (text.includes('get_trust_score') ? 'rendered' : 'tool documentation not rendered within 15 seconds')
        : (text.includes('Sign in to use the playground') ? 'sign-in required' : 'inspect captured text') });
    await next.screenshot({ path: path.join(output, `${label.toLowerCase().replaceAll(' ', '-')}.png`), fullPage: true });
    await next.close();
  }
  // Mobile navigation and overflow are checked separately from client support.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(listing, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Connect now', exact: true }).first().click();
  report.mobile = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth,
    hash: location.hash }));
  await page.screenshot({ path: path.join(output, 'mobile.png'), fullPage: true });
  const gemini = report.platforms.find(p => p.label === 'Gemini CLI');
  const geminiConfig = gemini?.copies.find(c => c.name === 'Copy config');
  if (geminiConfig) {
    const entry = JSON.parse(geminiConfig.value).mcpServers?.['agentopia-trust-score'];
    if (!entry?.httpUrl) report.guidanceFindings.push({ platform: 'Gemini CLI', issue: 'Manual config lacks httpUrl; official Gemini documentation selects Streamable HTTP with httpUrl and SSE with url.',
      source: 'https://geminicli.com/docs/tools/mcp-server/' });
  }
  const code = report.pages.find(p => p.label === 'Code');
  if (code?.copies.some(c => c.value?.includes('your-tool-name'))) {
    report.guidanceFindings.push({ platform: 'Code', issue: 'Generic your-tool-name placeholders need replacement with get_trust_score and endpoint arguments.' });
  }
  if (code?.copies.some(c => c.value?.includes('Free Direct Access - No Auth'))) {
    report.guidanceFindings.push({ platform: 'Code', issue: 'Samples omit the OAuth bearer token even though the gateway requires authentication.' });
  }
} finally {
  await browser.close();
  await writeFile(path.join(output, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
}
console.log(JSON.stringify({ output, platforms: report.platforms.map(p => ({ label: p.label,
  result: p.browserResult, copies: p.copies.length, issues: p.issues })), pages: report.pages.map(p => ({
  label: p.label, status: p.status, copies: p.copies?.length, contentResult: p.contentResult })),
  guidanceFindings: report.guidanceFindings, errors: report.errors, mobile: report.mobile }, null, 2));
if (report.errors.length || report.guidanceFindings.length
  || report.platforms.some(p => p.browserResult !== 'passed')
  || report.pages.some(p => p.contentResult?.startsWith('tool documentation not rendered')
    || p.copies?.some(c => c.matchesDisplay === false || c.result === 'tab not found'))) process.exitCode = 1;
