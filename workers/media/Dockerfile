# Media worker: checks recordings, generates narration and renders videos. Build from the repository root:
#   docker build -f workers/media/Dockerfile -t brag-media .
FROM node:22-bookworm-slim
# Debian's FFmpeg is a GPL build (it includes x264). It runs as a separate program and is never linked to Brag's code.
# Noto covers scripts that the bundled video font doesn't.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-noto-core ca-certificates tini && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@10.28.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY packages/jobs packages/jobs
COPY workers/media workers/media
RUN pnpm install --frozen-lockfile --prod --filter "@brag/worker-media..."
ENV NODE_ENV=production
USER node
WORKDIR /app/workers/media
# No port is exposed: the worker only polls outward.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--import", "tsx", "src/main.ts"]
