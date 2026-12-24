# DressIt API / worker image. Build from the repository root:
#   docker build -f services/api/Dockerfile -t dressit-api .
FROM node:24-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY patches ./patches
COPY packages/shared/package.json packages/shared/
COPY packages/stylist-engine/package.json packages/stylist-engine/
COPY services/api/package.json services/api/
RUN pnpm install --frozen-lockfile --filter @dressit/api... --prod=false

FROM node:24-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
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
