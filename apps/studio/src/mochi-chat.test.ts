import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderDimensionCard, requestMochi } from './mochi-chat.ts';
import type { DimensionDisplay } from './trust-v23.ts';
afterEach(()=>vi.unstubAllGlobals());
describe('Mochi client contract',()=>{
  it('sends only the conversation request and accepts a bounded reply',async()=>{
    const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({session_id:'synthetic-session-reference',reply:'Example reply.'})));vi.stubGlobal('fetch',fetcher);
    const signal=new AbortController().signal;
    await expect(requestMochi({export_id:'synthetic-export-reference'},signal)).resolves.toEqual({session_id:'synthetic-session-reference',reply:'Example reply.'});
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({export_id:'synthetic-export-reference'});
  });
  it('does not surface upstream diagnostic text',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('PRIVATE_SENTINEL',{status:502})));
    await expect(requestMochi({export_id:'synthetic-export-reference'},new AbortController().signal)).rejects.toThrow('Mochi could not reply. Try again.');
  });
});

describe('dimension evidence gaps', () => {
  const dimension = (overrides: Partial<DimensionDisplay> = {}): DimensionDisplay => ({
    score_display: { score: 60, ratio: .6, maximum: 100, rating: 'Good', color: '#61c7ff' },
    positive_reasons: [], negative_reasons: [], tips: [], dynamic_status: 'unavailable', blocked: false,
    guidance_status: 'unavailable', ...overrides,
  });
  it('keeps availability notes neutral while preserving actual negative findings', () => {
    const html = renderDimensionCard('Capability', 'Static + Dynamic', dimension({
      assessment_notes: ['Tool tests are not yet available.'], negative_reasons: ['An observed issue.'],
    }));
    expect(html).toContain('mochi-chat__reasons--neutral" aria-label="Assessment availability"');
    expect(html).toContain('mochi-chat__reasons--negative" aria-label="What lowered the score"');
    expect(html).not.toContain('could not be generated');
    expect(html).not.toContain('Run a new assessment');
  });
  it('shows useful context when a score has no generated explanations', () => {
    const html = renderDimensionCard('Capability', 'Static', dimension());
    expect(html).toContain('This score is based on the available checks.');
    expect(html).not.toContain('<h4>Reasons</h4>');
    expect(html).not.toContain('Improvement tips');
  });
  it('distinguishes an unassessed dimension from a measured zero', () => {
    const missing = dimension({score_display: {score: null, ratio: 0, maximum: 100, rating: null, color: '#61c7ff'}});
    expect(renderDimensionCard('Security', 'Static', missing)).toContain('More evidence is needed');
    const zero = dimension({score_display: {...missing.score_display, score: 0, rating: 'Poor'}});
    expect(renderDimensionCard('Security', 'Static', zero)).toContain('This score is based on the available checks.');
  });
});
