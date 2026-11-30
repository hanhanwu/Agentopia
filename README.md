# Agentopia
🚀 https://agentopia.hanhanwu.com/

## Features

### Trust Score for MCP Servers and Agents 💎

![Trust Score](demo/trust-score-v2.3.gif)

### Peek Behind the Scenes of AI Agents 🐙

![Agentopia game UI demo](demo/agentopia_v0_demo.gif)

### Portable Visualization 🍱

![Portable visualization](demo/portable_gif.gif)

### Agent Discovery

![Agentopia agent discovery demo](demo/agentopia.gif)

### A Better MCP Registry Workflow

![Agentopia MCP registry workflow](UI_elements_design/social_media/smooth_registry_workflow.svg)

### Historical Trust Scores

![Historical Trust Score](demo/trust_score_v1.gif)

## Command-line trust scores

The [CLI](packages/cli/README.md) uses the website's scoring backend and saves a PDF
with overall and dimension scores, Reasons and Improvement tips. It shows Static
first and automatically includes Static + Dynamic when evidence is available.
No Mochi chat session or API key is needed. From this repository:

```bash
npm install
npm run build:cli
node packages/cli/dist/agentopia.js {YOUR MCP SERVER'S ENDPOINT}
```
