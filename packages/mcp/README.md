# Agentopia Trust Score MCP server

Published on MCPize on December 7, 2026 (Pacific):
[Agentopia Trust Score](https://mcpize.com/mcp/agentopia-trust-score).
Connect using `https://agentopia-trust-score.mcpize.run/mcp` and MCPize's sign-in
flow. The listing is a Free Community Server; gateway authentication is required.
No developer-issued API key is needed. In clients that support remote MCP OAuth,
add the gateway URL and complete MCPize sign-in when prompted. The listing's
`auth_type` is `none` because the adapter itself has no developer-key requirement;
MCPize gateway OAuth is separate. The initial CLI-created listing incorrectly
defaulted to `api_key`; this metadata was corrected after publication.

[December 10 connection validation](CONNECTION_VALIDATION.md) records current
checks and known MCPize guidance defects. Both the root gateway URL and `/mcp`
passed authenticated discovery. The public listing now explicitly says sign-in
is required; MCPize's generated “No signup” banner still needs a platform fix.

The tools use the hosted Agentopia service to assess or discuss public HTTPS MCP endpoints.

- `get_trust_score` returns `{"trust_score": <0–100 or null>}`.
- `3_dimensional_analysis` shows one text bullet each for Connection, Capability
  and Security, with reasons, notes and improvement tips as sub-bullets when
  available. Its structured JSON returns `dimensions.connection`,
  `dimensions.capability` and `dimensions.security` with their scores, positive
  and negative reasons, assessment notes and improvement tips. When the website shows an estimated
  increase in overall trust score points, the tool returns it as
  `estimated_overall_gain`. If guidance is unavailable, the tool preserves scores
  and any available guidance and marks affected dimensions with `guidance_status`.

For an interactive assessment, send `endpoint` and `enable_mochi: true`. The tool
shows its usual assessment result and returns an `assessment_id` for follow-ups.
Mochi chat starts on the first follow-up question. Call the same tool with
`assessment_id` and `question`, then use the returned `session_id` with subsequent
questions. Show only Mochi’s reply for follow-ups. Repeating the same endpoint
leaves the question in the current conversation. For a different endpoint,
start a new assessment with that URL and `enable_mochi: true`.

An endpoint-only request returns the usual assessment without a reference. If
there is no saved reference, sending the original endpoint and `question` starts
a fresh assessment for Mochi. Questions can be up to 2,000 characters.
Assessments expire after 30 minutes or when evicted.

A measured zero is preserved. Unavailable scores stay null. Scoring version is 2.3.

```json
{"endpoint":"https://example.com/mcp"}
```

Assessment collects bounded protocol/discovery observations and reuses available
retained evidence. `3_dimensional_analysis` requests the same explanations as the
website and PDF. Neither tool executes target tools or runs new scoring judgments.
Submissions register endpoints for monthly history. Retained
judgments are not necessarily current; automatic evidence-age expiry is not yet
implemented. A score is not a safety guarantee. Submit public endpoints without
secrets in their URLs. Target authentication credentials are not supported.

## First-time user setup

### First time using an MCP server? Start here

Agentopia runs inside an AI client such as Codex, Claude or Cursor. Adding the server connects it to your client; you then ask the client to call `get_trust_score`.

### Complete Codex walkthrough for Mac

Run each Terminal command separately and press Enter. Copy the command text only, without the `bash` label or backticks. If Codex is already installed and connected, skip to step 6.

1. **Open Terminal.** Press Command + Space, type Terminal, and press Enter.

2. **Install Codex if needed.** Run `codex --version`. If you see a version number, continue to step 3. If you see `command not found: codex`, install [Node.js LTS](https://nodejs.org/en/download), reopen Terminal, and run:

```bash
npm install -g @openai/codex
```

Then run `codex --version` again. If `npm` is also not found, finish the Node.js installation and reopen Terminal first. See [OpenAI's installation guide](https://developers.openai.com/codex/cli) for other installation options.

3. **Sign in to Codex.** This connects Codex to your OpenAI account. Skip this step if you already use Codex and are signed in.

```bash
codex login
```

Follow the browser sign-in instructions. Your Codex account and usage requirements still apply; Agentopia's MCP service is free.

4. **Add Agentopia to Codex.** This saves the server connection; it does not request a score yet.

```bash
codex mcp add agentopia-trust-score --url https://agentopia-trust-score.mcpize.run
```

If browser sign-in opens, sign in to MCPize and approve the connection. If the server is already configured, skip adding it again and continue.

5. **Finish MCPize sign-in if needed.** This is separate from your OpenAI sign-in. If step 4 already completed MCPize login, skip this command.

```bash
codex mcp login agentopia-trust-score
```

Sign in or create a free MCPize account in the browser, then return to Terminal. No developer-issued API key is needed. **“Successfully logged in” means setup is complete. It does not automatically request a score. Continue to step 6.**

6. **Start Codex.** Run this in Terminal. If Codex was already open before setup, exit that session and start a new one.

```bash
codex
```

Complete any first-run prompts. Once you see Codex's message input, continue below.

7. **Request your first score.** Paste the following into the Codex message input—not into the Terminal shell—and press Enter:

```text
Use Agentopia's get_trust_score tool to assess https://agentopia.hanhanwu.com/demo-mcp
```

If Codex asks permission to call the tool, approve it. Wait for the assessment to finish. You should receive a trust score; `{"trust_score": 83.8}` is an example, not a guaranteed value. `null` means the score is unavailable. Replace the demo URL with another public HTTPS MCP endpoint for your next request.

### If you get stuck

- **Logged in, but nothing happens:** Setup has finished. Start `codex`, then send the example request inside Codex.
- **Command not found:** Complete step 2. If you just installed Codex, reopen Terminal and try again.
- **Tool is missing:** Exit and reopen Codex. Run `codex mcp list` in Terminal to check that `agentopia-trust-score` is configured. If it is missing, repeat step 4; if sign-in is needed, repeat step 5.
- **Server is busy or returns 429:** Wait briefly before making another request.
- **Using Claude, Cursor or VS Code instead:** Use that client's tab in MCPize's connection panel, finish sign-in, then send the same example request inside your AI client.

[Official Codex MCP setup guide](https://developers.openai.com/codex/mcp)

## Local verification

Requires Node.js 22.12 or newer. `get_trust_score` uses the published Agentopia
SDK. The build copies the website's public report helpers into `src/public-contract`
for the dimension analysis. MCPize receives these copies with the adapter source.

```bash
cd packages/mcp
npm ci
npm test
npm start
```

The stateless Streamable HTTP endpoint is `/mcp`; health check is `/healthz`.
The server binds to `0.0.0.0` on `$PORT` (default 8080). Only one protocol request
runs at a time per instance; concurrent requests receive 429 with Retry-After.
The adapter returns `X-Request-Id` on MCP POST responses. Its structured logs use
that ID to correlate adapter, assessment and explanation events. Logs omit request
arguments, assessed URLs, Mochi questions and replies, response bodies and raw error messages.
Assessment POSTs are never retried. Assessments have a 120-second adapter deadline.
Mochi has a separate 35-second chat deadline for each tool call, including when
the call first runs an assessment. The hosted gateway and client may impose their own deadlines.
The dimension analysis polls the website's explanations API using the same
assessment reference for up to 45 seconds within that deadline. The adapter uses
`https://agentopia.hanhanwu.com/api/trust-score/v1` and requires no scorer,
database or LLM secrets. Existing gateway limits still apply.
This beta endpoint has no application-level authentication; configure MCPize access
and usage limits in its dashboard. Those limits do not protect the separate public
Agentopia API. Scaling MCPize does not increase backend scoring capacity.

Browser requests with Origin are denied unless explicitly allowed using a
comma-separated `MCP_ALLOWED_ORIGINS` environment variable. Normal server-to-server
MCP clients omit Origin. Add only the actual MCPize playground origin if needed.

## MCPize release

Run from this directory to test the adapter and prepare its public report helpers before upload.

```bash
npx --no-install mcpize login
npm test
npx --no-install mcpize doctor
npx --no-install mcpize deploy --yes --skip-wizard
npx --no-install mcpize status
npx --no-install mcpize publish
```

The CLI saves account credentials under `~/.mcpize`; do not commit them or local
server-link files. Use the MCP connection URL supplied by MCPize, and verify tool
discovery plus a call against `https://agentopia.hanhanwu.com/demo-mcp` before
publishing. Verify effective platform timeouts with a complete hosted assessment.
If the platform cuts off normal requests, resolve that before publication.

To verify the hosted service using the signed-in CLI account:

```bash
MCP_SMOKE_URL=https://agentopia-trust-score.mcpize.run/mcp node scripts/smoke.mjs --assess --mcpize-auth
```

Use `--analysis` to call only the dimension tool or `--mochi` to check that both
tools can answer questions and follow-ups on their saved assessments. Set `MCP_SMOKE_TARGET` to verify a specific endpoint in
place of the owned demo.

`listing.json` contains the reviewed marketplace text. After a successful hosted
smoke check, `node scripts/publish-listing.mjs` saves that text and publishes the
free listing. These release scripts use the pinned MCPize CLI's internal API
helpers; review compatibility before upgrading the CLI.

The first hosted smoke check returned `{"trust_score":83.8}` for Agentopia's
owned demo endpoint. This is an assessment snapshot, not a fixed expected score.
Deployment ID: `93b6cecd-6d82-457a-bfd6-f07f1df9c7e2`; server ID:
`8c78b315-0a05-46ee-9b11-04df23c1cc97`. Deployment used local source files; it does
not establish that those files were committed or pushed. The CLI's Git SHA label
identifies the preexisting repository HEAD, not a commit containing the adapter.

Suggested listing:

- Title: **Agentopia Trust Score**
- Description: **Get an MCP endpoint's Agentopia trust score across Connection,
  Capability and Security, using current protocol observations and available
  retained test evidence.**
- Tools: `get_trust_score` and `3_dimensional_analysis`, both with Mochi follow-ups.
- Initial access: free beta with bounded usage; no paid plan is needed to test.

Deploying does not itself establish marketplace visibility. Check the listing
status after publication and use the client connection instructions from MCPize.
