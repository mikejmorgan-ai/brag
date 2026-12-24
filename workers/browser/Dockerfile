# Build from the repository root: docker build -f workers/browser/Dockerfile -t brag-browser .
# The image tag must match the playwright version in package.json.
FROM mcr.microsoft.com/playwright:v1.63.0-noble
ENV NODE_ENV=production
WORKDIR /app
RUN npm install -g pnpm@10.28.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY packages/security packages/security
COPY packages/jobs packages/jobs
COPY packages/browser packages/browser
COPY workers/browser workers/browser
RUN pnpm install --frozen-lockfile --prod --filter "@brag/worker-browser..."
# Runs as a normal user with Chromium's own sandbox on. The host must allow user namespaces.
USER pwuser
WORKDIR /app/workers/browser
CMD ["node", "--import", "tsx", "src/main.ts"]
