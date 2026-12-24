# The three Brag workers in one image. The Playwright tag must match the playwright version in packages/browser.
FROM mcr.microsoft.com/playwright:v1.63.0-noble
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages packages
COPY workers workers
COPY deploy/workers.mjs deploy/workers.mjs
RUN corepack enable && pnpm install --frozen-lockfile --prod --filter "@brag/worker-*..."
ENV NODE_ENV=production
# Never root: Chromium keeps its sandbox.
USER pwuser
CMD ["node", "deploy/workers.mjs"]
