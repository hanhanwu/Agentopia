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

* [Follow the guidance >>](packages/python/examples/trust_scores.ipynb)


## One Command Line to Download PDF Report
Change `YOUR MCP SERVER'S ENDPOINT` to your MCP endpoint:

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

👉 [Enter the exhibition >>](demo/exhibition.md)