import { parseArgs } from 'node:util';
import { fetchTrustReport, watchTrustExplanations, resolveTrustInput, type TrustReport } from '../../../apps/studio/src/trust-score.ts';
import { TRUST_API, TRUST_RESPONSE_SCHEMA } from '../../../apps/studio/src/trust-contract.ts';
import { DIMENSION_LABELS, TRUST_DIMENSIONS, hasDynamicScores, type ScoreDisplay, type TrustMode } from '../../../apps/studio/src/trust-v23.ts';
import { defaultPDFFilename, savePDF, type SavePDF } from './save-pdf.ts';

export const WEBSITE = 'https://agentopia.hanhanwu.com';
export const HELP = `Usage: agentopia <https-mcp-endpoint> [--output report.pdf | --text | --json]

Get Trust, Connection, Capability and Security scores, reasons and improvement tips.
Shows Static first, and Static + Dynamic automatically when evidence is available.
Saves a PDF with scores, reasons and improvement tips in the current directory.

  -o, --output <path>  Choose a PDF filename (existing files are never overwritten)
  --text               Print the full report in the terminal instead of saving a PDF
  --json               Write one validated JSON result to stdout; no PDF is saved
  -h, --help           Show help

Requires Node.js 20.19+ or 22.12+. No API key or chatbot session is needed.
`;

// API text is untrusted terminal content. JSON keeps the original text escaped.
const plain = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, ' ');
const score = (display: ScoreDisplay) => display.score === null ? 'Unavailable' : `${display.score}/100${display.rating ? ` (${plain(display.rating)})` : ''}`;
const label = (mode: TrustMode) => mode === 'static' ? 'Static' : 'Static + Dynamic';

export function displayedModes(report: TrustReport): TrustMode[] {
  return report.v23 && hasDynamicScores(report.v23) ? ['static', 'combined'] : ['static'];
}

export function renderScores(report: TrustReport): string {
  const lines = [`Agentopia Trust Score`, plain(report.subject.endpoint)];
  for (const mode of displayedModes(report)) {
    const view = report.v23!.modes[mode];
    const count = TRUST_DIMENSIONS.filter(d => view.dimensions[d].score_display.score !== null).length;
    lines.push('', label(mode), `  Trust: ${count >= 2 ? score(view.score_display) : 'Unavailable (needs at least two scored dimensions)'}`);
    for (const dimension of TRUST_DIMENSIONS) {
      const item = view.dimensions[dimension];
      lines.push(`  ${DIMENSION_LABELS[dimension]}: ${score(item.score_display)}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

export function renderGuidance(report: TrustReport): string {
  const lines: string[] = [];
  if (report.explanations_status === 'unavailable') lines.push('', 'Some explanations are unavailable; scores and available guidance are preserved.');
  for (const mode of displayedModes(report)) {
    lines.push('', `${label(mode)} — Reasons and Improvement tips`);
    for (const dimension of TRUST_DIMENSIONS) {
      const item = report.v23!.modes[mode].dimensions[dimension];
      lines.push('', DIMENSION_LABELS[dimension]);
      for (const note of item.assessment_notes ?? []) lines.push(`  ${plain(note)}`);
      for (const text of item.positive_reasons) lines.push(`  + ${plain(text)}`);
      for (const text of item.negative_reasons) lines.push(`  - ${plain(text)}`);
      if (item.guidance_status === 'unavailable') lines.push('  Generated explanations are unavailable.');
      if (item.tips.length) {
        lines.push(`  Improvement tips${item.tips_gain != null && item.tips_gain > 0 ? ` (potential overall gain: +${item.tips_gain} pts)` : ''}:`);
        for (const text of item.tips) lines.push(`    - ${plain(text)}`);
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

/** Resolve the website's relative API paths without exposing any private token. */
export function websiteTransport(fetcher: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input), WEBSITE);
    const response = await fetcher(url, { ...init, redirect: 'error' });
    // Apply the same response size limit as the Studio bridge before parsing JSON.
    const reader = response.body?.getReader();
    if (!reader) throw new Error('The assessment service returned an empty response.');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > (url.pathname === TRUST_API.pdf ? 10 * 1024 * 1024 : 512 * 1024)) {
          await reader.cancel();
          throw new Error('The assessment response exceeded the size limit.');
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const body = Buffer.concat(chunks);
    if (!response.ok) {
      let message = `Assessment request failed (HTTP ${response.status}).`;
      try {
        const error = JSON.parse(body.toString('utf8')).error;
        if (typeof error === 'string') message = plain(error);
      } catch { /* Proxies may return HTML. Keep the HTTP status. */ }
      if (response.status === 429) message += ' The service is busy; try again shortly.';
      throw new Error(message);
    }
    return new Response(body, { status: response.status, headers: response.headers });
  };
}

type IO = { out: (text: string) => void; err: (text: string) => void };

export async function runCLI(args: string[], io: IO, signal: AbortSignal, fetcher: typeof fetch = fetch, writePDF: SavePDF = savePDF): Promise<void> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true,
    options: { json: { type: 'boolean' }, text: { type: 'boolean' }, output: { type: 'string', short: 'o' }, help: { type: 'boolean', short: 'h' } } });
  if (values.help) { io.out(HELP); return; }
  if ([values.json, values.text, values.output !== undefined].filter(Boolean).length > 1) throw new Error('Choose one output: PDF (optionally --output), --text, or --json.');
  if (values.output !== undefined && (!values.output.trim() || !values.output.toLowerCase().endsWith('.pdf'))) throw new Error('Choose an output filename ending in .pdf.');
  if (positionals.length !== 1) throw new Error('Provide one public HTTPS MCP endpoint. Use --help for usage.');
  const input = resolveTrustInput('mcp', positionals[0]);
  if (input.status !== 'ready') throw new Error(input.message);
  if (new URL(input.endpoint).protocol !== 'https:') throw new Error('Hosted assessment requires a public HTTPS MCP endpoint.');
  const transport = websiteTransport(fetcher);
  const pdfOutput = !values.json && !values.text;
  io.err(pdfOutput ? 'Preparing PDF…\n' : 'Preparing report…\n');
  let report = await fetchTrustReport(input.endpoint, AbortSignal.any([signal, AbortSignal.timeout(150_000)]), true, transport);
  if (report.subject.endpoint !== input.endpoint) throw new Error('The service returned a different MCP endpoint.');
  if (!report.v23) throw new Error('The service did not return V2.3 dimension scores.');
  if (values.text) io.out(renderScores(report));
  if (report.explanations_status === 'pending') {
    try {
      await watchTrustExplanations(report, AbortSignal.any([signal, AbortSignal.timeout(75_000)]), updated => { report = updated; }, transport);
    } catch (error) {
      signal.throwIfAborted();
      if (!pdfOutput) io.err(`Some explanations are unavailable. ${plain(error instanceof Error ? error.message : 'Request failed.')}\n`);
      report = { ...report, explanations_status: 'unavailable' };
      for (const mode of Object.values(report.v23!.modes)) {
        for (const dimension of Object.values(mode.dimensions)) {
          if (dimension.guidance_status === 'pending') dimension.guidance_status = 'unavailable';
        }
      }
    }
  }
  signal.throwIfAborted();
  if (values.json) io.out(`${JSON.stringify({ schema_version: TRUST_RESPONSE_SCHEMA, displayed_modes: displayedModes(report), report }, null, 2)}\n`);
  else if (values.text) io.out(renderGuidance(report));
  else {
    try {
      const response = await transport(TRUST_API.pdf, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ export_id: report.export_id }), signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]) });
      if (response.headers.get('X-Agentopia-PDF-Format') !== 'dimensions-v23') {
        throw new Error('The PDF service is temporarily unavailable. Please try again shortly.');
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!response.headers.get('Content-Type')?.startsWith('application/pdf') || Buffer.from(bytes.subarray(0, 5)).toString() !== '%PDF-') {
        throw new Error('The service did not return a valid PDF report.');
      }
      signal.throwIfAborted();
      const path = await writePDF(bytes, values.output ?? defaultPDFFilename(input.endpoint));
      io.out(`PDF saved to: ${plain(path)}\n`);
    } catch (error) {
      signal.throwIfAborted();
      const detail = plain(error instanceof Error ? error.message : 'Export failed.');
      throw new Error(`No PDF was saved. ${detail}`);
    }
  }
}
