/** Display-only V2.3 contract. Calculation and evidence stay in the private service. */
export const TRUST_DIMENSIONS = ['connection', 'interaction', 'security'] as const;
export type TrustDimension = typeof TRUST_DIMENSIONS[number];
export type TrustMode = 'static' | 'combined';
export const DIMENSION_LABELS: Record<TrustDimension, string> = {connection: 'Connection', interaction: 'Capability', security: 'Security'};
export type ScoreDisplay = {ratio: number; score: number | null; maximum: number; rating: string | null; color: string};
export type DimensionDisplay = {tip_estimated_gains?: (number | null)[]; tips_gain?: number | null; assessment_notes?: string[]; guidance_status?: 'available' | 'unavailable' | 'pending'; score_display: ScoreDisplay; positive_reasons: string[]; negative_reasons: string[]; tips: string[]; dynamic_status: string; blocked: boolean};
export type V23Display = {version: '2.3'; saved_static_date?: string; modes: Record<TrustMode, {score_display: ScoreDisplay; dimensions: Record<TrustDimension, DimensionDisplay>}>};
/** Use the same evidence-availability rule for website and terminal displays. */
export function hasDynamicScores(display: V23Display): boolean {
  return TRUST_DIMENSIONS.some(d => ['partial', 'available'].includes(display.modes.combined.dimensions[d].dynamic_status));
}
/** One public display mode; a measured zero still counts as available evidence. */
export function preferredTrustMode(display: V23Display): TrustMode {
  return hasDynamicScores(display) ? 'combined' : 'static';
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const invalid = (): never => {throw new Error('The assessment service returned an invalid V2.3 display.');};
function display(v: unknown): ScoreDisplay {
  if (!record(v) || typeof v.ratio !== 'number' || !Number.isFinite(v.ratio) || v.ratio < 0 || v.ratio > 1 || v.maximum !== 100
    || (v.score === null ? v.ratio !== 0 || v.rating !== null : typeof v.score !== 'number' || !Number.isFinite(v.score)
      || Math.abs(v.score - v.ratio * 100) > .05000001 || v.score < 0 || v.score > 100 || !['Poor', 'Fair', 'Good', 'Very Good'].includes(String(v.rating)))
    || typeof v.color !== 'string' || !/^#[0-9a-f]{6}$/iu.test(v.color)) return invalid();
  return {ratio: v.ratio, score: v.score as number | null, maximum: 100, rating: v.rating as string | null, color: v.color};
}
function strings(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > 100 || v.some(x => typeof x !== 'string' || !x.trim() || x.length > 4096)) return invalid();
  return [...v];
}
export function parseV23Display(value: unknown): V23Display {
  if (!record(value) || value.version !== '2.3' || !record(value.modes)) return invalid();
  const savedDate = value.saved_static_date;
  if (savedDate !== undefined && (typeof savedDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(savedDate))) return invalid();
  const modes = {} as V23Display['modes'];
  for (const mode of ['static', 'combined'] as const) {
    const v = value.modes[mode];
    if (!record(v) || !record(v.dimensions)) return invalid();
    const overall = display(v.score_display);
    const headroom = overall.score === null ? 0 : 100 * (1 - overall.ratio);
    const dimensions = {} as V23Display['modes'][TrustMode]['dimensions'];
    for (const d of TRUST_DIMENSIONS) {
      const item = v.dimensions[d];
      if (record(item) && item.guidance_status !== undefined && !['available','unavailable','pending'].includes(String(item.guidance_status))) return invalid();
      if (!record(item) || typeof item.blocked !== 'boolean'
        || !['not_selected', 'static_only', 'unavailable', 'partial', 'available'].includes(String(item.dynamic_status))) return invalid();
      const tips = strings(item.tips);
      const gains = item.tip_estimated_gains ?? tips.map(() => null);
      const validGain = (gain: unknown): gain is number | null => gain === null || (typeof gain === 'number'
        && Number.isFinite(gain) && gain >= 0 && overall.score !== null && gain <= headroom + .05000001);
      if (!Array.isArray(gains) || gains.length !== tips.length || !gains.every(validGain)
        || !validGain(item.tips_gain ?? null)) return invalid();
      const total = item.tips_gain ?? null;
      if (total !== null && (gains.some(gain => gain === null)
        || (total as number) > gains.reduce((sum: number, gain: number | null) => sum + (gain ?? 0), 0) + .05 * (gains.length + 1))) return invalid();
      dimensions[d] = {tip_estimated_gains:[...gains], tips_gain:total as number | null, score_display: display(item.score_display), positive_reasons: strings(item.positive_reasons ?? []), negative_reasons: strings(item.negative_reasons ?? []), tips,
        blocked: item.blocked, dynamic_status: String(item.dynamic_status),
        assessment_notes: strings(item.assessment_notes ?? []),
        ...(item.guidance_status === undefined ? {} : {guidance_status: item.guidance_status as 'available' | 'unavailable' | 'pending'})};
    }
    modes[mode] = {score_display: overall, dimensions};
  }
  return {version: '2.3', ...(savedDate ? {saved_static_date: savedDate} : {}), modes};
}
