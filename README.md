# Agentopia
🚀 https://agentopia.hanhanwu.com/

## Features

### Trust Score for MCP Servers and Agents 💎

![Trust Score](demo/trust-score-v2.3.gif)

### Peek Behind the Scenes of AI Agents 🐙

![Agentopia game UI demo](demo/agentopia_v0_demo.gif)

### Portable Visualization 🍱

![Portable visualization](demo/portable_gif.gif)


## Python SDK Guidance

Get one trust score (Static + Dynamic when available, otherwise Static) with Python 3.10 or later. No LLM credentials are required:

```bash
python -m pip install agentopia-trust-sdk
```

* [SDK installation and usage](packages/python/README.md)
* [Follow the guidance >>](packages/python/examples/trust_scores.ipynb)


## TypeScript SDK

Get one trust score (Static + Dynamic when available, otherwise Static) with TypeScript or JavaScript on Node.js
22.12 or later. The SDK uses ESM imports. No LLM credentials are required:

```bash
npm install agentopia-trust-sdk
```

* [Follow the guidance >>](https://www.npmjs.com/package/agentopia-trust-sdk)


## One Command Line to Download PDF Report
* **No need to install anything, just run one command anywhere in your terminal.**
* Change `YOUR MCP SERVER'S ENDPOINT` to your MCP endpoint:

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
