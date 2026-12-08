# Agentopia
🚀 https://agentopia.hanhanwu.com/

## Features

### Trust Score for MCP Servers and Agents 💎

![Trust Score](demo/trust-score-v2.3.1.gif)

### Peek Behind the Scenes of AI Agents 🐙

![Agentopia game UI demo](demo/agentopia_v0_demo.gif)

### Portable Visualization 🍱

![Portable visualization](demo/portable_gif.gif)


## MCP Server

Use Agentopia as an MCP Server [Agentopia Trust Score on MCPize](https://mcpize.com/mcp/agentopia-trust-score).


## Python SDK Guidance

Get the trust score with Python 3.10 or later. No LLM credentials are required:

```bash
python -m pip install agentopia-trust-sdk
```

* [Follow the guidance >>](https://pypi.org/project/agentopia-trust-sdk/)


## TypeScript SDK

Get the trust score with TypeScript or JavaScript on Node.js
22.12 or later. The SDK uses ESM imports. No LLM credentials are required:

```bash
npm install agentopia-trust-sdk
```

* [Follow the guidance >>](https://www.npmjs.com/package/agentopia-trust-sdk)


## One Command Line to Download PDF Report

Requires `curl` 7.82 or later and `jq`. If needed, install them for your system:

**macOS (with [Homebrew](https://brew.sh/)):**

```bash
brew install curl jq
export PATH="$(brew --prefix curl)/bin:$PATH"
```

**Ubuntu 24.04+ / Debian 12+ (including WSL):**

```bash
sudo apt-get update
sudo apt-get install curl jq
```

Then run the following in Bash or Zsh, replacing `YOUR MCP SERVER'S ENDPOINT`
with your MCP endpoint:

```bash
export_id=$(curl --fail-with-body --silent --show-error \
  'https://agentopia.hanhanwu.com/api/trust-score/v1' \
  --json '{"type":"mcp","identifier":"YOUR MCP SERVER'S ENDPOINT"}' \
  | jq -er '.report.export_id') && \
curl --fail --show-error \
  'https://agentopia.hanhanwu.com/api/trust-score/v1/pdf' \
  --json "{\"export_id\":\"$export_id\"}" \
  --output agentopia-report.pdf
```


## Exhibition

* [Enter the exhibition >>](demo/exhibition.md)
