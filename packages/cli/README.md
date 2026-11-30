# Agentopia CLI

Save a PDF with an MCP server's overall Trust Score, Connection, Capability and
Security scores, Reasons and Improvement tips from Agentopia's hosted backend. No API key,
local scorer, Python installation or Mochi chat session is required.

Requires Node.js 20.19+ or 22.12+. After this package is published to npm:

```bash
npx @agentopia/cli https://example.com/mcp
```

The default command shows only `Preparing PDF…` while working, saves a PDF in the
current directory, then prints its full path. Scores and guidance stay in the PDF.
Generated filenames include the endpoint
hostname, timestamp and a random suffix. Existing files are never overwritten.
Choose a path with `--output report.pdf` or `-o report.pdf`.

The PDF uses the website's dark style, arch Trust Score and dimension radar, with
the Agentopia logo on every page. Static appears on the left, with Static + Dynamic
on the right when available; Static alone is centered. Reasons and Improvement
tips sit below each radar, with the current dimension score beside each card title.
Static + Dynamic scores and guidance are included
automatically when the website's response indicates available or partial dynamic
evidence in any dimension. There is no mode option. Missing scores remain
Unavailable; an overall score requires at least two scored dimensions.
Reasons explain findings directly; no blocked label is displayed. Missing
evidence is described separately and never treated as a score of zero.

For the full report in the terminal without creating a file:

```bash
npx @agentopia/cli https://example.com/mcp --text
```

For automation:

```bash
npx @agentopia/cli https://example.com/mcp --json > assessment.json
```

`--json` creates no PDF. JSON stdout contains one object with `schema_version`, `displayed_modes`, and the
validated website `report`. The report preserves both API mode projections;
`displayed_modes` identifies which have evidence to display. Progress and warnings
go to stderr. Exit code 0 means a valid report was returned, including reports
with unavailable evidence or explanations; 1 means input, assessment, or requested PDF failure;
130 means cancellation. Scores are snapshots, not monitoring.

The CLI submits one assessment, receives its scores, then polls explanations for the
same report for up to 75 seconds. Failed explanation retrieval preserves scores
and available fallback tips. It never automatically repeats assessment POSTs.
PDF export uses that same retained report reference. If downloading or saving
fails, the CLI reports that no PDF was saved and exits with code 1, without
printing scores or guidance. An older PDF format is rejected rather than silently
returning a report without the current dimension scores.
The service currently keeps reports in memory for up to 30 minutes; restarts or
eviction can make explanation retrieval unavailable. Hosted assessment accepts
public HTTPS MCP endpoints and uses anonymous discovery, just like the website.
Dynamic Capability/Security evidence requires matching retained backend evidence;
the CLI does not execute new tool tests.

Scores and prose come directly from the same API, public validators and polling
logic as Studio. Separate assessments can differ with endpoint behavior, retained
evidence and generated wording. This package contains no scoring policies or
provider credentials.

## Hosted PDF service

The V2.3 PDF layout and format marker are deployed in the private Trust Service,
Studio API bridge, and Cloudflare Worker. The CLI checks the public
`X-Agentopia-PDF-Format: dimensions-v23` response header before saving.
The PDF renderer uses existing server-side Chromium; end users install no browser.

## Develop and package

From the Agentopia repository root:

```bash
npm install
npm run build:cli
node packages/cli/dist/agentopia.js https://example.com/mcp
npm pack ./packages/cli --pack-destination /tmp
```

The package bundles shared display code and has no runtime dependencies. Its
`prepack` build requires the repository's development dependencies. Publishing
requires npm access to the `@agentopia` scope; no package has been published by
these instructions.
