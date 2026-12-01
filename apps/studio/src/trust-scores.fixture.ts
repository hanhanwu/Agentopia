/** Synthetic public integration data. */
export function scoreFixture() {
  const dimension = { score: 60, dynamic_status: 'unavailable' };
  const mode = { score: 60, dimensions: { connection: { ...dimension }, interaction: { ...dimension }, security: { ...dimension } } };
  return { schema_version: '2.0', scoring_version: '2.3', subject: { endpoint: 'https://example.com/mcp' },
    assessed_at: '2026-11-30T12:00:00.000Z', dynamic_evidence_source: 'retained',
    modes: { static: structuredClone(mode), combined: structuredClone(mode) } };
}

