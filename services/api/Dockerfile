# DressIt API / worker image. Build from the repository root:
#   docker build -f services/api/Dockerfile -t dressit-api .
FROM node:25-slim@sha256:81db02c4b671288a03915da9534dbd54f96d0e7c24d80ccc54f5b36b2e684370 AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY packages/stylist-engine/package.json packages/stylist-engine/
COPY services/api/package.json services/api/
RUN pnpm install --frozen-lockfile --filter @dressit/api... --prod=false

FROM node:25-slim@sha256:81db02c4b671288a03915da9534dbd54f96d0e7c24d80ccc54f5b36b2e684370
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
