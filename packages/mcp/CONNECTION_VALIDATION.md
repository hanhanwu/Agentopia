# MCPize connection validation — December 10, 2026 Pacific

The hosted Agentopia service works through MCP and MCPize's terminal REST route.
The marketplace's connection guidance is **not fully validated**: there are
confirmed generated-guidance defects, and most clients are not installed here.

## Verified service behavior

- Anonymous MCP initialization at both `https://agentopia-trust-score.mcpize.run`
  and `/mcp` returned **401**, with a Bearer OAuth challenge and protected-resource
  metadata URL. Free access requires MCPize sign-in.
- Authenticated SDK initialization and discovery succeeded at both URLs, finding
  exactly `get_trust_score`. The root URL advertised by the listing is usable.
- Authenticated MCP assessment of the owned demo endpoint returned
  `{"trust_score":83.8}`. This is a snapshot, not a fixed expected value.
- The tool already connected to this Codex session separately returned the same
  result. This establishes use of the existing connection, not a fresh OAuth flow.
- Pinned MCPize CLI 1.3.0 `run ... --list --json` returned the one-tool catalog.
  Its response reports a December 8 discovery timestamp; this REST catalog is
  saved metadata, not independent proof of fresh MCP discovery.
- The CLI's REST call below returned `type: "json"`, `data.trust_score: 83.8` and
  reported latency of 5000 ms:

```bash
npx mcpize@1.3.0 login
npx mcpize@1.3.0 run agentopia-trust-score/get_trust_score -s endpoint=https://agentopia.hanhanwu.com/demo-mcp --json
```

The test used the installed pinned CLI and its existing signed-in session. A
new npm download and a fresh CLI sign-in were not part of this check.

All seven adapter tests passed, covering discovery, numeric/zero/null outputs,
invalid inputs, rate limiting without retries, and internal-error redaction.

## Authentication wording changed on the live listing

The local `listing.json` and the owned public listing now say:

> Free; MCPize sign-in required.

The About section begins by explaining that access is free, OAuth sign-in is
required, and no developer-issued API key is needed. The Access bullet agrees.
The update was saved with `saveSEO` and confirmed on a fresh public page URL;
an earlier cached canonical page briefly continued to show the old text.

MCPize's generated Free Community Server banner still says **No signup**, and
its Claude manual setup note still says authentication is unnecessary. Its public
connection component hardcodes the banner text and treats adapter `auth_type:
none` as unauthenticated access. The adapter has no API-key requirement; the
gateway separately requires OAuth. Changing metadata to request an API key would
misdescribe the service. The generated text needs a MCPize platform change.

## Platform coverage

Browser checks used a fresh anonymous Chrome context. All 13 platform selectors
opened their panels. Every visible Copy control was exercised, and copied JSON
was parsed. Cursor, VS Code and Kiro install handlers generated the expected
endpoint and valid payloads; application navigation was intercepted in the test.
That verifies payload generation, not successful application installation.

| Platform | Guidance / browser result | Actual client execution |
|---|---|---|
| Claude / Claude Code | Connector link has the right name and URL; command and copied JSON agree with the [Claude Code guide](https://code.claude.com/docs/en/mcp). Generated no-auth note is wrong. | Blocked: client absent; fresh connector sign-in not tested. |
| Codex | Command and copied TOML are valid. Rendered TOML header has extra newlines; see defect below. Shared configuration description agrees with the [official guide](https://learn.chatgpt.com/docs/extend/mcp?surface=cli). | Existing connected tool passed. CLI 0.174.0 recognizes the advertised flags. Install dry-run reported `already_installed`; clean install/login/restart not tested. |
| Cursor | JSON and decoded install payload target the right endpoint. [Current documentation](https://cursor.com/docs/context/mcp) redirected to Grok Build documentation during review; product/version compatibility remains unconfirmed. | Blocked: client absent. |
| VS Code | JSON uses `servers`, with `type: http`; CLI and decoded install payload agree with the [official guide](https://code.visualstudio.com/docs/agent-customization/mcp-servers). | App installed, but isolated installation, Copilot sign-in and execution not tested. `code` is absent from PATH. |
| Antigravity | Manual `mcpServers` / `serverUrl` shape and config locations agree with the [official guide](https://antigravity.google/docs/mcp/). CLI command not executed. | Blocked: client absent. |
| ChatGPT | URL copy works and steps explicitly select OAuth. [Official documentation](https://learn.chatgpt.com/docs/extend/mcp?surface=web) establishes remote MCP through plugins. Exact custom-server creation UI, plan eligibility and this connector's sign-in remain unverified. | App installed; separate ChatGPT plugin connection not tested. |
| Copilot CLI | Command and JSON agree with the [official guide](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers). | Blocked: CLI absent. |
| Devin Desktop | JSON copy works. Platform label/config path and OAuth behavior not independently confirmed; generic JSON validity is insufficient. | Blocked: client absent. |
| Cline | `type: streamableHttp`, URL and CLI syntax agree with the [official guide](https://docs.cline.bot/mcp/mcp-overview). | Blocked: CLI absent; extension execution not tested. |
| Zed | `context_servers` / `url` agrees with the [official guide](https://zed.dev/docs/ai/mcp). Note should say merge the top-level object, rather than paste that entire object inside `context_servers`. | Blocked: client absent. |
| OpenCode | `mcp`, `type: remote`, `enabled` and CLI syntax agree with the [official guide](https://opencode.ai/docs/mcp-servers/). | Blocked: client absent. |
| Gemini CLI | **Failed documentation check:** manual config uses `url` and `type: http`; the [official guide](https://geminicli.com/docs/tools/mcp-server/) uses `httpUrl` for Streamable HTTP and `url` for legacy SSE. Advertised CLI command selects HTTP correctly. | Blocked: CLI absent; corrected manual config not executed in Gemini. |
| Kiro | Manual paths/config agree with the [official guide](https://kiro.dev/docs/mcp/configuration/); decoded install payload targets the right endpoint. | Blocked: client absent. |

## Confirmed marketplace problems and workarounds

1. **Authentication contradiction.** Corrected editable listing text is live.
   Generated banner/manual note and unauthenticated code samples remain wrong.
   Use a client with remote MCP OAuth support and complete MCPize sign-in.
2. **Codex rendered TOML differs from copied TOML.** The visible snippet renders
   `[`, the table name and `]` on separate lines. The Copy config value parses
   successfully with Python `tomllib`. Use the copy button, the CLI command, or
   the correct snippet below. MCPize needs to repair its TOML rendering.
3. **Gemini manual configuration selects the wrong transport.** Use `httpUrl`
   as shown below, or the listing's `gemini mcp add ... --transport http` command.
4. **Code tabs are templates, not runnable Agentopia examples.** TypeScript,
   Python and cURL omit the OAuth token and use `your-tool-name`; they cannot
   complete as pasted. Raw responses can also be SSE, so the examples' assumption
   of ordinary JSON requires verification after authentication. Prefer an MCP
   SDK that implements OAuth/transport handling or the working terminal route.
5. **API Docs did not render.** The link returned HTTP 200 but showed only the
   navigation, breadcrumb and loading skeleton after 15 seconds, with no page
   errors. This is an observed anonymous-browser failure, not proof of a universal
   outage. A signed-in retest and platform investigation remain necessary.

The public playground returned HTTP 200 and explicitly requested sign-in. Tool
execution inside that playground remains blocked on browser sign-in. The generic
weather example is a placeholder; use the owned demo endpoint for repeatable
verification. Terminal advanced snippets also need this replacement.

Correct Codex TOML:

```toml
[mcp_servers.agentopia-trust-score]
url = "https://agentopia-trust-score.mcpize.run"
```

Then complete `codex mcp login agentopia-trust-score` if needed and start a new
Codex session before requesting the tool. The current [Codex guide](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)
documents those commands and OAuth support.

Correct Gemini manual configuration, to merge into `~/.gemini/settings.json`:

```json
{
  "mcpServers": {
    "agentopia-trust-score": {
      "httpUrl": "https://agentopia-trust-score.mcpize.run"
    }
  }
}
```

Complete Gemini's MCP OAuth flow when prompted. This correction is based on
documentation; a Gemini client run remains required.

## Reproduce and finish

Run from the Agentopia repository root, where Playwright is installed:

```bash
node packages/mcp/scripts/check-marketplace.mjs /tmp/agentopia-marketplace-audit
```

The script captures screenshots, public text, clipboard values and intercepted
install URLs. It exits nonzero for the observed Codex display mismatch and
detected guidance defects. It does not install applications or run scoring tools.
The retained browser JSON is under `validation/2026-12-10/`; screenshots from this
run are under `/tmp/agentopia-marketplace-audit/` and may be removed by the OS.
The 390px mobile page had no horizontal overflow. This is not a full mobile
interaction or accessibility audit.

For each remaining client, use an isolated profile/configuration, record its
version and account eligibility, follow each advertised route exactly, complete
OAuth, discover the tool, call the owned demo endpoint, restart and call again.
Record cancellation/retry behavior too. An unavailable app/account is **blocked**,
not passed. A valid `null` response establishes tool execution but does not pass
the numeric demo-assessment check. Do not require exactly 83.8.

## MCPize platform fixes to request

This is prepared for review; no message or issue has been sent.

- Distinguish adapter authentication from required gateway OAuth throughout the
  free banner, manual notes and generated TypeScript/Python/cURL samples.
- Preserve a valid single-line TOML table header in the Codex renderer.
- Render Gemini HTTP configurations with `httpUrl`.
- Generate this server's tool name and a real demo endpoint, or clearly label
  code/terminal examples as templates requiring substitution.
- Investigate the anonymous API Docs loading skeleton and provide a useful
  loading failure or sign-in state.
- Clarify Zed's merge instructions for the already-wrapped `context_servers`
  object; verify current Cursor/Devin product names, paths and install schemes.
