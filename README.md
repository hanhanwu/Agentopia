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

## Run Local Studio

Requires Node.js 20.19+ or 22.12+. Clone Agentopia and Agentopia_Lab into
sibling directories. Set up the private service using its
[setup guide](../Agentopia_Lab/Trust_Service/README.md#setup), then start it
in a separate terminal:

```bash
cd ../Agentopia_Lab/Trust_Service
npm start
```

From the Agentopia root, install dependencies and start Studio:

```bash
npm install
npm run dev
```

Use [.env.example](.env.example) for Studio's server-side service URL and token
in the ignored `.env.local`; the token must match the private service.
Open [localhost:8678](http://127.0.0.1:8678). Stop each server with `Ctrl+C`.

## Development checks

```bash
npm test
npm run build
npm run test:layout -- 1280x720
```

The layout check uses synthetic API responses and a local Chrome/Playwright
browser. The build includes the public/private boundary check.

## Documentation

- [Scenario and implementation map](CONTEXT/game_scenarios.md)
- [Visual design rules](UI_elements_design/visual_design_principles.md)
- [Architecture research and inspirations](CONTEXT/inspirations.md)
- [Private scoring and service guides](../Agentopia_Lab/README.md#documentation-map)
