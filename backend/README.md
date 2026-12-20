# Chatty backend

NestJS API, Socket.IO streaming gateway, Prisma/MySQL persistence, Ollama integration, Qdrant-backed long-term memory retrieval (RAG), optional FCM, and scheduled evaluation for proactive AI messages.

Monorepo context: [`../README.md`](../README.md). REST and Socket.IO contracts: [`../documents/API_DOCUMENTATION.md`](../documents/API_DOCUMENTATION.md). Database model: [`../documents/SCHEMA.md`](../documents/SCHEMA.md).

## Tech stack

- [NestJS](https://nestjs.com/) 11, TypeScript
- [Prisma](https://www.prisma.io/) + MySQL 8
- [Qdrant](https://qdrant.tech/) vector store for long-term memory search
- [Jest](https://jestjs.io/) + Supertest (unit + e2e)
- Static uploads via `@nestjs/serve-static` and Multer (`@nestjs/platform-express`)
- [Socket.IO](https://socket.io/) (`@nestjs/platform-socket.io`)

## Git workflow

Shared branching, commits, and PR conventions: [`.cursor/skills/git/SKILL.md`](../.cursor/skills/git/SKILL.md).

## Prerequisites

- Node.js 18+ (repo targets current LTS-style versions)
- MySQL 8 (local install or Docker via `deploy/docker-compose.dev.yml` from the repo root)

## Getting started

1. **Install dependencies** (Prisma Client is generated on `postinstall`):

   ```bash
   npm install
   ```

2. **Environment** — create `backend/.env` (see variables below). Pull the local embedding model once:

   ```bash
   ollama pull all-minilm
   ```

   Memory indexing uses semantic chunking before embedding for older user messages. Existing vectors remain valid and are not automatically backfilled.

   Optional (push notifications; leave empty to disable FCM sends):

   ```env
   FIREBASE_SERVICE_ACCOUNT_JSON=
   GOOGLE_APPLICATION_CREDENTIALS=
   ```

   **Port:** `PORT` defaults to **8080** in `main.ts` if unset.

   Example baseline (adjust credentials and hosts):

   ```env
   DATABASE_URL="mysql://root:chatty_root@127.0.0.1:3306/chatty"
   JWT_SECRET="replace-with-a-strong-secret"
   JWT_EXPIRES_IN="7d"
   OLLAMA_HOST="http://127.0.0.1:11434"
   OLLAMA_CHAT_MODEL="qwen2.5:1.5b"
   OLLAMA_EVAL_MODEL="qwen2.5:1.5b"
   OLLAMA_EMBED_MODEL="all-minilm"
   QDRANT_URL="http://127.0.0.1:6333"
   QDRANT_COLLECTION="chat_memory"
   RAG_RECENT_WINDOW="8"
   # Optional: enables AI tool connectors that need an API key (min 16 chars)
   CONNECTOR_SECRET_KEY="replace-with-another-strong-secret"
   # Optional: "Connect" sign-in per service. Register an OAuth app with the
   # redirect URL ${PUBLIC_ORIGIN}/api/connectors/oauth/callback
   # (Trello: /api/connectors/oauth/fragment), then set e.g.
   # GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET. Full list: deploy/.env.docker.example
   # Optional: shared keys for public-data connectors, e.g. BRAVE_SEARCH_API_KEY
   RAG_TOP_K="5"
   RAG_MIN_SCORE="0.4"
   RAG_SNIPPET_CHARS="200"
   RAG_CHUNK_MIN_CHARS="200"
   RAG_CHUNK_MIN_SENTENCES="3"
   RAG_CHUNK_BUFFER_SIZE="1"
   RAG_CHUNK_BREAKPOINT_PERCENTILE="95"
   RAG_CHUNK_MAX_CHARS="1200"
   RAG_CHUNK_OVERLAP_CHARS="200"
   ```

3. **Database**

   ```bash
   npm run prisma:migrate:dev
   ```

   `npx prisma generate` is not usually needed after `npm install`, but you can run it after schema changes if the client is stale.

4. **Run**

   ```bash
   npm run dev          # watch mode (typical local dev)
   npm run start        # single run
   npm run start:prod   # production (compiled dist)
   ```

## Paid chat models

Buddies run on the free Ollama model by default. Signed-in users can also pick paid models from OpenAI, Anthropic and Google; the operator pays per token.

1. Get a pay-as-you-go key, either one OpenRouter key (covers all three companies) or each company's own key:
   - OpenRouter: https://openrouter.ai/settings/keys (add credits, set a monthly limit on the key)
   - OpenAI: https://platform.openai.com/api-keys
   - Anthropic: https://console.anthropic.com/settings/keys
   - Google: https://aistudio.google.com/apikey (Gemini API key on a billed project)
2. Put it in `deploy/.env` as `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` or `GEMINI_API_KEY`, then redeploy. Only companies with a key show up in the model list.
3. Limit the cost. Sign-in needs only a username, so anyone can make accounts:
   - `PAID_MODEL_USERS`: comma-separated usernames allowed to use paid models (empty = every signed-in user).
   - `PAID_MODEL_DAILY_LIMIT` (default 100): paid replies per user per UTC day.
   - `PAID_MODEL_GLOBAL_DAILY_LIMIT` (default 1000): paid replies for everyone together per UTC day. Either limit at 0 turns paid models off.
   - `PAID_MAX_OUTPUT_TOKENS` (default 2048): output cap per request.
   - Also set a spending limit on the key itself at the provider.
   Past a limit, for guests, or when the provider fails before answering (no credit, rate limit), the buddy answers with the free model.
4. Credits. Users prepay credit on the Credits page (header → balance). Each paid request is metered: the provider's reported cost (OpenRouter) or tokens × the model's catalog price, times `CREDIT_KRW_PER_USD` (default 1450), is taken from the owner's balance and listed in their history. With no credit left, the buddy answers with the free model.
5. Payments: sign up at https://developers.tosspayments.com, copy the **API 개별 연동 키** pair (client `test_ck_…`, secret `test_sk_…`) to `TOSS_CLIENT_KEY` / `TOSS_SECRET_KEY`. Test keys show a test banner and move no money; live keys need Toss's merchant review. Pay as you go at the token price: no markup (`CREDIT_MARKUP`, default 1) and no bonus; a top-up of ₩5,000, ₩10,000 or ₩30,000 adds exactly that much credit. The server approves each payment once (order id as the idempotency key), so a refresh or retry never adds credit twice.
6. Optional: `PAID_CHAT_MODELS` (comma-separated OpenRouter ids, no `:variant` suffix) changes which models are offered.

Model names, prices and tool support come from OpenRouter's public model list. A company's own key is used before OpenRouter; Anthropic and Google are called through their OpenAI-compatible endpoints.

## WebSocket streaming

Implementation: `src/messages/gateways/messages.gateway.ts`. Event names and payload shapes (including cumulative `ai_message_chunk` semantics and JWT behavior at the gateway) are documented in [`../documents/API_DOCUMENTATION.md`](../documents/API_DOCUMENTATION.md).

## Features (high level)

- **Auth** — `POST /api/auth/login` creates or loads a user and returns a JWT for Bearer-protected routes.
- **Chatrooms** — CRUD, optional profile image upload, clone/branch flows.
- **Messages** — history, user sends, streamed AI replies, background proactive sends coordinated with tasks/cron.
- **Notifications** — device registration and FCM when credentials are configured.

## Scripts

```bash
npm run lint                 # ESLint
npm run test                 # Unit tests (*.spec.ts under src/)
npm run test:e2e             # E2E (test/*.e2e-spec.ts)
npm run test:cov             # Coverage
npm run prisma:migrate:dev   # Dev migrations
npm run prisma:migrate:deploy # Deploy migrations (CI/prod)
```

## Project structure

```text
backend/
├── prisma/                 # schema, migrations (source of truth for DDL)
├── src/
│   ├── main.ts             # bootstrap (CORS, pipes, filters, listen)
│   ├── app.module.ts       # root module: imports feature modules + global guard
│   ├── health-check/       # root GET / health / hello
│   ├── auth/
│   ├── chatrooms/
│   ├── messages/           # REST + MessagesGateway (Socket.IO)
│   ├── notifications/
│   ├── tasks/              # scheduled evaluation / proactive AI
│   ├── inference/
│   ├── infrastructure/
│   ├── common/
│   └── ...
└── test/                   # e2e specs (e.g. app, chatrooms, messages)
```

Scheduling constants for proactive AI (initial delay, cron cadence, streak cap) live in `src/tasks/constants/scheduling.constants.ts` and are summarized in [`../documents/PROJECT_PROPOSAL.md`](../documents/PROJECT_PROPOSAL.md).
