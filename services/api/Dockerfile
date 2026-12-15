# DressIt API / worker image. Build from the repository root:
#   docker build -f services/api/Dockerfile -t dressit-api .
FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY packages/stylist-engine/package.json packages/stylist-engine/
COPY services/api/package.json services/api/
RUN pnpm install --frozen-lockfile --filter @dressit/api... --prod=false

FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818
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
