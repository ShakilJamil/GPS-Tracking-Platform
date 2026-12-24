# syntax=docker/dockerfile:1
FROM node:22-alpine AS base
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared-types/package.json packages/shared-types/tsconfig.json ./packages/shared-types/
COPY packages/protocol-gt06n/package.json packages/protocol-gt06n/tsconfig.json ./packages/protocol-gt06n/
COPY packages/protocol-sim/package.json packages/protocol-sim/tsconfig.json ./packages/protocol-sim/
COPY apps/gateway/package.json apps/gateway/tsconfig.json ./apps/gateway/
COPY apps/ingest/package.json apps/ingest/tsconfig.json ./apps/ingest/
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/

RUN npm ci

COPY packages ./packages
COPY apps ./apps

RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=base /app/package.json /app/package-lock.json ./
COPY --from=base /app/node_modules ./node_modules
COPY --from=base /app/packages ./packages
COPY --from=base /app/apps ./apps
COPY infra/scripts ./infra/scripts

FROM runtime AS gateway
EXPOSE 5023 9101
CMD ["node", "apps/gateway/dist/index.js"]

FROM runtime AS ingest
CMD ["node", "apps/ingest/dist/index.js"]

FROM runtime AS api
EXPOSE 3000
CMD ["node", "apps/api/dist/index.js"]
