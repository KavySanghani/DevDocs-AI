# Deployment and operations

## Local container stack

The root Compose file starts PostgreSQL 17 with pgvector and Redis. The `app` profile adds a one-shot migration service, the API, the worker, and Nginx serving the Vite build. Nginx sends `/api/` to the API on the container network. It replaces forwarded client IPs with the connecting address, and Compose enables one trusted proxy hop so clients have separate rate-limit buckets. Direct API listeners keep `TRUST_PROXY_HOPS=0`. PostgreSQL, Redis, and Nginx publish loopback ports by default. The API and worker run as the Node user. Nginx listens on port 8080 as its unprivileged user.

Create an ignored environment file for a fresh stack. Use distinct Compose project names and host ports when developing alongside another instance. For verification, use a fresh project with `POSTGRES_DB=devdocs_ai_test` and check the database before starting the migration service.

```sh
cp .env.example .env.compose
# Set JWT_SECRET to a freshly generated value from openssl rand -hex 32.
# For a new stack, set POSTGRES_PASSWORD to a generated hex password.
docker compose --env-file .env.compose --profile app config --quiet
docker compose --env-file .env.compose --profile app build
docker compose --env-file .env.compose --profile app up -d
docker compose --env-file .env.compose --profile app ps --all
curl -fsS http://127.0.0.1:8080/api/health/ready
```

Open http://127.0.0.1:8080. If `WEB_PORT` changes, set `COMPOSE_WEB_ORIGIN` to the exact browser origin. Compose defaults to mock AI providers. To enable live providers, set the provider selectors and their corresponding backend secrets before starting. The reverse proxy has a body-size limit slightly above the default API file limit to allow multipart overhead. Adjust both settings together when changing the upload ceiling.

On a disposable stack, `node scripts/smoke.mjs http://127.0.0.1:8080` exercises real queue ingestion, chat replay, citation resolution, feedback, and analytics. It creates disposable records. Stop the current stack with `docker compose --env-file .env.compose --profile app down`. The local PostgreSQL and Redis volumes persist across ordinary shutdown.

## Managed deployment

1. Create a dedicated PostgreSQL database and confirm that the migration role can enable `vector` and `uuid-ossp`. Use a TLS database URL and keep the migration connection direct when a service offers both pooled and direct connections. Run the migration command against the intended environment before starting API and worker revisions. [Neon pgvector documentation](https://neon.com/docs/extensions/pgvector)
2. Provision a dedicated Redis instance with no eviction for BullMQ. Configure its TCP/TLS URL as `REDIS_URL`, using the native Redis protocol. Keep the API and worker on the same queue database and separate development from production. Test delivery, retries, and redelivery against the selected service plan. [Upstash BullMQ integration](https://upstash.com/docs/redis/integrations/bullmq)
3. Build the Dockerfile `backend` target or use a root-level Node build. For a Render web service use `npm ci && npm run build` and start `node apps/api/dist/index.js`. Set `HOST=0.0.0.0` and use the platform port. Point its health check at `/health/ready`. Run `node packages/db/dist/cli.js migrate` once as an explicit release step. Render pre-deploy commands are available for supported paid service types. [Render web services](https://render.com/docs/web-services) · [Render deploy controls](https://render.com/docs/deploys)
4. Deploy the same backend revision as a Render background worker using `node apps/api/dist/worker.js`. It takes no inbound traffic. Both processes need database and Redis configuration. The worker uses the embedding provider. The API uses embeddings and generation. Keep `JWT_SECRET`, provider keys, and connection URLs in backend environment settings. [Render background workers](https://render.com/docs/background-workers)
5. Deploy from the repository root to Vercel with `npm ci`, build command `npm run build -w @devdocs/shared && npm run build -w @devdocs/web`, and output directory `apps/web/dist`. Set the public `VITE_API_BASE_URL` at build time and configure the API's `CORS_ORIGIN` to match the frontend origin. Use separate API settings for preview environments. [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite)

Use separate secrets and databases for each environment. In production, set a strong `JWT_SECRET`, an exact HTTP(S) `CORS_ORIGIN`, and `DATABASE_URL`. Set `EMBEDDING_PROVIDER=openai` with `OPENAI_API_KEY` and `LLM_PROVIDER=groq` with `GROQ_API_KEY` for live AI. Public GitHub import uses HTTPS and enforces public visibility even when an optional authentication token is configured server-side for API rate limits.

## Release and recovery

- Apply migrations once per release before enabling the app revision. The migration runner holds a PostgreSQL advisory lock across its sequence. Test and back up the target first. Rolling back the application revision may require schema compatibility checks, especially after migration 008.
- PostgreSQL stores source text, embeddings, document versions, chats, and durable job state. Back it up with encrypted provider backups or `pg_dump`, then exercise restoration to a separate database with required extensions. Redis stores queue delivery state. The recovery scanner re-enqueues eligible durable job rows after an outage. Avoid Redis eviction and monitor backlog and failed jobs.
- Keep API and worker logs behind access controls. Use bounded retention and filter by request ID or job ID. Health probes avoid paid provider traffic. Validate provider access with a small authorized upload and a grounded query.
- After an authorized push, open the **DevDocs quality gate** run for the exact SHA. Inspect dependency installation, tests, benchmark, real queue smoke, Compose validation, and both image builds. After deploying, check API readiness, then run the walkthrough in the README with an isolated workspace. Verify a live GitHub import and a pinned code citation before claiming external coverage.

The remote quality gate for `de62772` passed, including the backend and web image builds. The full disposable Compose smoke remains pending because the local Docker daemon timed out negotiating TLS while retrieving the Node base image. Managed deployment and live OpenAI and Groq verification remain pending. [Release CI](https://github.com/KavySanghani/DevDocs-AI/actions/runs/48662010776) · [Acceptance evidence and provider verification](acceptance.md)
