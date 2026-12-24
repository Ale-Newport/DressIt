# DressIt API / worker image. Build from the repository root:
#   docker build -f services/api/Dockerfile -t dressit-api .
FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY patches ./patches
COPY packages/shared/package.json packages/shared/
COPY packages/stylist-engine/package.json packages/stylist-engine/
COPY services/api/package.json services/api/
RUN pnpm install --frozen-lockfile --filter @dressit/api... --prod=false

FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
WORKDIR /app
ENV NODE_ENV=production
# Every node_modules folder of the install: with the hoisted linker the workspace links (@dressit/*) and
# packages whose version differs from the hoisted one (undici) live in services/api/node_modules and
# packages/*/node_modules, not in the root one.
COPY --from=deps /app ./
COPY packages ./packages
COPY services/api ./services/api
USER node
EXPOSE 3000
# Node ≥ 24 runs the TypeScript sources directly (type stripping): no build step.
CMD ["node", "services/api/src/server.ts"]
