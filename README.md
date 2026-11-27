# Amazon India Seller Dashboard

Monorepo for the Amazon India seller dashboard (orders, shipping, fees, GST).

## Prerequisites

- **Node.js** >= 20 (LTS)
- **pnpm** >= 10
- **Docker** and **Docker Compose**

## Setup

1. Copy `.env.example` to `.env` and fill in your credentials (never commit `.env`):

   ```bash
   cp .env.example .env
   ```

2. Start PostgreSQL and Redis:

   ```bash
   docker compose up -d
   ```

   - PostgreSQL listens on `localhost:5433`
   - Redis listens on `localhost:6379`

3. Install dependencies:

   ```bash
   pnpm install
   ```

## Commands

- Run web (http://localhost:3001) and worker together:

  ```bash
  pnpm dev
  ```

- Build all packages:

  ```bash
  pnpm build
  ```

- Lint all packages:

  ```bash
  pnpm lint
  ```

- Typecheck all packages:

  ```bash
  pnpm typecheck
  ```

- Check / format code with Prettier:

  ```bash
  pnpm format:check
  pnpm format
  ```

- Stop PostgreSQL and Redis containers:

  ```bash
  docker compose down
  ```
