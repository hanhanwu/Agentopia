FROM node:22-bookworm-slim

ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright
WORKDIR /app
COPY package*.json ./
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tini \
    && npm ci --no-audit --no-fund \
    && ./node_modules/.bin/playwright install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/*
COPY index.html tsconfig.json vite.config.ts ./
COPY apps/ ./apps/
COPY scripts/check-public-boundary.mjs ./scripts/
COPY UI_elements_design/ ./UI_elements_design/
RUN npm run build

USER node
ENTRYPOINT ["/usr/bin/tini", "-s", "--"]
CMD ["node", "--experimental-transform-types", "apps/studio/server/production.ts"]
