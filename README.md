# DevDocs AI

DevDocs AI gives engineering teams a searchable workspace for technical documentation and public GitHub repositories. Ask a question about an indexed source, inspect the evidence used in the answer, and track how documents change across versions.

## What you can do

- Create a workspace, sign in as an Admin, Member or Viewer, and browse source documents and their versions.
- Upload PDF, Markdown or TXT files, or import a public GitHub repository and follow its background job.
- Search with keyword, vector or hybrid ranking. Ask grounded follow-up questions and open document excerpts or commit-pinned code citations.
- Retry an interrupted chat response without creating a duplicate turn. Rate answers and inspect server-scoped Admin analytics.
- Reproduce a retrieval benchmark with a versioned corpus and measured results.

## Architecture

```mermaid
flowchart LR
    UI["React + Vite"] --> API["Fastify API"]
    API --> DB["PostgreSQL + pgvector"]
    API --> Q["Redis + BullMQ"]
    Q --> W["Ingestion worker"]
    W --> DB
    W --> GH["GitHub public HTTPS API"]
    W --> E["OpenAI embeddings"]
    API --> E
    API --> G["Groq generation"]
```

Uploads create document versions and durable jobs in PostgreSQL. Redis delivers work to the worker, which extracts, chunks, embeds, and indexes sources. A recovering worker claims jobs using leases and fencing tokens, and current-version activation stays monotonic unless an authorized user explicitly selects an older ready version.

Chat retrieves from the selected organization, ranks chunks with PostgreSQL text search and pgvector, and fuses ranks using Reciprocal Rank Fusion. It places only bounded source excerpts in the prompt. It validates citation references against that context and commits each successful turn, retrieval run and citations together. A retry returns the committed turn for the same request key.

## Local setup

Use Node **22.19.0** for parity with CI and Docker. Install the locked dependencies, copy the environment template, and set a generated JWT secret.

```sh
npm ci
npm run build
cp .env.example .env
openssl rand -hex 32
docker compose up -d postgres redis
```

Paste the generated secret into `JWT_SECRET`. Check that `DATABASE_URL` identifies your intended local database before running `npm run db:migrate`. Use a new database for a clean demo. See the setup guide for PostgreSQL on macOS and test database isolation. [Setup guide](docs/setup.md)

Start these commands in separate terminals:

```sh
npm run dev:api
npm run dev:worker
npm run dev:web
```

Open http://localhost:5173. The template selects mock embeddings and generation for a credential-free smoke run. To use live AI, configure the backend keys and provider selections. The full Docker profile, managed hosting configuration and release procedure are documented separately. [Deployment and operations](docs/deployment.md)

## Demo walkthrough

1. Register and create a workspace. Upload a short runbook containing a distinctive term.
2. Watch the background job until the document is ready. Search the term in keyword, vector and hybrid modes.
3. Ask a question answerable by the runbook, open the cited chunk, and ask a follow-up. Try an unrelated question to see the insufficient-evidence state.
4. Add a new document version, compare versions, then activate an older ready version. Rate an answer and open Admin analytics. A Viewer can read sources and chat but cannot perform document mutations.
5. Where GitHub is reachable, import a small public repository and open a citation pinned to a commit and line range.

## Verification and benchmark

Run the test gate against a separate PostgreSQL database named `devdocs_ai_test`. Keep the application connection distinct.

```sh
npm test
npm run typecheck
npm run lint
npm run build
npm audit
```

The offline evaluation covers 44 questions across eight fixture documents and six configurations. It records Recall@K, Precision@K, MRR, structural citation validity and latency with sample counts. Use `npm run eval -- --smoke` for the short run and `npm run eval` for the full comparison. [Evaluation methodology](docs/evaluation.md)

Local verification covers real PostgreSQL and Redis/BullMQ with mock AI providers. The [acceptance matrix](docs/acceptance.md) records external checks still pending for live GitHub, AI providers, application images and CI. For more detail, see the [API and data model](docs/architecture/system.md), [project status](docs/project-status.md), and [interview guide](docs/interview-guide.md).
