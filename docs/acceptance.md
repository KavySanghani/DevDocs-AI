# Acceptance and verification

The matrix separates local integration evidence from live provider and release evidence. Browser and queue smoke checks used disposable PostgreSQL, real Redis/BullMQ, and deterministic mock AI providers. The release audit began with a read-only review of the cumulative implementation, followed by fixes and fresh regression runs.

| PRD | Requirement | Implementation and evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Sign in and access assigned organizations | Auth, JWT revocation and server membership checks. API auth/RBAC tests and Chrome workspace switching. | Pass locally |
| AC-02 | PDF, Markdown and TXT upload with status | Document route, parsers, durable jobs and status UI. Parser/API tests and Chrome ingestion through a real worker. | Pass locally |
| AC-03 | Avoid duplicate embedding work | Document version hashes, job deduplication and worker claims. Upload, version, and worker regression tests. | Pass locally |
| AC-04 | Vector and lexical retrieval | pgvector and GIN-backed search with current-version predicates. PostgreSQL integration tests, Chrome and benchmark. | Pass locally |
| AC-05 | Hybrid ranks with source metadata | RRF and stable lexical ties. Hybrid integration tests and Chrome. | Pass locally |
| AC-06 | Grounded citations resolve to sources | Chrome opened a live GitHub Chat citation and verified its file and pinned lines. Search and Chat now derive the link from the same authorized source response. | Pass with mock AI |
| AC-07 | Explicit insufficient-evidence behavior | Chat persists abstention and the UI shows it after refresh. Chat tests and Chrome. | Pass locally |
| AC-08 | Viewer mutation limits | Server role enforcement for uploads, versions and deletion. API and Chrome Viewer checks. | Pass locally |
| AC-09 | Cross-tenant isolation | Scoped queries and authorized parent lookups for search, chat, sources and jobs. Negative API tests and Chrome switching. | Pass locally |
| AC-10 | Bounded retries and visible failures | Durable job outbox, leases, heartbeats, fencing and status. Worker suite covers retries and exhaustion. Local smoke exercises real Redis. | Pass locally |
| AC-11 | Repeatable retrieval and latency metrics | Eight fixture documents, 44 questions, six configurations and reports. Metric tests and repeated offline ranks. | Pass locally |
| AC-12 | Passing CI and reproducible Docker deployment | The quality gate for `de62772` passed, including both application image builds. Local Compose and Nginx configuration checks passed. The Docker daemon timed out negotiating TLS for the Node base image. | CI passed, full Compose runtime pending |

## Additional PRD coverage

| Requirements | Evidence and limitations |
| --- | --- |
| FR-AUTH-01–04, FR-ORG-01–04 | bcrypt, bearer JWTs with expiration and revocation, tenant-scoped access and Admin/Member/Viewer roles. Membership administration is available through the API. |
| FR-DOC-01–06 | Upload validation, versions, re-index, status and authorized deletion. Explicit activation restores an earlier ready version. Deleted citations retain historical labels and excerpts. |
| FR-GH-01–05 | Live public GitHub imports verified commit pinning, durable jobs, file filtering, retrieval and line-range citations. The API and worker used real PostgreSQL and Redis/BullMQ with mock embeddings and generation. |
| FR-RET-01–07 | Configurable embeddings, cosine and lexical search, RRF, metadata filters, scores and provenance. Optional reranking remains outside the implemented feature set. |
| FR-CHAT-01–06 | Sessions, rewriting, bounded context, validated references and abstention. Tests cover failed generation, same-key replay and expired claims. Chrome dropped a successful response and recovered the committed turn. |
| FR-EVAL-01–05 | Caller-scoped ratings, persisted retrieval runs and context inclusion, versioned corpus, metric tests and durable experiment reports. Structural citation validity comes from the validator. Human faithfulness ratings and live provider quality remain separate work. |
| Observability | Request IDs, job correlation, measured stage timings, candidate counts, readiness and scoped analytics. Tests exercise readiness degradation and safe provider errors. |
| Delivery | Reproducible npm commands, sequenced migrations, container definitions, workflow and deployment instructions. No verified live URL. |

## Final quality gate

- The Search permalink correction passed 423 local tests, with one intentional live OpenAI skip and zero failures. Tests used only the verified disposable database.
- `npm run lint`, `npm run typecheck`, `npm run build`, a clean offline `npm ci` and build, `npm audit`, and `git diff --check` passed. The registry reported zero known vulnerabilities. Vite emitted dependency annotation warnings from Zod.
- `npm run eval -- --smoke` and `npm run eval` both succeeded with mock providers. The baseline vector/keyword/hybrid Recall@5 was 0.688/1.000/1.000 and MRR was 0.329/0.944/0.789. The full run covered 44 questions and six configurations.
- The Chrome document, knowledge, and analytics journeys passed. Real queue smoke and the Redis outage/recovery exercise also passed. [DevDocs quality gate for de62772](https://github.com/KavySanghani/DevDocs-AI/actions/runs/48662010776)

## Live GitHub verification

- `sindresorhus/escape-string-regexp` on `main` resolved to `a7f7dabaf336bda98d2166848af15d9168b10bcf`. The worker indexed 13 files and 15 chunks. Search retrieved `index.js` after restart, and the Chat citation matched the exact upstream excerpt. [Pinned source lines](https://github.com/sindresorhus/escape-string-regexp/blob/a7f7dabaf336bda98d2166848af15d9168b10bcf/index.js#L1-L12)
- `vercel/ms` on `main` resolved to `4ff48cec099f0514c3e9bbca18706c9c21122bfb`. The worker indexed 20 eligible files, and the source endpoint denied both excluded SVG assets.
- Search previously omitted **View on GitHub** because retrieval returned provenance in chunk metadata. The viewer now uses the authorized stored source for both entry points. A fresh live import and Chrome check confirmed that Search and Chat both open `index.js` with the same pinned lines. Regression coverage includes encoded paths, historical versions, unavailable sources, and tenant-scoped source access.

## External verification steps

1. From a machine that can reach a container registry, run the Compose profile on a disposable `devdocs_ai_test` stack. Check migrations, readiness, and Nginx on the loopback origin. Run `node scripts/smoke.mjs http://127.0.0.1:8080`.
2. After cost approval, configure OpenAI and Groq keys in the backend environment. Upload one short fixture, verify its finite 1,536-dimensional embeddings in PostgreSQL, and ask one grounded question in a fresh hybrid chat. Expect one embedding request for ingestion, one for retrieval, and one generation request before retries. Verify the retrieved fixture and citation. The optional adapter-only test uses one additional call with `RUN_LIVE_OPENAI_TEST=1 npm test -w @devdocs/api -- embeddings.test.ts`.
3. After an authorized push, inspect the Actions run for the exact SHA. After an authorized deployment, repeat the README walkthrough against the deployed frontend and API. [Deployment checklist](deployment.md)
