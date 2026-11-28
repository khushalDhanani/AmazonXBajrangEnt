FROM node:26.13.1-slim AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN npm install -g pnpm@12.23.0

WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/spapi/package.json packages/spapi/package.json
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY tsconfig.base.json ./
COPY apps apps
COPY packages packages
RUN pnpm build

FROM build AS migrate
CMD ["sh", "-c", "pnpm db:migrate && pnpm db:seed"]

FROM build AS web
WORKDIR /app/apps/web
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3001
EXPOSE 3001
CMD ["./node_modules/.bin/next", "start", "--port", "3001"]

FROM build AS worker
WORKDIR /app/apps/worker
ENV NODE_ENV=production
CMD ["./node_modules/.bin/tsx", "src/index.ts"]
