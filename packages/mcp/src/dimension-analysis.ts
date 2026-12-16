import { z } from 'zod';
import { failureDetails, type Diagnostic } from './diagnostics.js';
import { fetchTrustReport, watchTrustExplanations } from './public-contract/trust-score.js';
import { preferredTrustMode, type DimensionDisplay } from './public-contract/trust-v23.js';

import { websiteTransport } from './website-transport.js';

const dimension = z.object({
  score: z.number().min(0).max(100).nullable(),
  positive_reasons: z.array(z.string()),
  negative_reasons: z.array(z.string()),
  assessment_notes: z.array(z.string()),
  tips: z.array(z.string()),
  estimated_overall_gain: z.number().min(0).max(100).nullable().describe('Estimated increase in overall trust score points.'),
  guidance_status: z.enum(['available', 'unavailable']),
});

export const analysisOutput = {
  dimensions: z.object({ connection: dimension, capability: dimension, security: dimension }),
};

const dimensionNames = [
  ['connection', 'Connection'],
  ['capability', 'Capability'],
  ['security', 'Security'],
] as const;

function markdownText(text: string): string {
  return text.replace(/\s+/gu, ' ').trim().replace(/[\\`*_\[\]<>~&]/gu, '\\$&');
}

export function formatDimensionAnalysis({ dimensions }: { dimensions: z.infer<typeof analysisOutput.dimensions> }): string {
  return dimensionNames.map(([key, name]) => {
    const item = dimensions[key];
    const score = item.score === null ? 'Score unavailable' : `${item.score}/100`;
    const lines = [`- **${name} · ${score}**`];
    for (const reason of [...item.positive_reasons, ...item.negative_reasons, ...item.assessment_notes]) {
      lines.push(`  - ${markdownText(reason)}`);
    }
    if (item.tips.length) {
      const gain = item.estimated_overall_gain === null ? '' : ` (estimated overall gain +${item.estimated_overall_gain} pts)`;
      lines.push(`  - **Improvement tips${gain}**`);
      for (const tip of item.tips) lines.push(`    - ${markdownText(tip)}`);
    }
    if (item.guidance_status === 'unavailable') lines.push('  - Some guidance is unavailable.');
    return lines.join('\n');
  }).join('\n');
}

function projectDimension(value: DimensionDisplay, guidanceUnavailable: boolean): z.infer<typeof dimension> {
  return {
    score: value.score_display.score,
    positive_reasons: value.positive_reasons,
    negative_reasons: value.negative_reasons,
    assessment_notes: value.assessment_notes ?? [],
    tips: value.tips,
    estimated_overall_gain: value.tips_gain ?? null,
    guidance_status: value.guidance_status === 'available' || (!value.guidance_status && !guidanceUnavailable)
      ? 'available' : 'unavailable',
  };
}

export async function analyzeDimensions(endpoint: string, signal: AbortSignal, fetcher: typeof fetch, diagnostic?: Diagnostic) {
  const transport = websiteTransport(fetcher);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
  let report = await fetchTrustReport(endpoint, deadline, true, transport).catch(error => {
    deadline.throwIfAborted();
    throw error;
  });
  const initialView = report.v23;
  if (report.subject.endpoint !== endpoint || !initialView) throw new Error('Missing or mismatched dimension assessment.');
  const mode = preferredTrustMode(initialView);

  if (report.explanations_status === 'pending') {
    const guidanceDeadline = AbortSignal.any([deadline, AbortSignal.timeout(45_000)]);
    try {
      await watchTrustExplanations(report, guidanceDeadline, updated => { report = updated; }, transport);
    } catch (error) {
      diagnostic?.('guidance_failed', {
        tool: '3_dimensional_analysis', phase: 'explanations', ...failureDetails(error, guidanceDeadline),
      });
      signal.throwIfAborted();
      report = { ...report, explanations_status: 'unavailable' };
    }
  }

  signal.throwIfAborted();
  const { connection, interaction, security } = (report.v23 ?? initialView).modes[mode].dimensions;
  const guidanceUnavailable = report.status === 'unavailable' || report.explanations_status === 'unavailable';
  return { assessmentId: report.export_id, dimensions: {
    connection: projectDimension(connection, guidanceUnavailable),
    capability: projectDimension(interaction, guidanceUnavailable),
    security: projectDimension(security, guidanceUnavailable),
  } };
}
