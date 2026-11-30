import { afterEach, describe, expect, it, vi } from 'vitest';
import { displayResponse } from '../../../apps/studio/src/trust-display.fixture.ts';
import { displayedModes, renderScores, renderGuidance, runCLI, websiteTransport, WEBSITE } from './cli.ts';
import { parseTrustResponse } from '../../../apps/studio/src/trust-score.ts';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { savePDF } from './save-pdf.ts';

function payload(state = 'complete', dynamic = 'unavailable') {
  const display = (score: number | null) => ({ score, ratio: (score ?? 0) / 100, maximum: 100, rating: score === null ? null : 'Good', color: '#61c7ff' });
  const dimension = (score: number | null, status: string) => ({
    score_display: display(score), positive_reasons: ['Discovery succeeded.'], negative_reasons: [] as string[],
    tips: ['Check access.'], assessment_notes: [], dynamic_status: status, blocked: false,
    guidance_status: state === 'pending' ? 'pending' : 'available', tips_gain: null, tip_estimated_gains: [null],
  });
  const mode = (status: string) => ({ score_display: display(60), dimensions: {
    connection: dimension(60, status), interaction: dimension(60, 'unavailable'), security: dimension(null, 'unavailable'),
  } });
  const value = displayResponse();
  return { ...value, report: { ...value.report, explanations_status: state,
    v23: { version: '2.3', modes: { static: mode('not_selected'), combined: mode(dynamic) } } } };
}
const response = (value: unknown) => new Response(JSON.stringify(value));
const output = () => ({ out: vi.fn(), err: vi.fn() });
const signal = () => new AbortController().signal;
const pdfResponse = (body = '%PDF-1.7\nexample', format = 'dimensions-v23') => new Response(body, { headers: { 'Content-Type': 'application/pdf', 'X-Agentopia-PDF-Format': format } });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('terminal assessment', () => {
  it.each(['unavailable', 'not_selected', 'static_only'])('shows only Static for %s dynamic evidence', status => {
    const report = parseTrustResponse(payload('complete', status));
    expect(displayedModes(report)).toEqual(['static']);
    expect(renderScores(report)).not.toContain('Static + Dynamic');
    expect(renderScores(report)).toContain('Security: Unavailable');
  });
  it.each(['partial', 'available'])('automatically includes Static + Dynamic for %s evidence', async status => {
    const io = output();
    const fetcher = vi.fn().mockResolvedValue(response(payload('complete', status)));
    await runCLI(['https://example.com/mcp', '--text'], io, signal(), fetcher);
    expect(io.out.mock.calls[0][0]).toContain('Static + Dynamic');
    expect(io.out.mock.calls[1][0]).toContain('Discovery succeeded.');
    expect(fetcher.mock.calls[0][0].href).toBe(`${WEBSITE}/api/trust-score/v1`);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ type: 'mcp', identifier: 'https://example.com/mcp', defer_explanations: true });
    expect(fetcher.mock.calls[0][1].headers).not.toHaveProperty('Authorization');
  });
  it('polls one retained assessment and emits exactly one JSON result without private fields', async () => {
    vi.useFakeTimers();
    const initial = payload('pending', 'partial'), finished = payload('complete', 'partial');
    Object.assign(finished.report.v23.modes.static.dimensions.connection, { internal_metadata: 'PRIVATE_SENTINEL' });
    const fetcher = vi.fn().mockResolvedValueOnce(response(initial)).mockResolvedValueOnce(response(finished));
    const io = output();
    const work = runCLI(['https://example.com/mcp', '--json'], io, signal(), fetcher);
    await vi.advanceTimersByTimeAsync(1000);
    await work;
    expect(io.out).toHaveBeenCalledTimes(1);
    const result = JSON.parse(io.out.mock.calls[0][0]);
    expect(result.displayed_modes).toEqual(['static', 'combined']);
    expect(result.report).toEqual(parseTrustResponse(finished));
    expect(io.out.mock.calls[0][0]).not.toContain('PRIVATE_SENTINEL');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1][0].pathname).toBe('/api/trust-score/v1/explanations');
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ export_id: initial.report.export_id });
  });
  it('preserves scores and fallbacks when explanation polling fails', async () => {
    vi.useFakeTimers();
    const initial = payload('pending');
    const fetcher = vi.fn().mockResolvedValueOnce(response(initial)).mockResolvedValueOnce(new Response('{"error":"Expired report."}', { status: 410 }));
    const io = output();
    const work = runCLI(['https://example.com/mcp', '--json'], io, signal(), fetcher);
    await vi.advanceTimersByTimeAsync(1000);
    await work;
    const result = JSON.parse(io.out.mock.calls[0][0]);
    expect(result.report.explanations_status).toBe('unavailable');
    expect(result.report.v23.modes.static.score_display).toEqual(initial.report.v23.modes.static.score_display);
    expect(result.report.v23.modes.static.dimensions.connection.tips).toEqual(['Check access.']);
    expect(result.report.v23.modes.static.dimensions.connection.guidance_status).toBe('unavailable');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('rejects changed scores during polling and retains the original report', async () => {
    vi.useFakeTimers();
    const initial = payload('pending'), changed = payload();
    changed.report.v23.modes.static.dimensions.connection.score_display.score = 61;
    changed.report.v23.modes.static.dimensions.connection.score_display.ratio = .61;
    const fetcher = vi.fn().mockResolvedValueOnce(response(initial)).mockResolvedValueOnce(response(changed));
    const io = output();
    const work = runCLI(['https://example.com/mcp', '--json'], io, signal(), fetcher);
    await vi.advanceTimersByTimeAsync(1000);
    await work;
    expect(JSON.parse(io.out.mock.calls[0][0]).report.v23.modes.static.dimensions.connection.score_display.score).toBe(60);
    expect(io.err.mock.calls.flat().join('')).toContain('retained assessment changed');
  });
  it('bounds explanation waiting without submitting another assessment', async () => {
    vi.useFakeTimers();
    // Native AbortSignal.timeout uses real time even when Vitest timers are fake.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new Error('Timed out.')), ms);
      return controller.signal;
    });
    const fetcher = vi.fn().mockImplementation(async () => response(payload('pending')));
    const io = output();
    const work = runCLI(['https://example.com/mcp', '--json'], io, signal(), fetcher);
    await vi.advanceTimersByTimeAsync(76_000);
    await work;
    expect(JSON.parse(io.out.mock.calls[0][0]).report.explanations_status).toBe('unavailable');
    expect(fetcher.mock.calls.filter(call => call[0].pathname === '/api/trust-score/v1')).toHaveLength(1);
  });
  it('does not replay a failed assessment or write a partial JSON document', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{"error":"Busy."}', { status: 429 }));
    const io = output();
    await expect(runCLI(['https://example.com/mcp', '--json'], io, signal(), fetcher)).rejects.toThrow('busy');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(io.out).not.toHaveBeenCalled();
  });
  it('supports help and rejects mode selection and invalid inputs without a request', async () => {
    const fetcher = vi.fn(), io = output();
    await runCLI(['--help'], io, signal(), fetcher);
    expect(io.out.mock.calls[0][0]).toContain('Usage:');
    for (const args of [[], ['http://localhost/mcp'], ['https://user@example.com'], ['https://example.com', '--mode', 'combined']]) {
      await expect(runCLI(args, io, signal(), fetcher)).rejects.toThrow();
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('keeps zero scores and suppresses overall scores when only one dimension is scored', () => {
    const value = payload();
    value.report.v23.modes.static.dimensions.connection.score_display.score = 0;
    value.report.v23.modes.static.dimensions.connection.score_display.ratio = 0;
    value.report.v23.modes.static.dimensions.interaction.score_display = { score: null, ratio: 0, maximum: 100, rating: null, color: '#61c7ff' };
    const rendered = renderScores(parseTrustResponse(value));
    expect(rendered).toContain('Connection: 0/100');
    expect(rendered).toContain('needs at least two scored dimensions');
  });
  it('limits oversized responses and strips terminal controls from human output', async () => {
    await expect(websiteTransport(vi.fn().mockResolvedValue(new Response('x'.repeat(512 * 1024 + 1))))('/test')).rejects.toThrow('size limit');
    const value = payload();
    value.report.subject.endpoint += '\u001b]malicious\u0007';
    expect(renderScores(parseTrustResponse(value))).not.toMatch(/[\u001b\u0007]/u);
  });
  it('downloads a validated dimension PDF by default using the same report reference', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(payload('complete', 'partial'))).mockResolvedValueOnce(pdfResponse());
    const io = output(), save = vi.fn().mockResolvedValue('/tmp/report.pdf');
    await runCLI(['https://example.com/mcp'], io, signal(), fetcher, save);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1][0].pathname).toBe('/api/trust-score/v1/pdf');
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ export_id: 'synthetic-export-reference' });
    expect(save).toHaveBeenCalledWith(expect.any(Uint8Array), expect.stringMatching(/^agentopia-example.com-.*\.pdf$/u));
    expect(io.out.mock.calls).toEqual([['PDF saved to: /tmp/report.pdf\n']]);
    expect(io.err.mock.calls).toEqual([['Preparing PDF…\n']]);
  });
  it('accepts a chosen PDF path and does not truncate an existing file', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(payload())).mockResolvedValueOnce(pdfResponse());
    const save = vi.fn().mockResolvedValue('/tmp/chosen.pdf');
    await runCLI(['https://example.com/mcp', '--output', '/tmp/chosen.pdf'], output(), signal(), fetcher, save);
    expect(save.mock.calls[0][1]).toBe('/tmp/chosen.pdf');
    const directory = await mkdtemp(join(tmpdir(), 'agentopia-pdf-'));
    try {
      const path = join(directory, 'report.pdf');
      await savePDF(Buffer.from('%PDF-original'), path);
      await expect(savePDF(Buffer.from('%PDF-new'), path)).rejects.toThrow();
      expect(await readFile(path, 'utf8')).toBe('%PDF-original');
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
  it.each([
    () => pdfResponse('%PDF-legacy', 'legacy'),
    () => pdfResponse('invalid'),
    () => new Response('{"error":"Expired report."}', { status: 410 }),
  ])('reports PDF failures without printing assessment details', async makeResponse => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(payload())).mockResolvedValueOnce(makeResponse());
    const save = vi.fn(), io = output();
    await expect(runCLI(['https://example.com/mcp'], io, signal(), fetcher, save)).rejects.toThrow('No PDF was saved');
    expect(save).not.toHaveBeenCalled();
    expect(io.out).not.toHaveBeenCalled();
    expect(io.err.mock.calls).toEqual([['Preparing PDF…\n']]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('reports a save failure without printing assessment details', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(payload())).mockResolvedValueOnce(pdfResponse());
    const save = vi.fn().mockRejectedValue(new Error('File already exists.')), io = output();
    await expect(runCLI(['https://example.com/mcp'], io, signal(), fetcher, save)).rejects.toThrow('File already exists');
    expect(io.out).not.toHaveBeenCalled();
    expect(io.err.mock.calls).toEqual([['Preparing PDF…\n']]);
  });
  it('keeps PDF preparation quiet when explanation polling fails', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValueOnce(response(payload('pending')))
      .mockResolvedValueOnce(new Response('{"error":"Explanations unavailable."}', { status: 503 }))
      .mockResolvedValueOnce(pdfResponse());
    const io = output(), save = vi.fn().mockResolvedValue('/tmp/report.pdf');
    const work = runCLI(['https://example.com/mcp'], io, signal(), fetcher, save);
    await vi.advanceTimersByTimeAsync(1000);
    await work;
    expect(io.err.mock.calls).toEqual([['Preparing PDF…\n']]);
    expect(io.out.mock.calls).toEqual([['PDF saved to: /tmp/report.pdf\n']]);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it('rejects conflicting outputs and keeps internal blocker flags out of score labels', async () => {
    const fetcher = vi.fn();
    for (const args of [['--json', '--text'], ['--json', '-o', 'a.pdf'], ['-o', 'a.txt']]) {
      await expect(runCLI(['https://example.com/mcp', ...args], output(), signal(), fetcher)).rejects.toThrow();
    }
    expect(fetcher).not.toHaveBeenCalled();
    const value = payload();
    value.report.v23.modes.static.dimensions.connection.blocked = true;
    value.report.v23.modes.static.dimensions.connection.negative_reasons = ['An essential check failed.'];
    expect(renderScores(parseTrustResponse(value))).not.toContain('blocked');
    expect(renderGuidance(parseTrustResponse(value))).not.toContain('blocked');
    expect(renderGuidance(parseTrustResponse(value))).toContain('An essential check failed.');
  });
});
