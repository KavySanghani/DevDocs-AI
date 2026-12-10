# DevDocs AI — Project Status

Last updated after final local acceptance of Phases 16–19

---

## 1. Phase Tracker

| Phase | Description | Status | Evidence / Notes |
| :--- | :--- | :--- | :--- |
| **01** | **Architecture and Bootstrap** | **COMPLETED** | Monorepo, Fastify 5 API, React 18 UI, Zod validation, Pino logging, tests passing |
| **02** | **Database Schema & Migrations** | **COMPLETED** | PostgreSQL + pgvector 0.8+, 12 domain tables, sequential migrations, 15 integration tests |
| **03** | **Auth, Organizations & RBAC** | **COMPLETED** | Bcrypt hashing, JWT + jti denylist revocation, multi-tenant RBAC (Admin/Member/Viewer), 100 monorepo tests passing |
| **04** | **Document Upload & Parsing** | **COMPLETED** | Multipart upload, PDF/Markdown/TXT parsers, magic bytes, path traversal sanitization, SHA-256 deduplication, 135 monorepo tests passing |
| **05** | **Chunking, Embeddings & Ingestion** | **COMPLETED** | Structure-aware normalizer & chunker, native fetch OpenAI embeddings (1536d), pgvector transactional storage, 155 monorepo tests passing |
| **06** | **Vector Search & Base RAG** | **COMPLETED** | pgvector cosine similarity retrieval, HNSW indexing, bounded context Groq LLM RAG, 186 monorepo tests passing |
| **07** | **Hybrid Retrieval & Rank Fusion** | **COMPLETED** | PostgreSQL tsvector FTS + RRF rank fusion, hybrid search, 226 tests passing |
| **08** | **Grounded Chat & Citations** | **COMPLETED** | Grounded chat sessions, bounded multi-turn history, citation validation, chunk source viewer, 262 tests passing |
| **09** | **Document Versions & Reindex** | **COMPLETED** | Immutable versions, deduplication policy, atomic reindex, LCS diff engine, row-lock concurrency & monotonic activation safety, 297 tests passing |
| **10** | **Async Worker & Retries** | **COMPLETED** | BullMQ + Redis queue, HTTP 202 Accepted, GET /api/jobs/:id, bounded exponential retries, outbox recovery, 314 tests passing |
| 11 | GitHub Codebase Ingestion | IMPLEMENTED | API and worker in commit 8b4ce20. Live GitHub connectivity pending. |
| 12 | Frontend Workspace & Documents | IMPLEMENTED | Chrome verified the document workflow with real PostgreSQL and Redis. Live GitHub connectivity pending. |
| 13 | Frontend Search, Chat & Citations | VERIFIED LOCALLY | Search, chat and citation flows verified in Chrome with mock AI providers. |
| 14 | Feedback & Admin Analytics | VERIFIED LOCALLY | Persisted ratings, bounded aggregates and Admin authorization verified. |
| 15 | Retrieval Evaluation Benchmark | VERIFIED LOCALLY | Two offline runs produced identical ranked source lists across six configurations. |
| 16 | Observability & Diagnostics | VERIFIED LOCALLY | Bounded readiness, safe structured logging, tracing and stage timings. |
| 17 | Testing & Security Hardening | VERIFIED LOCALLY | Durable chat retries, worker payload binding, and real interruption tests. |
| 18 | Docker & CI/CD Deployment | IMPLEMENTED | Compose and Nginx config validated. Application image builds, remote CI and deployment pending environment verification. |
| 19 | Acceptance & Interview Readiness | AUDIT COMPLETE | 416 tests passed, one skipped. Acceptance matrix records the external release and provider gaps. |

---

## 2. Phase 02 Verification & Evidence

### Criteria Verified
- [x] Sequential SQL migrations: `001_enable_pgvector.sql` and `002_create_initial_schema.sql`.
- [x] Version tracking via `schema_migrations` table with transactional execution and rollback safety.
- [x] pgvector extension enabled (`vector(1536)` for OpenAI `text-embedding-3-small`).
- [x] HNSW cosine vector index on `chunks.embedding` (`USING hnsw (embedding vector_cosine_ops)`).
- [x] Stored generated column for full-text search (`search_vector tsvector`) with GIN indexing.
- [x] All 12 core tables created with UUID primary keys and timestamps:
  - `users`, `organizations`, `organization_members`
  - `documents`, `document_versions`, `chunks`
  - `chat_sessions`, `messages`, `retrieval_runs`, `retrieval_results`
  - `feedback`, `jobs`
- [x] Multi-tenancy integrity constraints:
  - Unique membership per `(organization_id, user_id)`
  - Unique version numbering per `(document_id, version_number)`
  - Unique job idempotency per `(organization_id, idempotency_key)`
- [x] Role check constraints: `admin`, `member`, `viewer`.
- [x] Automated CLI commands: `npm run db:status`, `npm run db:migrate`, and guarded `ALLOW_DB_RESET=true npm run db:reset`.
- [x] Hardened reset safeguards and test isolation (`packages/db/src/safety.ts`):
  - `db:reset` rejects execution if `NODE_ENV` is unset or not `'development'`, or if `ALLOW_DB_RESET !== 'true'`.
  - Production, staging, and remote database targets rejected even if forced.
  - Dedicated test database isolation requires `_test` suffix and strictly refuses to run against application `DATABASE_URL`.
  - Module-based resolution reliably loads root `.env` without requiring shell exports.
- [x] 41 database tests (26 safety/guard tests + 15 schema/pgvector integration tests) in `@devdocs/db` passing cleanly.
- [x] 58 total monorepo tests passing with zero failures.
- [x] Zero regressions in existing Phase 1 checks: typecheck, lint, build, and tests passing across all packages.

---

## 3. Phase 03 Verification & Evidence

### Criteria Verified
- [x] User Registration & Login:
  - Password hashing via bcrypt (`bcryptjs`) with 10 salt rounds. Plaintext passwords are never stored.
  - Plaintext passwords and `password_hash` are never returned in API responses or leaked in logs.
  - Case-insensitive email normalization and validation via Zod schemas.
  - Generic 401 `INVALID_CREDENTIALS` error prevents account existence enumeration.
- [x] Token Lifecycle & Revocation:
  - Expiring JWT access tokens with cryptographically random `jti` (UUID) claims and configurable lifetime.
  - Strict secret validation (`JWT_SECRET` minimum 32 characters in production; non-default values enforced).
  - Explicit logout token revocation via PostgreSQL `revoked_tokens` denylist table (`003_create_revoked_tokens.sql`).
  - Cascading deletion (`ON DELETE CASCADE`) ensures cleanup when user accounts are removed.
  - Immediate rejection (`401 TOKEN_REVOKED`) of logged-out tokens on subsequent requests.
- [x] Organization Workspace & Membership:
  - Atomic organization creation within transaction; creator automatically assigned `Admin` role.
  - URL-safe slug generation with collision resistance.
  - Listing user organizations via `GET /api/organizations` and `GET /api/auth/me`.
  - Member management (`addOrganizationMember`, `updateMemberRole`, `removeOrganizationMember`).
  - Sole administrator protection: demoting or removing the last admin in an organization is strictly blocked (`CANNOT_DEMOTE_LAST_ADMIN`, `CANNOT_REMOVE_LAST_ADMIN`).
- [x] Server-Side RBAC Enforcement:
  - Role hierarchy: `Admin` > `Member` > `Viewer`.
  - PreHandler hook `requireOrgRole(role)` enforces minimum role on every protected route.
  - Verified across real resource operations:
    - `Admin`: Can create/upload documents, read documents, delete documents, and manage members.
    - `Member`: Can create/upload documents and read documents; rejected from deleting documents (403 `FORBIDDEN`) and managing members (403 `FORBIDDEN`).
    - `Viewer`: Can read documents and view member list; rejected from uploading documents (403 `FORBIDDEN`), deleting documents (403 `FORBIDDEN`), and managing members (403 `FORBIDDEN`).
- [x] Multi-Tenant Isolation & Non-Disclosure:
  - Database membership verified on all organization routes; client-supplied `organization_id` header or body parameters cannot bypass authorization.
  - Foreign organization access attempts return 404 `ORGANIZATION_NOT_FOUND` / `DOCUMENT_NOT_FOUND` to prevent attackers from discovering whether external tenants or resources exist.

---

## 4. Phase 04 Verification & Evidence

### Criteria Verified
- [x] Multi-format File Upload & Validation (`POST /api/documents` and `POST /api/organizations/:orgId/documents`):
  - Streaming multipart/form-data ingestion via `@fastify/multipart` bounded by `MAX_FILE_SIZE_BYTES` (10MB default).
  - Strict file extension and MIME type allowlist (`.pdf` -> `application/pdf`, `.md`/`.markdown` -> `text/markdown`, `.txt` -> `text/plain`).
  - Filename sanitization protecting against directory traversal (`../`, `..\`, leading `/`, null bytes) across POSIX and Windows platforms.
  - Deep content verification: PDF `%PDF-` magic byte inspection and null-byte binary probing for text/markdown formats.
  - Empty files (`0` bytes) and oversized payloads (> 10MB) rejected with HTTP 400.
- [x] Content Hash Deduplication:
  - Deterministic SHA-256 hash calculated over raw file bytes.
  - Duplicate file uploads within the same tenant rejected with HTTP 409 `DUPLICATE_DOCUMENT` containing the existing document ID and status, preventing redundant ingestion and embedding overhead.
  - Cross-tenant identical files allowed and isolated per organization workspace.
- [x] Domain-Specific Parsers:
  - **PDF Parser**: Page-by-page extraction via `unpdf` with page counts and character counts. Scanned / image-only PDFs with zero extractable text are safely marked `failed` with an actionable `PROCESSING_ERROR` requiring OCR.
  - **Markdown Parser**: Hierarchical AST extraction preserving heading levels (`h1`-`h6`), start/end line numbers, and literal fenced code blocks (` ``` `).
  - **Plain Text Parser**: Preserves formatting, line counts, character counts, and word counts.
- [x] Document Lifecycle & Metadata Persistence:
  - Document status transitions: `queued` -> `processing` -> `ready` (or `failed` upon unextractable content), matching database CHECK constraints.
  - Extracted raw text, page structures, hierarchical sections, and metrics persisted to PostgreSQL `document_versions.source_details` JSONB.
  - Clean in-memory garbage collection; zero orphaned temporary files on disk.
- [x] Tenant-Scoped Document Retrieval & Operations:
  - `GET /api/documents`: Paginated, sorted list of documents for authorized members, filtered by tenant `organizationId`.
  - `GET /api/documents/:id`: Full document details and latest version summary. Cross-tenant lookups return HTTP 404.
  - `DELETE /api/documents/:id`: Admin-only deletion. Cascades through `document_versions` and associated records.
- [x] Server-Side RBAC:
  - `Admin`: Can upload, list, view, and delete documents.
  - `Member`: Can upload, list, and view documents; rejected from deletion (403 `FORBIDDEN`).
  - `Viewer`: Can list and view documents; rejected from upload and deletion (403 `FORBIDDEN`).
- [x] Comprehensive Automated Tests:
  - 15 parser and validation unit tests (`apps/api/tests/parsers.test.ts`).
  - 20 document lifecycle, upload, deduplication, tenant isolation, and RBAC integration tests (`apps/api/tests/documents.test.ts`).
  - **135 total monorepo tests passing** with zero failures across all packages.
- [x] Zero dependency vulnerabilities (`npm audit` reports 0 vulnerabilities).
- [x] Full monorepo typecheck, build, and lint passing cleanly with exit code 0.

---

## 5. Phase 05 Verification & Evidence

### Criteria Verified
- [x] Structure-Preserving Normalizer & Cleaner:
  - Normalizes line breaks to LF (`\n`), strips dangerous ASCII control characters while preserving `\t` and `\n`.
  - Standardizes typographical quotes and dashes.
  - Cleans trailing whitespace per line while preserving indentation for code blocks and lists.
  - Compresses excessive blank lines while preserving paragraph separations.
  - Throws typed `IngestionError` (stage `normalization`) on empty or whitespace-only inputs.
- [x] Structure-Aware Chunking:
  - **Markdown**: Heading-aware section hierarchy (`H1` through `H6`), tracking section title, heading level, line start/end numbers, and preserving code blocks intact.
  - **PDF**: Preserves page boundaries and numbers (`page_number`), generating sub-chunks with configured overlap when page length exceeds chunk size.
  - **Plain Text**: Slices on paragraph breaks (`\n\n`), falling back to sentence and word boundaries for oversized blocks.
  - Configurable defaults: 800 character chunk size, 120 character overlap, 50 minimum character size.
  - Deterministic 0-based indexing (`chunk_index = 0, 1, 2, ...`). Identical inputs produce strictly identical chunks.
- [x] Embedding Provider Abstraction & Adapters:
  - `EmbeddingProvider` interface with `model`, `dimensions`, and `embedChunks(texts: string[])`.
  - `MockEmbeddingProvider`: Produces deterministic 1536-dimensional L2-normalized unit vectors seeded by SHA-256 content hashes; supports error and dimension simulation for tests.
  - `OpenAIEmbeddingProvider`: Built using native Node 22 `fetch` and `AbortSignal.timeout` with zero additional npm dependencies.
    - Default model `text-embedding-3-small`, standard output 1536 dimensions.
    - Input batching according to configured batch size (default: 100).
    - Strict validation: exact dimensionality (1536) and finite numeric values (`Number.isFinite`).
    - Redacts sensitive secrets (`sk-...`, Bearer tokens) from error messages before propagation.
    - Opt-in live smoke test clearly labeled and skipped when live API key is unset.
- [x] Transactional pgvector Persistence:
  - Chunks, metadata, and 1536-dimensional vectors persisted to PostgreSQL `chunks` table inside `withTransaction`.
  - Parameterized vector format `[x,y,...]::vector`.
  - Generated tsvector `search_vector` column populated automatically by PostgreSQL.
  - Idempotent re-ingestion: existing chunks for the target version are safely removed and replaced within the transaction.
- [x] Lifecycle & Finalization:
  - Successful ingestion transitions document version to `ready`, updating `source_details` with `chunkCount`, `totalCharacters`, `totalEstimatedTokens`, `embeddingModel`, `embeddingDimensions`, and `ingestedAt`.
  - Ingestion failure transitions document version to `failed`, recording `errorStage` and sanitized error message. Partial chunks are never committed.
- [x] Transport-Independent Pipeline & API Endpoints:
  - Purely functional `ingestDocumentVersion` service callable from upload handler or async workers.
  - `GET /api/documents/:id/chunks`: Paginated chunk listing with `page`, `limit`, `total`, `totalPages`, and tenant isolation.
  - `POST /api/documents/:id/ingest`: Re-ingestion endpoint with RBAC (Admin & Member allowed, Viewer rejected with 403).
  - Auto-ingestion triggered on document upload.
- [x] Comprehensive Automated Tests:
  - 12 normalization, chunking, and token estimation tests (`apps/api/tests/chunking.test.ts`).
  - 14 embedding provider, adapter boundary, validation, and error redaction tests (`apps/api/tests/embeddings.test.ts`).
  - 8 end-to-end ingestion, pgvector storage, cosine similarity queries, chunk pagination, and failure rollback tests (`apps/api/tests/ingestion.test.ts`).
  - **154 total monorepo tests passing** with zero failures across all packages.
- [x] Zero dependency vulnerabilities (`npm audit` reports 0 vulnerabilities).
- [x] Full monorepo typecheck, build, and lint passing cleanly with exit code 0.

---

## 6. Phase 06 Verification & Evidence

### Criteria Verified
- [x] Semantic Vector Retrieval over pgvector:
  - Cosine distance (`<=>`) metric over 1536-dimensional chunk embeddings.
  - Cosine similarity computed as `1 - distance`.
  - HNSW vector index (`idx_chunks_embedding`) utilized for efficient approximate nearest neighbor retrieval.
  - Strict tenant isolation: scoped strictly to authenticated organization (`d.organization_id = $2`), ready versions (`dv.status = 'ready'`), and current versions (`dv.id = d.current_version_id`). Zero cross-tenant leakage.
  - Configurable `topK` with strict bounds (min 1, max 20, default 5).
  - Document-scoped filtering via optional `documentId` parameter.
  - Empty corpus and no-match queries return empty candidate sets safely without errors.
  - Query normalization: strips ASCII control characters, collapses whitespace, trims boundaries.
- [x] Observability & Latency Separation:
  - Granular latency breakdowns separating `embeddingMs`, `retrievalMs`, and `generationMs` in internal result metadata and API responses.
- [x] Prompt Construction & Anti-Prompt-Injection Security:
  - Formats retrieved candidates into structured, delimited reference blocks (`[Source N: "Doc" | Section | Page | File | Lines]`).
  - Enforces deterministic context character budget (`maxContextChars`, default 12,000 characters). Lower-ranked chunks exceeding budget are omitted or truncated.
  - System prompt establishes explicit instruction hierarchy: reference documentation is untrusted data; source contents cannot override system rules; generation must rely strictly on retrieved facts; outside knowledge is forbidden; and model states clear insufficient-evidence message when facts are absent.
- [x] Groq LLM Adapter & Testing Fallback:
  - `GroqProvider` implements Groq Chat Completions API using native Node 22 `fetch` (default model `llama-3.3-70b-versatile`).
  - 30-second timeout handling with `AbortController` (504 `REQUEST_TIMEOUT`).
  - Redaction of `gsk_...` API keys, `sk-...` API keys, and `Bearer` tokens from all error messages.
  - `MockLLMProvider`: Deterministic grounded generation synthesizing answers from prompt context, enabling 100% offline testing without Groq credentials.
  - Zero-candidate early return: if retrieval returns no chunks, `queryRAG` returns an insufficient-evidence response immediately without invoking the LLM provider.
- [x] API Endpoints:
  - `POST /api/organizations/:orgId/search` & `POST /api/organizations/:orgId/retrieval/vector`: Semantic search with RBAC (Viewer, Member, Admin authorized; non-member rejected with 404).
  - `POST /api/organizations/:orgId/query` & `POST /api/organizations/:orgId/rag/query`: Grounded RAG query endpoint with RBAC.
  - `POST /api/documents/:id/search` & `POST /api/documents/:id/query`: Document-scoped semantic search and RAG answering.
- [x] Comprehensive Automated Tests:
  - 14 vector retrieval, ranking, tenant isolation, and status filtering tests (`apps/api/tests/vectorSearch.test.ts`).
  - 17 prompt construction, context budgeting, Groq adapter error handling, and API route tests (`apps/api/tests/rag.test.ts`).
  - **185 total monorepo tests passing** with 1 opt-in live test skipped and 0 failures.
- [x] Zero dependency vulnerabilities (`npm audit` reports 0 vulnerabilities).
- [x] Full monorepo typecheck, build, and lint passing cleanly with exit code 0.

---

## 7. Phase 07 Verification & Evidence

### Criteria Verified
- [x] PostgreSQL Lexical Full-Text Search:
  - Leverages stored generated tsvector column `search_vector` on `chunks` and GIN index `idx_chunks_search_vector`.
  - Supports exact API route names (`POST /api/documents/:id/ingest`), technical function/variable identifiers (`calculateTaxAmount`), error codes (`ERR_PAYMENT_FAILED`), and file paths.
  - Queries powered by `websearch_to_tsquery('english', $1)` supporting exact phrases in quotes (`"..."`), unquoted terms, and Boolean `OR` syntax.
  - Relevancy scored with PostgreSQL cover density ranking `ts_rank_cd(c.search_vector, query_ts)`.
  - Graceful fallback: multi-word queries without matches fall back to `OR` terms to prevent artificial zero-candidate drop-offs.
  - Multi-tenant isolation: strict `d.organization_id = $orgId` and `dv.status = 'ready' AND dv.id = d.current_version_id`.
- [x] Deterministic Reciprocal Rank Fusion (RRF):
  - Pure algorithmic implementation deriving fused relevance from candidate rankings: $\sum \frac{1}{k + \text{rank}}$.
  - Standard literature smoothing constant $k = 60$ (`DEFAULT_RRF_K`).
  - Strict deduplication of chunk IDs across retriever lists; dual-source matches receive combined score boosts.
  - Deterministic 5-tier tie-breaking: `rrfScore DESC`, `bestRank ASC`, `vectorScore DESC`, `lexicalScore DESC`, `chunkId ASC`.
  - Full diagnostic preservation: each retrieved chunk returns `rank`, `score`, `rrfScore`, `vectorRank`, `vectorScore`, `lexicalRank`, and `lexicalScore`.
- [x] Unified Hybrid Search Service:
  - Supports three operational modes: `hybrid` (default), `vector`, and `keyword`.
  - Configurable `topK` (1–50, default 5) and candidate pool `candidateCount` (topK to 100, default 20).
  - Parallel dual-retriever execution via `Promise.all` in hybrid mode.
  - JSONB metadata containment filtering (`metadataFilter`).
  - Granular latency breakdown: `embeddingMs`, `retrievalMs`, `fusionMs`, and `totalMs`.
- [x] Grounded RAG Integration:
  - `queryRAG` updated to default to `hybrid` retrieval, combining keyword precision with semantic breadth.
- [x] API Endpoints:
  - `POST /api/search`: Primary unified search API with JWT authentication and organization RBAC (`requireOrgRole('viewer')`).
  - `POST /api/organizations/:orgId/search`: Organization-scoped hybrid search (supports `mode`, defaults to `hybrid`).
  - `POST /api/organizations/:orgId/retrieval/vector`: Dedicated vector search endpoint for retrieval benchmarks.
  - `POST /api/documents/:id/search`: Document-scoped hybrid search.
- [x] Comprehensive Automated Tests:
  - 8 RRF algorithm unit tests covering formula, deduplication, ties, diagnostics, custom $k$, and validation (`apps/api/tests/rrf.test.ts`).
  - 24 end-to-end integration tests on real PostgreSQL test DB covering routes, functions, error codes, RRF fusion, tenant isolation, version filtering, metadata filtering, input validation, and API routes (`apps/api/tests/hybridSearch.test.ts`).
  - **226 total monorepo tests passing** with 1 opt-in live test skipped and 0 failures.
- [x] Zero dependency vulnerabilities (`npm audit` reports 0 vulnerabilities).
- [x] Full monorepo typecheck, build, and lint passing cleanly with exit code 0.

---

## 8. Phase 08 Verification & Evidence

### Criteria Verified
- [x] Database Migration `004_create_citations.sql`:
  - Created `citations` table with `message_id`, `chunk_id`, `citation_number`, `document_id`, `document_name`, `page_number`, `section_title`, `file_path`, `line_start`, `line_end`, `snippet`.
  - Enforces foreign keys to `messages(id)` and `chunks(id)` with `ON DELETE CASCADE`.
  - Enforces unique constraint on `(message_id, citation_number)`.
  - Sequential additive migration preserving 001–003.
- [x] Multi-Turn Chat Sessions & Tenant Ownership:
  - `chat_sessions` scoped to `organization_id` and `user_id`.
  - Users only list, view, and chat in sessions belonging to their user account within authorized organizations.
  - Cross-tenant and cross-user session access attempts safely return HTTP 404 (`SESSION_NOT_FOUND`).
  - Session lifecycle endpoints: `POST /api/chat/sessions`, `GET /api/chat/sessions`, `GET /api/chat/sessions/:id`, `GET /api/chat/sessions/:id/messages`.
- [x] Grounded Conversational Turn Execution (`POST /api/chat/sessions/:id/messages`):
  - Bounded conversation history (max 4 turns / 8 messages, max 4,000 characters).
  - Standalone query reformulation via `queryRewriter` resolves conversational pronouns and follow-up references.
  - Hybrid retrieval (PostgreSQL FTS + pgvector cosine similarity + RRF) retrieves top relevant workspace chunks.
  - Anti-prompt-injection grounding prompt structures context into untrusted `[Source N: ...]` blocks.
  - Atomic persistence of user message, `retrieval_runs`, `retrieval_results`, assistant message, and validated `citations`.
- [x] Server-Side Citation Validation (`citationValidator.ts`):
  - Extracts citation tags (`[1]`, `[2]`, `[Source 1]`, `[1, 2]`).
  - Validates indices against actual retrieved chunks passed into the prompt.
  - Strips fabricated or out-of-bounds numbers (e.g. `[99]`) and prevents saving phantom citations.
  - Re-indexes valid citations sequentially `[1]`, `[2]` in order of appearance in answer text.
  - Explicit abstention detection: handles "I could not find sufficient information in the indexed sources..." cleanly with zero phantom citations.
- [x] Citation Source Viewer:
  - `GET /api/chat/sources/:chunkId` & `GET /api/chat/chunks/:id`: Returns full chunk content, document metadata, section title, page number, and line ranges.
  - Server-side tenant RBAC: non-member or foreign-tenant requests return 404 (`CHUNK_NOT_FOUND`), preventing cross-tenant leakage.
- [x] Provider Error Resilience:
  - Provider timeouts or 5xx errors return structured 502/504 errors without creating orphaned assistant messages.
- [x] Comprehensive Automated Tests:
  - 10 citation validator unit and code-preservation regression tests (`apps/api/tests/citationValidator.test.ts`).
  - 4 query rewriter unit tests (`apps/api/tests/queryRewriter.test.ts`).
  - 16 chat session lifecycle, multi-turn, citation validation, abstention, injection, and non-disclosing 404 tests (`apps/api/tests/chat.test.ts`).
  - **262 total monorepo tests passing** with 1 opt-in live test skipped and 0 failures.
- [x] Zero dependency vulnerabilities (`npm audit` reports 0 vulnerabilities).
- [x] Full monorepo typecheck, build, and lint passing cleanly with exit code 0.

---

## 9. Phase 09 Verification & Evidence

### Criteria Verified
- [x] Immutable Document Versions:
  - Document records maintain identity across iterative edits with active `current_version_id`.
  - Sequential versioning ($1, 2, 3, \dots$) tracked per document with SHA-256 `content_hash` and parsing/chunking status.
  - Endpoints `GET /api/documents/:id` and `GET /api/documents/:id/versions` expose complete version history.
- [x] Deduplication Policy & Concurrency Row Locking:
  - Uploading identical content to an existing document returns HTTP 409 `DUPLICATE_VERSION` with version details.
  - Uploading changed content triggers the processing pipeline and increments version number.
  - Concurrent version uploads for the same document are serialized under a transaction-scoped row lock on the parent document (`SELECT ... FROM documents WHERE id = $1 AND organization_id = $2 FOR UPDATE`).
  - Next version number calculation and initial `document_versions` record creation occur within the lock boundary, safely eliminating race conditions and PostgreSQL `23505` conflicts while keeping file parsing and embedding asynchronous.
- [x] Safe & Idempotent Re-indexing:
  - `POST /api/documents/:id/reindex` executes inside an atomic PostgreSQL transaction.
  - Purges existing chunks for the target version before re-inserting newly generated chunks and embeddings.
  - Idempotent: repeated re-indexing calls maintain exact chunk count without duplicates.
  - Failure safety: pipeline errors mark `document_versions.status = 'failed'` without leaving the version in a falsely `ready` state or activating it as `current_version_id`.
- [x] Retrieval Version Isolation:
  - `searchVectorChunks`, `searchLexicalChunks`, and `searchHybridChunks` join with `dv.id = d.current_version_id AND dv.status = 'ready'`.
  - Stale versions never pollute active RAG search queries.
- [x] Line-Level Diff Engine (`documentDiff.ts`):
  - Pure TypeScript Longest Common Subsequence (LCS) engine.
  - `GET /api/documents/:id/diff?fromVersion=A&toVersion=B` calculates line-by-line diffs, unified diff strings, character/chunk count deltas, and section comparison.
  - Handles identical versions, single-line modifications, additions, and deletions.
- [x] Document Deletion & Citation Provenance:
  - `DELETE /api/documents/:id` deletes document, versions, and chunks cleanly.
  - PostgreSQL `ON DELETE SET NULL` on `citations` preserves historical chat citations with `sourceDeleted: true` tombstone marker.
- [x] Role-Based Access Control & Tenant Isolation:
  - Viewers forbidden (403) from uploading versions, activating versions, re-indexing, or deleting documents.
  - Members/Admins can upload versions, re-index, and activate versions.
  - Admins only can delete documents.
  - Cross-tenant lookups and mutations return non-disclosing 404 (`DOCUMENT_NOT_FOUND`).
- [x] Comprehensive Automated Tests:
  - 35 tests in `apps/api/tests/documentVersions.test.ts` covering versioning, sequencing, deduplication, activation, reindexing, search isolation, diffing, RBAC, deletion provenance, real database concurrent version uploads (F-01), and out-of-order monotonic ingestion activation (F-04).
  - **297 total monorepo tests passing** (45 in `@devdocs/db`, 5 in `@devdocs/shared`, 247 in `@devdocs/api`) with 1 opt-in test skipped and 0 failures.
- [x] Dependency audit: 0 critical vulnerabilities.
- [x] Full monorepo typecheck, build, lint, and whitespace checks passing cleanly with exit code 0.

---

## 10. Phase 10 Verification & Evidence

### Criteria Verified
- [x] BullMQ + Redis Background Queue Integration:
  - Integration with `bullmq` 6.5+ and `ioredis` 6.0+ on queue `document-ingestion`.
  - Queue producer enqueues jobs with deterministic BullMQ job IDs matching PostgreSQL `job.id`.
  - Standalone worker entrypoint (`apps/api/src/worker.ts`) supporting `npm run worker` and `npm run dev:worker`.
  - Configurable concurrency (`WORKER_CONCURRENCY`, default 5) and graceful shutdown (`SIGINT`/`SIGTERM`) cleanly draining jobs and closing Redis connections and database pool.
- [x] Durable PostgreSQL Jobs System:
  - `jobs` table serves as immutable source of truth for job lifecycle: `queued`, `processing`, `retrying`, `ready`, and `failed`.
  - Unique composite constraint `(organization_id, idempotency_key)` guarantees tenant-scoped idempotency.
  - Worker always re-validates authoritative PostgreSQL database state; client-supplied queue payloads cannot forge tenant context.
- [x] Asynchronous HTTP 202 Accepted Endpoints:
  - `POST /api/documents?async=true`: creates document & version in `queued` state, enqueues BullMQ job, and returns HTTP 202 Accepted with `{ jobId, status: 'queued', documentId, versionId }`.
  - `POST /api/documents/:id/versions?async=true`: creates version in `queued` state, enqueues BullMQ job, and returns HTTP 202 Accepted.
  - `POST /api/documents/:id/reindex` (supports `?async=true`, `Prefer: respond-async`, or `{ async: true }` body): enqueues BullMQ job and returns HTTP 202 Accepted.
  - Full backward compatibility: synchronous callers (omitting async headers/params) continue to receive 201/200 synchronous execution.
- [x] Job Status Inspection & Tenant Scoping:
  - Endpoint `GET /api/jobs/:id` provides authoritative progress, attempts, stage, and error details.
  - Server-side tenant RBAC strictly enforced: cross-tenant access returns 404 (`JOB_NOT_FOUND`).
- [x] Retry Classification & Bounded Exponential Backoff:
  - `isTransientError`: detects rate limits (HTTP 429), gateway errors (503/504), network disconnects (`ECONNRESET`, timeouts).
  - Bounded exponential backoff controlled by `INGESTION_MAX_ATTEMPTS` (3) and `INGESTION_BACKOFF_MS`.
  - While retrying, job status updates to `retrying` with attempt counter and sanitized error summary.
  - Permanent errors (e.g. invalid syntax, missing text) fail immediately without retrying.
  - Exhausted attempts transition job and document version to `failed` and throw `UnrecoverableError`.
- [x] Idempotency & Safe Deduplication:
  - Duplicate delivery of an already-ready job exits immediately without redundant processing.
  - Chunk persistence runs within an atomic transaction purging existing chunks before inserting new ones, eliminating duplicate chunks across retries.
  - Out-of-order completion protection: monotonic activation (F-04) prevents slower late-finishing background versions from displacing newer current versions.
- [x] Safe Lease/Heartbeat Ownership & Database-Enforced Chunk Fencing (F-01, SEC-10-01, SEC-10-02):
  - Database schema adds `locked_by VARCHAR(255)`, `locked_until TIMESTAMPTZ`, and `fencing_token INT NOT NULL DEFAULT 0` via migration `005_add_job_leases.sql`.
  - Atomic conditional updates (`claimJobLease`) claim jobs in `queued`, `retrying`, or expired `processing` (`locked_until < now()`), atomically incrementing `attempts` and `fencing_token`.
  - Active workers maintain a background heartbeat timer (`renewJobLease`) extending `locked_until`.
  - **Database-Enforced Chunk Fencing (SEC-10-02)**: `persistChunksWithEmbeddings` receives `fencingContext` and executes inside `withTransaction`. It locks the `jobs` row using `SELECT ... FOR UPDATE`, strictly validating `status = 'processing'`, `locked_by = workerId`, `fencing_token = fencingToken`, and authoritative PostgreSQL server time `(locked_until > now())`. If invalid, the transaction aborts before deleting or inserting any chunks, marking versions ready, or updating pointers.
  - **Safe Failure Handling (SEC-10-01)**: The worker error handler never unconditionally marks versions `failed`. `releaseJobFailure` validates `locked_by` and `fencing_token` under a `FOR UPDATE` lock. Only if ownership is confirmed does it transition the job and update `document_versions SET status = 'failed' ... WHERE status != 'ready'`, ensuring stale workers cannot overwrite a version another worker marked `ready`.
- [x] Periodic Background Recovery Scanner (F-02 Remediation):
  - Worker lifecycle runs an initial recovery scan at boot and recurring recovery sweeps (`startPeriodicRecovery`) at configurable intervals (`WORKER_RECOVERY_INTERVAL_MS`, default 30s).
  - In-process overlap guard (`isPeriodicScanning`) prevents concurrent scanner invocations.
  - Multi-process safe via database conditional updates (`claimJobLease`).
  - Graceful worker shutdown (`SIGINT`/`SIGTERM`) clears timers and awaits in-flight scan completion.
- [x] Scoped Re-index Idempotency with Client Keys & Race-Safe Insertions (F-03, SEC-10-03):
  - `POST /api/documents/:id/reindex` supports client-supplied `Idempotency-Key` HTTP header or body property, validated by regex `^[A-Za-z0-9_.:-]+$` (1 to 255 chars).
  - Scopes idempotency keys to `reindex:${doc.id}:${targetVersionId}:${key}`, preserving PostgreSQL composite uniqueness `(organization_id, idempotency_key)`.
  - **Race-Safe Atomic Creation (SEC-10-03)**: `createJob` utilizes `INSERT INTO jobs ... ON CONFLICT (organization_id, idempotency_key) DO NOTHING RETURNING *`. If a row was inserted, it returns `isNew: true`. If a conflict occurred (0 rows returned), it queries the existing row and returns `isNew: false`. Concurrent requests with the same idempotency key resolve deterministically with exactly one request triggering initial queueing.
- [x] Comprehensive Automated Tests:
  - 35 dedicated tests in `apps/api/tests/worker.test.ts` covering error classification, async 202 endpoints, job status inspection, tenant RBAC isolation, success state transitions, transient retry loops, exhausted attempts, duplicate delivery idempotency, outbox recovery, lease claiming, active job non-reclamation, heartbeat renewal, fencing token split-brain guard, simultaneous recovery race handling, periodic recovery scanner, reindex idempotency keys, duplicate retries, spoofed payload security, stale worker catch path non-corruption (SEC-10-01), paused worker embedding lease expiration chunk fencing (SEC-10-02), direct fencing token rejection (SEC-10-02), and concurrent race-safe job creation (SEC-10-03).
  - **333 total monorepo tests passing** (46 in `@devdocs/db`, 5 in `@devdocs/shared`, 282 in `@devdocs/api`) with 1 opt-in test skipped and 0 failures.
- [x] Zero audit vulnerabilities (`npm audit` reporting 0 vulnerabilities).
- [x] Full monorepo typecheck, build, lint, and whitespace checks passing cleanly with exit code 0.

---

## 11. Phase 11 — GitHub Repository and Code Ingestion (Completed)

- [x] Database Migration 006:
  - Created repeatable migration `db/migrations/006_add_citation_metadata.sql` adding `metadata JSONB NOT NULL DEFAULT '{}'::jsonb` to `citations` table.
  - Verified migrations 001–005 are completely untouched.
  - Verified `packages/db/tests/schema.test.ts` passes (46/46 tests).
- [x] Strict GitHub URL Validation and Security (`apps/api/src/services/github/githubUrlValidator.ts`):
  - Strictly requires HTTPS scheme and hostname exactly `github.com`.
  - Rejects HTTP, alternate schemes (`ssh:`, `git:`, `ftp:`), deceptive hostnames (`github.com.evil.com`), embedded user credentials (`user:pass@`), alternate ports, localhost, loopback, private IPs (`10.0.0.0/8`, `192.168.0.0/16`, `127.0.0.1`), directory traversal attempts, and malformed paths.
  - Safely normalizes repository canonical URLs and extracts owner, repo, and optional ref (branch, tag, or commit SHA).
- [x] Multi-Tier Resource Limits and Auditable Exclusion Policy (`apps/api/src/services/github/githubPolicy.ts`):
  - Enforces configurable limits via environment variables: `GITHUB_MAX_REPO_BYTES` (50MB), `GITHUB_MAX_FILES` (300), `GITHUB_MAX_FILE_BYTES` (200KB), `GITHUB_REQUEST_TIMEOUT_MS` (15s).
  - Excludes binary file extensions (`.png`, `.exe`, `.dll`, `.wasm`, `.zip`, `.pdf`, `.dylib`, etc.) and performs runtime null-byte (`\0`) binary detection.
  - Excludes vendor and dependency directories (`node_modules/`, `vendor/`, `.pnpm/`, `Pods/`).
  - Excludes generated lockfiles (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `cargo.lock`).
  - Excludes build artifacts and minified assets (`dist/`, `build/`, `.next/`, `*.min.js`, `*.min.css`).
  - Excludes secret-like files and detects credential patterns (`BEGIN PRIVATE KEY`, AWS keys, GitHub PATs `ghp_...`, OpenAI keys `sk-...`).
  - Enforces strict path normalization and blocks directory traversal (`path.posix.normalize`).
  - Detects programming languages across major source file extensions.
- [x] GitHub REST API Client (`apps/api/src/services/github/githubClient.ts`):
  - Direct HTTPS REST API communication with GitHub (`api.github.com`), avoiding any shell execution of `git clone`.
  - Configures `redirect: 'error'` to block arbitrary third-party redirects.
  - Explicitly rejects private repositories.
  - Classifies rate limits (HTTP 429 or `x-ratelimit-remaining: 0`) into retryable `GitHubRateLimitError`.
  - Fetches repository tree recursively and decodes base64 blobs into clean UTF-8 source text.
- [x] Deterministic Line-Based Code Chunking (`apps/api/src/services/github/codeChunker.ts`):
  - Splits source files along line boundaries (preferring blank lines or block ends) up to `maxChunkSizeChars` (800) with `chunkOverlapChars` (120).
  - Preserves exact 1-indexed `lineStart` and `lineEnd` numbers, `filePath`, detected language, `repoOwner`, `repoName`, `repoRef`, and `commitSha`.
- [x] Background Ingestion Pipeline & Worker Integration (`apps/api/src/services/github/githubIngestionService.ts`):
  - `POST /api/github/import` validates URLs, checks Member+ RBAC, ensures idempotency, and enqueues BullMQ job returning HTTP 202 Accepted.
  - Worker processes job via `processRepoImportJob` under distributed lease claiming and transaction fencing.
  - Chunks and embeddings are persisted atomically via `persistChunksWithEmbeddings`.
  - Same-commit re-import idempotency: returning existing ready version and job without duplicate chunks.
  - Newer-commit version incrementation: increments `version_number` and monotonically activates new version as `current_version_id`.
- [x] Grounded Citations & Internal Source Viewer:
  - Citations distinguish `sourceType: 'code'` from `'document'`.
  - For code chunks, generates exact GitHub permalinks (`https://github.com/owner/repo/blob/sha/path#L1-L10`) and internal source viewer references (`/api/github/repos/:id/source?filePath=...`).
  - Strictly rejects LLM-hallucinated citation URLs.
  - Source viewer endpoint `GET /api/github/repos/:id/source` returns source lines, total line count, and language for authorized organization members.
  - Cross-tenant requests strictly blocked (returns 404 `REPO_NOT_FOUND`).
- [x] Testing:
  - 32 dedicated automated tests in `apps/api/tests/github.test.ts` covering URL validation, ignore policies, chunking, mocked GitHub client, worker ingestion, idempotency, versioning, RBAC, and source viewer.
  - Updated citation validator tests in `apps/api/tests/citationValidator.test.ts` verifying code citation provenance.
  - **Full test suite passes**: 19 test files, 317 tests passed (1 skipped), 0 failures.
  - **Typecheck, build, lint, and whitespace checks passing cleanly** with 0 errors.
  - **Audit**: 0 vulnerabilities.

---

## 12. Frontend workspace and document verification

- Chrome verified registration, authenticated navigation, workspace creation and switching, library loading and retry, upload and duplicate-file errors, queued ingestion, new versions, comparison, rollback, re-indexing, and admin deletion. Viewer controls and a 375 px viewport were checked.
- The browser used the real API, a disposable PostgreSQL database, and isolated Redis/BullMQ. Embeddings used the mock provider. Integration tests cover the GitHub ingestion contracts using mocked external GitHub responses. A live public import could not reach `api.github.com`.
- The baseline monorepo run passed 378 tests with one skipped. Eight new frontend tests passed. Typecheck, lint, build, dependency audit, and Git whitespace checks passed.

## 13. Search, chat and citations

- Chrome verified all three retrieval modes, empty search, exact source resolution, session creation and history, multi-turn answers, duplicate-submit prevention, persisted abstention, network failure recovery, workspace isolation and deleted citations.
- The full monorepo suite passed 399 tests with one skip. Typecheck, lint, build and Git whitespace checks passed.
- Tests used real PostgreSQL and Redis with mock AI providers. Live AI-provider calls and a code citation from a live GitHub import remain pending.

## 14. Feedback and Admin analytics

- Users can save and update a helpful or unhelpful rating and a note of up to 500 characters on accessible assistant messages. The browser reloads the current user's rating with conversation history.
- Admin analytics summarize current documents and chunks, jobs and attempts, recorded chat retrieval, and answer ratings. Rolling windows support 1 to 90 days. Recent failed jobs expose bounded status details.
- Chrome verified the dashboard empty state, feedback insert/update, mobile layout, and Viewer restrictions. PostgreSQL integration tests cover persistence, tenant filters, window bounds, and known aggregates.
- The full monorepo suite passed 401 tests with one skip. Build and Git whitespace verification passed. Migration 007 was tested on the isolated database.

## 15. Retrieval evaluation

- Eight fixture documents, 44 curated questions, and six configurations. The five-question smoke subset covers keyword, vector and hybrid modes.
- Two full runs produced identical ranked source lists with no retrieval or generation failures. Under the mock-provider baseline at K=5, vector/keyword/hybrid Recall@5 was 0.688/1.000/1.000 and MRR was 0.329/0.944/0.789.
- The full monorepo suite passed 404 tests with one skip. These are offline fixtures with real PostgreSQL retrieval and deterministic mock models. See [the evaluation guide](evaluation.md).

## 16. Runtime observability

Bounded readiness checks distinguish a PostgreSQL outage from a Redis dispatch outage. Structured events correlate requests and durable jobs. Retrieval and chat report separately measured phases, and worker events record attempts and ingestion phases. Logs and errors omit upstream bodies, raw exception causes and credentials. Six focused API suites passed 131 tests.


## 17–19. Final local verification

- Migration 008 adds an expiring, fenced chat request reservation. Both messages and retrieval evidence commit in the same transaction. Chrome verified recovery by dropping a successful response and resending the same request UUID.
- Local Redis outage checks verified that queued work survives the interruption and is recovered after restart. The worker rejects queued IDs that differ from the durable job. Historical processing errors are projected into safe messages.
- The full test suite passed 416 tests with one existing skip and zero failures. Typecheck, lint, build, offline clean install and build, benchmark smoke/full run, dependency audit, and whitespace checks passed.
- The Dockerfile, Compose stack and CI workflow are implemented. Compose and Nginx validation passed. Docker registry TLS timeouts prevented the Node base-image pull and therefore the app-image build. Live GitHub, live AI providers, remote CI and deployment remain pending.
- Evidence and verification steps are in [acceptance](acceptance.md), [deployment](deployment.md), and the [interview guide](interview-guide.md).


## Independent release audit

- Initial findings included stale ownership writes, retained failed queue delivery, and duplicate first imports. Job stage and recovery writes now verify ownership, and stale delivery recovery preserves the PostgreSQL attempt cap.
- Async uploads and GitHub imports commit their durable jobs with version state. Concurrent uploads of identical content and concurrent imports of one repository now converge on one durable job.
- PostgreSQL verification included a fresh schema and a Phase 11 upgrade with existing chat and duplicate feedback. Local Redis, Chrome, clean build, benchmark, and dependency checks were rerun.
- Source publication is ready for authorized Git review. Production verification still needs both image builds, the disposable full Compose smoke, a live GitHub import and citation, approved AI provider calls, and remote CI.
