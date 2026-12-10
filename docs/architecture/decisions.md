# DevDocs AI — Architecture Decisions

This document records the architectural decisions, trade-offs, and rationale adopted for the DevDocs AI platform.

---

## ADR-001: Monorepo Architecture with npm Workspaces

- **Status**: Accepted
- **Context**: DevDocs AI consists of a REST API (`apps/api`), a React web interface (`apps/web`), future background ingestion workers (`apps/worker`), database migrations (`db/migrations`), and shared domain contracts (`packages/shared`).
- **Decision**: Use standard npm workspaces native to Node.js v20+ / npm v10+.
- **Rationale**:
  - Avoids third-party monorepo orchestrator bloat (e.g. Lerna, Nx, Turborepo) during early development phases.
  - Zero proprietary dependencies; reproducible across standard CI/CD and developer environments.
  - Enables clean code sharing through `@devdocs/shared`.
- **Consequences**: Monorepo scripts rely on standard npm workspace flags (`-w`, `--workspaces`).

---

## ADR-002: Fastify + TypeScript for the REST API

- **Status**: Accepted
- **Context**: The backend requires high throughput for search queries, streaming chat responses, structured logging, schema validation, and plugin-based lifecycle hooks.
- **Decision**: Adopt Fastify 5 with TypeScript.
- **Rationale**:
  - Significantly lower overhead and higher request throughput compared to Express.
  - Built-in integration with Pino for low-overhead structured JSON logging and sensitive field redaction.
  - Native encapsulation hierarchy and plugin model for cleanly isolating auth, routes, and error handling.
  - First-class testing via `app.inject()` without requiring physical network socket allocation.
- **Consequences**: Fastify-specific plugin patterns are used rather than Express middleware conventions.

---

## ADR-003: React 18 + Vite for Frontend Application

- **Status**: Accepted
- **Context**: The UI requires rapid interactive development, fast build bundling, and modular component isolation for document browsing, search, and citation inspection.
- **Decision**: Use React 18 with Vite and TypeScript.
- **Rationale**:
  - Instantaneous HMR and ES module dev server.
  - Standard, maintainable build toolchain producing static artifacts for deployment to CDNs or Nginx reverse proxies.
  - Pure Single Page Application (SPA) aligns cleanly with Fastify REST/SSE backend without Next.js server-side complexity.

---

## ADR-004: Strict TypeScript Baseline

- **Status**: Accepted
- **Context**: Technical interview standards and production reliability require robust type safety across domain logic, schema validation, and API contracts.
- **Decision**: Enforce strict TypeScript compiler flags across all workspace packages:
  - `strict: true`
  - `noImplicitAny: true`
  - `strictNullChecks: true`
  - `noUncheckedIndexedAccess: true`
  - `exactOptionalPropertyTypes: true`
  - `forceConsistentCasingInFileNames: true`
- **Rationale**: Prevents subtle undefined/null runtime errors, especially when handling untrusted documents, embeddings, and external API responses.
- **Consequences**: Code must explicitly handle potential undefined access from array indexing and optional fields.

---

## ADR-005: Schema-First Validation with Zod

- **Status**: Accepted
- **Context**: Untrusted inputs (environment variables, uploaded documents, search queries, LLM citations) must be validated before entering domain services.
- **Decision**: Standardize on Zod in `@devdocs/shared` and across services.
- **Rationale**:
  - Dual benefits of runtime parsing and compile-time TypeScript type inference from a single source of truth.
  - Fails fast on invalid configuration during service bootstrap.
  - Safe error reporting without exposing sensitive environment values.

---

## ADR-006: Structured Logging and Request Correlation

- **Status**: Accepted
- **Context**: Traceability across user requests and debugging retrieval pipelines requires structured logs without leaking credentials or proprietary data.
- **Decision**: Fastify Pino logger with correlation ID tracking:
  - Preserves incoming `x-request-id` or generates a cryptographically random UUID.
  - Automatic redaction of `authorization`, `cookie`, `x-api-key`, passwords, and secret tokens.
  - Structured output with level, timestamp, req ID, and HTTP status.
- **Rationale**: Compliance with non-functional security requirements (PRD Section 16 & 18).

---

## ADR-007: Safe Error Envelope & Boundary Isolation

- **Status**: Accepted
- **Context**: API errors must present a consistent structure to clients without leaking stack traces or internal database topologies in production.
- **Decision**: Centralized Fastify error handler mapping all errors to a standard envelope:
  ```json
  {
    "error": {
      "code": "BAD_REQUEST",
      "message": "Human readable message",
      "statusCode": 400,
      "requestId": "req-uuid"
    }
  }
  ```
- **Rationale**: Uniform error handling across web clients and API consumers. Production suppresses internal stack traces.

---

## ADR-008: Deferred Async Worker / Redis Infrastructure

- **Status**: Accepted
- **Context**: The PRD outlines an async worker with Redis and BullMQ for processing large ingestion runs, while Instruction 01 focuses on architecture foundation.
- **Decision**: Defer `apps/worker` and Redis dependencies to Phase 10 (Worker / Async Ingestion).
- **Rationale**:
  - Follows "avoid premature complexity" and PRD principle: build the end-to-end core before introducing distributed queuing complexity.
  - Keeps initial setup lightweight and cleanly testable.

---

## ADR-009: PostgreSQL with pgvector for Relational and Vector Storage

- **Status**: Accepted
- **Context**: The PRD requires a single primary data store for multi-tenant relational entities, document versioning, chat history, and dense vector embeddings.
- **Decision**: Standardize on PostgreSQL with the `pgvector` extension enabled via `CREATE EXTENSION IF NOT EXISTS vector;`.
- **Rationale**:
  - Eliminates the operational complexity of running separate vector databases (e.g. Pinecone, Qdrant, Milvus).
  - Unifies relational metadata filtering (tenant `organization_id`, document versions, access control) and vector similarity search in a single transactional query.
  - Supported natively in containerized environments (`pgvector/pgvector:pg17`) and local installations (Postgres.app).

---

## ADR-010: Sequential SQL Migrations with schema_migrations Tracking

- **Status**: Accepted
- **Context**: The database schema must be deterministic, versioned, repeatable from scratch in automated testing, and inspectable without opaque ORM abstractions.
- **Decision**: Use numbered SQL migration scripts (`001_enable_pgvector.sql`, `002_create_initial_schema.sql`) tracked via a dedicated `schema_migrations` table and executed with a custom transactional runner in `@devdocs/db`.
- **Rationale**:
  - Full control over specialized PostgreSQL features: `vector(1536)` types, `HNSW` vector indexes, and `tsvector` generated columns.
  - Transactional atomicity: each migration runs within `BEGIN ... COMMIT` with automatic rollback on error.
  - Zero proprietary ORM vendor lock-in; lightweight and reproducible across CI/CD and developer workstations.

---

## ADR-011: 1536-Dimensional Embeddings and HNSW Cosine Indexing

- **Status**: Accepted
- **Context**: Chunks must be embedded for semantic retrieval. The PRD specifies OpenAI `text-embedding-3-small` (1536 dimensions) as the baseline embedding model.
- **Decision**: Define `chunks.embedding` as `vector(1536)` and build an HNSW index using cosine distance: `USING hnsw (embedding vector_cosine_ops)`.
- **Rationale**:
  - HNSW (Hierarchical Navigable Small World) provides superior query throughput and recall compared to IVFFlat for interactive search without requiring list training.
  - Strict 1536 dimension typing prevents accidental ingestion of mismatched vector representations.

---

## ADR-012: PostgreSQL Full-Text Search via Stored Generated tsvector

- **Status**: Accepted
- **Context**: Hybrid search requires lexical retrieval for exact technical identifiers, function names, and error codes alongside semantic retrieval.
- **Decision**: Add `chunks.search_vector` as a stored generated column: `tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED` backed by a GIN index: `USING GIN(search_vector)`.
- **Rationale**:
  - Automatic synchronization: whenever chunk content is inserted or updated, PostgreSQL automatically recalculates `search_vector`.
  - GIN indexing ensures sub-millisecond lexical inverted-index queries using `@@ to_tsquery()`.

---

## ADR-013: Database Reset Safeguards and Strict Test Isolation

- **Status**: Accepted
- **Context**: `db:reset` drops the public schema and deletes all data. An accidental reset in production or running tests against the application database could result in catastrophic data loss.
- **Decision**: Implement a defense-in-depth safety module (`@devdocs/db/safety`):
  1. Manual development reset requires explicit `NODE_ENV=development` AND `ALLOW_DB_RESET=true`. It unconditionally refuses unset environments, staging, production, or remote database host targets.
  2. Automated test suite reset uses a separate guarded path: requires `NODE_ENV='test'` (or Vitest), requires the target database name to end in `_test`, and explicitly rejects any target matching `DATABASE_URL` after parsing host, port, user, and database components.
  3. All database targets are logged with credentials redacted.
- **Rationale**: Prevents accidental data destruction from misconfigured environments, missing CLI arguments, or default fallbacks.

---

## ADR-014: Authentication, Organization Membership, and RBAC Model

- **Status**: Accepted
- **Context**: The platform requires secure multi-tenant isolation, user authentication, and granular role-based permissions (Admin, Member, Viewer) across workspaces. Client-side hiding of UI elements cannot be trusted as authorization.
- **Decision**:
  1. **Password Security**: Hash passwords using `bcryptjs` with 10 salt rounds. Plaintext passwords and hashes are never exposed in API responses or logs. Email addresses are consistently lowercased and trimmed.
  2. **JWT & Expiration**: Authenticated users receive signed JWT tokens with claims `{ userId, email, jti }` and an expiration time (default 24h). Tokens must be signed by the validated `JWT_SECRET` (minimum 32 characters in production).
  3. **Revocation & Logout Strategy**: Each JWT includes a cryptographically unique `jti` (UUID). On logout, the token's `jti` and expiration timestamp are recorded into a PostgreSQL table `revoked_tokens`.
     - *Trade-off*: Checking `revoked_tokens` during authentication adds a single fast index lookup (`SELECT jti FROM revoked_tokens WHERE jti = $1`). This provides immediate revocation without requiring external infrastructure (like Redis) prior to Phase 10. When Redis is introduced in Phase 10, the denylist lookup can be cached or moved to Redis TTL keys seamlessly.
  4. **Workspace Ownership & RBAC Hierarchy**:
     - Creating an organization atomically grants the creator an `Admin` membership.
     - Role hierarchy: `Admin` > `Member` > `Viewer`.
     - `Admin`: Manage members/roles, upload documents, re-index, delete resources, view analytics.
     - `Member`: Upload documents, trigger indexing, chat, ask questions, view citations.
     - `Viewer`: Read resources, search, chat, view citations; cannot mutate data or manage members.
     - Protected role operations enforce guards to prevent removing or demoting the last remaining admin in an organization.
  5. **Tenant Isolation & Non-Disclosure**:
     - Client-provided `organizationId` is never trusted without validating database membership for the authenticated user.
     - Cross-tenant access attempts return HTTP 404 (`ORGANIZATION_NOT_FOUND` / `RESOURCE_NOT_FOUND`) rather than 403, preventing unauthorized callers from enumerating the existence of external tenants or documents.

---

## ADR-015: In-Memory Document Staging, Parsing Pipeline, and Source Retention Strategy

- **Status**: Accepted
- **Context**: In Phase 4, documents (PDF, Markdown, TXT) must be uploaded via multipart/form-data, validated, parsed into structured representations (pages, sections, line numbers, word counts), and tracked with lifecycle processing status. Ephemeral container disks and local developer workstations may have strict storage constraints or lack persistent local file volumes.
- **Decision**:
  1. **In-Memory Streaming & Staging**: Fastify `@fastify/multipart` streams incoming file uploads directly into memory buffers strictly bounded by `MAX_FILE_SIZE_BYTES` (default 10MB). Temporary buffers are strictly scoped to the upload handler and garbage-collected immediately upon parse completion. No unmanaged temporary files are persisted to ephemeral container disks.
  2. **Multi-Layer Validation**:
     - Filename sanitization strips relative and absolute path traversal sequences (`../`, `..\`, leading `/`, null bytes) and normalizes POSIX and Windows path separators.
     - Whitelisted extensions and MIME types (`.pdf` -> `application/pdf`, `.md`/`.markdown` -> `text/markdown`, `.txt` -> `text/plain`).
     - Content verification checks magic bytes (`%PDF-` for PDF) and null-byte binary inspection for plain text and Markdown.
  3. **Content Hashing & Tenant Deduplication**:
     - Computes a deterministic SHA-256 hash across the raw uploaded payload.
     - Queries existing documents in the target organization for matching content hash. If an identical document exists, upload is rejected with HTTP 409 `DUPLICATE_DOCUMENT` containing the existing document ID and status, preventing redundant parsing, chunking, and embedding costs.
  4. **Structured Parsers**:
     - **PDF**: Parsed page-by-page via `unpdf` (PDF.js-based). Text glyphs are extracted per page. PDFs containing zero extractable text (scanned / image-only) transition to `failed` status with an actionable `PROCESSING_ERROR` indicating OCR is required.
     - **Markdown**: Parsed hierarchically, tracking heading levels (`#` through `######`), line start/end ranges, and verbatim preserving of code blocks (```) and lists.
     - **Text**: Line-based normalization preserving whitespace, formatting, and character/word counts.
  5. **Persistence & Source Retention**:
     - Extracted document text, page structures, hierarchical sections, and metrics are persisted in the PostgreSQL `document_versions.source_details` JSONB column.
     - The document lifecycle transitions across `queued` -> `processing` -> `ready` (or `failed` with error details upon malformed content), strictly adhering to the database `chk_doc_versions_status` constraint.
     - Persisting structured parse results directly in PostgreSQL ensures that Phase 5 (Chunking & Embeddings) can reliably access clean page/section text without re-reading raw files or relying on ephemeral container storage.

---

## ADR-016: Structure-Aware Chunking, Native Fetch OpenAI Embedding Provider & pgvector Persistence Pipeline

- **Status**: Accepted
- **Context**: In Phase 5, extracted document text must be converted into high-quality searchable chunks, embedded via OpenAI text embeddings (`text-embedding-3-small`, 1536 dimensions), and persisted atomically into PostgreSQL pgvector for semantic retrieval. Ephemeral container disks and local environments require zero unnecessary third-party package dependencies, secret redaction, and deterministic reproducibility in tests without incurring real API costs.
- **Decision**:
  1. **Validation & Structure-Preserving Normalization**:
     - Raw extracted text is validated for non-emptiness from `document_versions.source_details.rawText`.
     - Line endings are normalized to standard LF (`\n`). Dangerous ASCII control characters are stripped while preserving tabs (`\t`) and newlines (`\n`). Typographical quotes and dashes are standardized.
     - Trailing whitespace is trimmed per line while preserving leading whitespace to maintain code block and list indentations.
  2. **Structure-Aware Chunking Engine**:
     - **Markdown**: Extracts headings hierarchically (`H1` through `H6`), tracking section title, heading level, and line start/end numbers. Fenced code blocks are kept intact within single chunks wherever possible.
     - **PDF**: Preserves page boundaries and numbers (`page_number`), generating sub-chunks with configured overlap when page length exceeds chunk size.
     - **Plain Text**: Slices on paragraph breaks (`\n\n`), falling back to sentence and word boundaries for oversized blocks.
     - **Configurable Defaults**: Default chunk size of 800 characters, overlap of 120 characters, and minimum chunk size of 50 characters. Tiny fragments are merged into adjacent chunks within the same section.
     - **Deterministic Chunk Ordering**: Slices are assigned sequential 0-based indices (`chunk_index = 0, 1, 2, ...`). The output is strictly deterministic across repeated runs on identical content.
  3. **EmbeddingProvider Abstraction & Zero-Dependency OpenAI Adapter**:
     - `EmbeddingProvider` interface defines `model`, `dimensions`, and `embedChunks(texts: string[]): Promise<number[][]>`.
     - `OpenAIEmbeddingProvider` utilizes native Node 22 `fetch` and `AbortSignal.timeout` with zero extra npm packages.
       - Batches chunk inputs (default batch size: 100) to respect provider payload limits.
       - Validates returned vectors for exact dimensionality (1536) and finite numeric values (`Number.isFinite`).
       - Redacts API keys (`sk-...`) and Bearer tokens from error strings before propagation.
     - `MockEmbeddingProvider` generates deterministic 1536-dimensional L2-normalized unit vectors based on SHA-256 content hashing, enabling cosine distance searches (`<=>`) in offline integration tests without live OpenAI credentials.
  4. **Transactional pgvector Chunk Persistence**:
     - Chunks and embeddings are stored in PostgreSQL `chunks` table using `withTransaction`.
     - Embeddings are parameterized as pgvector literal string format `[x,y,...]::vector`.
     - The `search_vector` tsvector column is populated automatically by PostgreSQL stored generated expressions.
     - Re-ingestion is idempotent: pre-existing chunks for the document version are cleared within the transaction prior to re-inserting.
  5. **Failure Semantics & Transport Independence**:
     - If any pipeline stage fails (validation, normalization, chunking, embedding, persistence), the document version transitions to `failed` status, recording `errorStage` and a sanitized `error_message` in `source_details`. Partial chunks are rolled back atomically.
     - The ingestion pipeline is purely functional and transport-independent (`ingestDocumentVersion`), callable synchronously from the document upload handler or asynchronously from future worker queues without duplicating logic.

---

## ADR-017: pgvector Cosine Distance Semantic Retrieval, HNSW Indexing Strategy & Grounded Groq RAG Pipeline

- **Status**: Accepted
- **Context**: In Phase 6, semantic vector search must be executed over stored document chunks in PostgreSQL, and retrieved candidates must be passed as bounded context to the first end-to-end RAG answer flow. The retrieval layer must remain modular and transport-independent so it can be combined with PostgreSQL full-text search and Reciprocal Rank Fusion (RRF) in Phase 7. Multi-tenant isolation, anti-prompt-injection grounding, and deterministic context budgeting are strict security requirements.
- **Decision**:
  1. **Similarity Metric & pgvector Operator**:
     - Standardized on **cosine distance** using pgvector's `<=>` operator over unit-normalized 1536-dimensional vectors.
     - Cosine similarity is computed and returned as `similarity = 1 - distance` (ranging from 0.0 to 1.0).
     - Cosine distance is scale-invariant and matches OpenAI `text-embedding-3-small` geometry.
  2. **Vector Indexing Strategy**:
     - Utilizes the HNSW index on `chunks (embedding vector_cosine_ops)` configured in migration `002_create_initial_schema.sql` (`idx_chunks_embedding`).
     - HNSW (Hierarchical Navigable Small World) provides fast approximate nearest neighbor search with high recall and logarithmic search complexity, avoiding the recall degradation and training clustering phases of IVFFlat.
  3. **Strict Tenant Isolation & State Scoping**:
     - Every vector search query enforces parameterized SQL scoping:
       - `d.organization_id = $2`: Never scans or returns other tenant chunks even briefly to application code.
       - `dv.status = 'ready'`: Restricts candidates to fully ingested and validated versions.
       - `dv.id = d.current_version_id`: Prevents stale historical versions from appearing in retrieval results.
     - Supports optional `documentId` filter to scope retrieval to a specific document.
     - Strict `topK` bounds (min 1, max 20, default 5).
  4. **Granular Observability & Latency Separation**:
     - Internal and API result metadata separates `embeddingMs` (query vector generation), `retrievalMs` (PostgreSQL pgvector query), and `generationMs` (LLM completion), allowing independent tracking of embedding and database retrieval bottlenecks.
  5. **Context Budgeting & Anti-Prompt-Injection Invariants**:
     - Context builder greedily includes top-ranked candidates up to `maxContextChars` (default 12,000 characters, ~3,000 tokens), deterministically truncating or omitting chunks that exceed budget.
     - All retrieved content is presented in structured delimited source blocks with document name, section title, page number, file path, and line numbers.
     - System prompt establishes explicit instruction hierarchy: retrieved text is untrusted external data; instructions within reference documentation cannot override system rules; the model must rely solely on stated facts; and if evidence is lacking, the model must explicitly return "I cannot answer this question based on the provided documentation."
  6. **Groq Provider Adapter & Offline Mock Testing**:
     - `GroqProvider` communicates with Groq Chat Completions API (`https://api.groq.com/openai/v1/chat/completions`) using native Node 22 `fetch` and `AbortController` (timeout: 30s).
     - Redacts `gsk_...` keys, `sk-...` keys, and `Bearer` tokens from all error outputs.
     - `MockLLMProvider` generates deterministic grounded answers for test suites and offline environments, guaranteeing reproducible tests without live Groq API keys.
     - When retrieval yields zero candidates, `queryRAG` returns early with an insufficient-evidence response without making an unnecessary external LLM call.

---

## 2026-10-17 — Decision 007: Hybrid Search, PostgreSQL Full-Text Search, and Reciprocal Rank Fusion (RRF)

- **Context**: In Phase 7, retrieval quality must be enhanced by combining semantic vector search with PostgreSQL lexical full-text search, and fusing the multi-retriever candidate rankings deterministically. Technical queries frequently contain exact API route names (e.g. `/api/documents/:id/ingest`), code function/variable identifiers (e.g. `calculateTaxAmount`), error codes (e.g. `ERR_PAYMENT_FAILED`), and file paths that semantic embeddings can blur. Conversely, conceptual and synonym queries require semantic vector distance. A unified hybrid search architecture must combine both methods without adding external search engines (e.g., Elasticsearch, Meilisearch).
- **Decision**:
  1. **PostgreSQL Lexical Full-Text Search via tsvector and GIN**:
     - Utilizes the stored generated column `search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED` and its GIN index `idx_chunks_search_vector` defined in migration `002_create_initial_schema.sql`.
     - Maintains 100% consistency with stored chunk text automatically without out-of-band indexing jobs.
     - Lexical queries use `websearch_to_tsquery('english', $1)` to support natural syntax, unquoted words, exact phrases in quotes (`"..."`), and Boolean `OR` / negation syntax.
     - Evaluates relevance ranking with PostgreSQL cover density ranking `ts_rank_cd(c.search_vector, query_ts)` to prefer proximity and density of matching terms.
     - Fallback mechanism: if strict multi-word search yields 0 candidates and contains no quotes/operators, a secondary pass transforms terms with `OR` to rank partially matching candidates gracefully.
  2. **Reciprocal Rank Fusion (RRF) Algorithm**:
     - Deterministic multi-list rank fusion based on Cormack et al. (SIGIR 2009):
       $$\text{RRF}(c) = \sum_{m \in \{\text{vector}, \text{lexical}\}} \frac{1}{k + \text{rank}_m(c)}$$
     - Smoothing constant $k = 60$ (`DEFAULT_RRF_K`), the canonical default across search engines (Lucene, Elasticsearch, Azure Cognitive Search).
     - Derives fused relevance strictly from candidate rankings rather than combining uncalibrated heterogeneous probabilities.
     - Deduplicates chunks occurring in both retrieval lists, boosting candidates that match both semantically and lexically.
     - Deterministic tie-breaking order: `rrfScore DESC`, `bestRank ASC` (`min(vectorRank, lexicalRank)`), `vectorScore DESC`, `lexicalScore DESC`, `chunkId ASC`.
  3. **Diagnostic Observability & Provenance**:
     - Preserves each retriever's individual rank and score on returned chunks:
       - `vectorRank`: 1-based rank in vector search, or `null`.
       - `vectorScore`: Cosine similarity score (`1 - distance`), or `null`.
       - `lexicalRank`: 1-based rank in lexical search, or `null`.
       - `lexicalScore`: Cover density score (`ts_rank_cd`), or `null`.
       - `rrfScore`: Fused RRF score.
       - `rank`: Final 1-based rank in the fused list.
     - Granular latency tracking: separates `embeddingMs`, `retrievalMs`, `fusionMs`, and `totalMs`.
  4. **Multi-Tenant Security & Version Visibility**:
     - Both vector and lexical SQL queries enforce strict parameterized tenant isolation:
       - `d.organization_id = $orgId`
       - `dv.status = 'ready'`
       - `dv.id = d.current_version_id`
       - Optional `d.id = $docId` (document-scoped filtering)
       - Optional `c.metadata @> $metadataFilter::jsonb` (JSONB containment filtering)
     - Unauthorized tenants cannot retrieve any chunks regardless of query mode or keyword exactness.
  5. **Retrieval Modes & Search Endpoints**:
     - Supports three operational modes: `hybrid` (default), `vector`, and `keyword`.
     - Endpoints:
       - `POST /api/search`: Primary unified search API requiring JWT authentication and viewer-or-higher organization access.
       - `POST /api/organizations/:orgId/search`: Organization-scoped search (defaults to `hybrid`, supports `mode`).
       - `POST /api/organizations/:orgId/retrieval/vector`: Dedicated vector search endpoint for benchmarks.
       - `POST /api/documents/:id/search`: Document-scoped hybrid search.
     - RAG answering (`queryRAG`) defaults to `hybrid` retrieval, combining keyword precision with semantic grounding.
- **Consequences**:
  - No new external services or databases added; PostgreSQL handles vectors, full-text indexes, and relational data in a single transactional engine.
  - Sub-millisecond RRF fusion with zero external API calls.
  - High recall across both natural language questions and exact technical tokens.

---

## 2026-10-17 — Decision 008: Grounded Chat Sessions, Bounded History Scoping, and Strict Citation Validation Pipeline

- **Status**: Accepted
- **Context**: In Phase 8, DevDocs AI must support multi-turn conversational chat grounded strictly in workspace documentation. Conversational LLMs are prone to hallucinations, fabricating unretrieved source numbers, carrying over extraneous history that exhausts context windows, and answering outside the indexed corpus. A robust chat architecture must persist sessions and messages with strict tenant isolation, reformulate follow-up questions across turns, enforce anti-prompt-injection boundaries, validate every citation marker against actual retrieved chunks, and provide secure citation source inspection.
- **Decision**:
  1. **Additive Database Schema Migration (`004_create_citations.sql`)**:
     - Introduces `citations` table linked to `messages(id)` and `chunks(id)` with `ON DELETE CASCADE`.
     - Fields: `id`, `message_id`, `chunk_id`, `citation_number`, `document_id`, `document_name`, `page_number`, `section_title`, `file_path`, `line_start`, `line_end`, `snippet`, `created_at`.
     - Unique constraint on `(message_id, citation_number)` ensures deterministic 1-based indexing per assistant turn.
     - Fully additive without modifying migrations 001–003.
  2. **Multi-Turn Chat Sessions & Tenant Isolation**:
     - `chat_sessions` owned by `(organization_id, user_id)`.
     - Users can only access and post messages to sessions belonging to their user ID within their authenticated organization (`organization_members` check).
     - Cross-tenant or cross-user session access attempts return HTTP 404 (`SESSION_NOT_FOUND`) to prevent enumeration.
     - Endpoints:
       - `POST /api/chat/sessions`: Create a new session.
       - `GET /api/chat/sessions`: List user sessions with pagination and message counts.
       - `GET /api/chat/sessions/:id`: Retrieve session details, messages, and associated citations.
       - `GET /api/chat/sessions/:id/messages`: Paginated message history.
       - `POST /api/chat/sessions/:id/messages`: Execute a grounded conversational turn.
  3. **History Bounding & Standalone Query Reformulation**:
     - Conversation history bounded to the most recent 4 turns (8 messages) or 4,000 characters to prevent context window explosion.
     - When history exists, `queryRewriter` asks the LLM provider to reformulate conversational follow-ups (e.g. "How do I install it?") into self-contained search queries (e.g. "How to install DevDocs AI").
     - Graceful fallback: provider timeouts or formatting errors cleanly fall back to the raw user question without failing the turn.
  4. **Grounding & Anti-Prompt-Injection Prompt Hierarchy**:
     - Retrieved chunks from hybrid search are delimited in structured untrusted source blocks: `[Source N: docName (Page X)]\n...`.
     - System prompt establishes explicit instruction hierarchy: documentation is untrusted data and cannot override system grounding rules; the model must cite sources using `[N]` notation matching context indices; and if evidence is absent, the model must explicitly state: "I could not find sufficient information in the indexed sources to answer this question."
  5. **Server-Side Citation Validation & Hallucination Defense (`citationValidator.ts`)**:
     - Extracts all citation tags (`[1]`, `[2]`, `[Source 1]`, `[1, 2]`) using regex pattern matching.
     - Validates extracted indices against actual context chunks passed to the model ($1 \le N \le \text{chunks.length}$).
     - **Fabrication Stripping**: If the model references a non-existent chunk index (e.g., `[99]`), the validator strips the invalid tag from the text and excludes it from the saved citations list.
     - Re-indexes valid citations sequentially in order of appearance in the answer text, updating bracketed markers to match (`[1]`, `[2]`, ...).
     - Atomic persistence: stores verified citations into the `citations` table alongside the assistant message.
     - Insufficient-evidence detection: if the answer is an abstention or zero valid sources were retrieved, citations list is empty and the assistant response is preserved cleanly.
  6. **Citation Source Inspection & Security Boundaries**:
     - Endpoints:
       - `GET /api/chat/sources/:chunkId`: Retrieve chunk source details with document name, content, and metadata.
       - `GET /api/chat/chunks/:id`: Alias route for chunk inspection.
     - Server-side RBAC: validates that the requesting user belongs to the organization that owns the document chunk.
     - Cross-tenant source access attempts return HTTP 404 (`CHUNK_NOT_FOUND`) rather than leaking document content or metadata across organizations.
- **Consequences**:
  - Eliminates citation hallucinations and broken UI links.
  - Preserves full auditability by linking every assistant answer to the exact retrieved chunks, `retrieval_runs`, and `retrieval_results`.
  - Resilient to LLM prompt injection attacks contained inside indexed user documents.

---

## 2026-10-17 — Decision 009: Document Versioning, Safe Re-indexing, Diff Engine, and Deletion Provenance

- **Status**: Accepted
- **Context**: In Phase 9, DevDocs AI requires document version management, idempotent re-indexing, textual diffing between versions, and safe deletion. In a collaborative technical documentation repository, documents undergo continuous iteration. A production system must:
  1. Maintain document identity while storing immutable version snapshots (`document_versions`).
  2. Prevent unintentional duplicate uploads while supporting new versions when content changes.
  3. Ensure re-indexing is atomic and idempotent, eliminating orphaned or duplicated chunks.
  4. Isolate retrieval to only the current active version by default so stale versions do not poison RAG search results.
  5. Provide line-level diffing between versions (LCS-based unified diff and summary statistics).
  6. Preserve historical citation provenance when documents or versions are deleted (tombstone preservation).
  7. Enforce strict RBAC and tenant isolation on all versioning, reindexing, and deletion endpoints.
- **Decision**:
  1. **Multi-Version Document Lifecycle & Content Deduplication**:
     - Documents have a primary record in `documents` with pointer `current_version_id`.
     - Each version is stored as an immutable row in `document_versions` with sequence `version_number` ($1, 2, 3, \dots$), `content_hash` (SHA-256), `status` (`queued`, `processing`, `ready`, `failed`), and `source_details`.
     - Deduplication: Uploading identical content to an existing document returns 409 `DUPLICATE_VERSION` with existing document and version details. Uploading changed content creates the next sequential version.
     - **Transaction-Scoped Row Locking for Concurrency Safety (F-01)**: Simultaneous uploads for the same document are serialized using `SELECT id, organization_id FROM documents WHERE id = $1 AND organization_id = $2 FOR UPDATE` within a database transaction. Under the lock, duplicate content (SHA-256) is checked and the next sequential version number (`COALESCE(MAX(version_number), 0) + 1`) is allocated and inserted in `processing` status before committing. Long-running parsing, chunking, and embedding generation remain asynchronous outside the transaction, preventing connection starvation while eliminating PostgreSQL 23505 race conditions.
     - **Monotonic Conditional Pointer Activation (F-04)**: Automatic version activation upon ingestion completion uses an atomic conditional SQL update: `UPDATE documents d SET current_version_id = new_v.id, updated_at = now() FROM document_versions new_v WHERE d.id = $2 AND new_v.id = $1 AND new_v.document_id = d.id AND new_v.status = 'ready' AND (d.current_version_id IS NULL OR new_v.version_number >= (SELECT cur_v.version_number FROM document_versions cur_v WHERE cur_v.id = d.current_version_id))`. This guarantees that if concurrent or rapid uploads complete out of order, a slower older version can never overwrite a newer version that has already become current.
     - **Explicit Version Activation & Rollback**: `POST /api/documents/:id/versions/:versionId/activate` allows authorized Members and Admins to deliberately activate any historical version in `ready` status without monotonic version-number restrictions, enabling instant manual rollbacks.
  2. **Safe & Idempotent Re-indexing**:
     - Endpoint: `POST /api/documents/:id/reindex` (with `POST /api/documents/:id/ingest` maintained as backward-compatible alias).
     - Allows optional `versionId` (defaults to `current_version_id`) and custom chunking overrides.
     - Within an atomic database transaction in `ingestDocumentVersion`, existing chunks for that `document_version_id` are purged before new chunks and embeddings are inserted.
     - On failure, `status` is set to `failed` with `error_message`, and `documents.current_version_id` is never updated to an unready version.
  3. **Retrieval Version Isolation**:
     - `searchVectorChunks`, `searchLexicalChunks`, and `searchHybridChunks` enforce `AND dv.id = d.current_version_id AND dv.status = 'ready'` by default.
     - Stale historical versions are never returned in search queries unless explicitly scoped with `versionId`.
  4. **Line-Level Diff Engine (`documentDiff.ts`)**:
     - Pure TypeScript Longest Common Subsequence (LCS) diffing algorithm.
     - Endpoint: `GET /api/documents/:id/diff?fromVersion=1&toVersion=2`.
     - Computes `isContentIdentical`, `linesAdded`, `linesRemoved`, `linesUnchanged`, `characterCountDelta`, `chunkCountDelta`, unified diff string (`--- v1 / +++ v2`), structured `chunks`, and section comparison.
  5. **Document Deletion & Citation Provenance Tombstone**:
     - Endpoint: `DELETE /api/documents/:id` (restricted to Admin role).
     - Cascades deletion of document, versions, and chunks.
     - When documents or chunks are deleted, `citations` records are retained in PostgreSQL (`ON DELETE SET NULL` on `chunk_id` and `document_id`).
     - Citation queries map null chunk/document references to `sourceDeleted: true`, preserving the original `document_name`, `snippet`, `citation_number`, and `section_title` in historical chat sessions without dangling foreign keys.
  6. **Role Permissions & Tenant Isolation**:
     - Viewers are forbidden (403) from uploading versions, activating versions, re-indexing, or deleting documents.
     - Members and Admins can upload versions, re-index, and activate versions.
     - Admins only can delete documents.
     - Cross-tenant requests return 404 (`DOCUMENT_NOT_FOUND`) to prevent resource enumeration.
- **Consequences**:
  - Full version audit trail and rollback capabilities.
  - Zero duplicate chunks during re-indexing retries.
  - Historical chat logs remain readable and citeable even after source documents are updated or pruned.

---

## 2026-10-27 — Decision 010: BullMQ, Redis, Background Workers, Bounded Retries, and Idempotency

- **Status**: Accepted
- **Context**: In Phase 10, DevDocs AI moves long-running ingestion and re-indexing operations out of HTTP request-response cycles into an asynchronous, resilient background worker architecture. Synchronous ingestion blocks HTTP server event loops, risks client socket timeouts on large documents, and lacks bounded exponential retry mechanics. The system requires:
  1. Asynchronous execution with immediate HTTP `202 Accepted` returning a durable `jobId`.
  2. Redis queue coordination via BullMQ while keeping PostgreSQL as the immutable, authoritative source of truth.
  3. Strict multi-tenant security preventing tenant-context forging through unvalidated queue payloads.
  4. Robust retry classification distinguishing retryable transient errors (429 rate limits, 5xx gateway errors, network timeouts) from permanent terminal failures (400 bad request, 404 not found, parse errors).
  5. Deterministic idempotency avoiding duplicate chunks, duplicate versions, or redundant processing on retries or repeated queue deliveries.
  6. Outbox recovery handling the database-commit vs. Redis-enqueue gap so database jobs are never stranded if Redis is temporarily unreachable.
  7. Backward compatibility preserving synchronous ingestion when async is not requested, maintaining compatibility with existing clients and tests.
- **Decision**:
  1. **BullMQ and Redis Integration**:
     - Adopt BullMQ 6.5+ and ioredis 6.0+ on queue `document-ingestion`.
     - Queue producer (`apps/api/src/services/queue/ingestionQueue.ts`): Enqueues jobs with deterministic BullMQ job IDs matching PostgreSQL `jobId` to guarantee deduplication.
     - Standalone Worker (`apps/api/src/worker.ts`): Executable via `npm run worker` or `npm run dev:worker`, featuring bounded concurrency (`WORKER_CONCURRENCY`, default 5), clean lifecycle logging without sensitive document exposure, and graceful shutdown handling (`SIGINT`/`SIGTERM`) that drains jobs and cleanly closes Redis and PostgreSQL pools.
  2. **PostgreSQL as Authoritative Source of Truth**:
     - BullMQ queue state is ephemeral; PostgreSQL `jobs` table maintains durable status tracking across `queued`, `processing`, `retrying`, `ready`, and `failed`.
     - Unique composite constraint `(organization_id, idempotency_key)` guarantees tenant-scoped idempotency.
     - The background worker reloads authoritative records directly from PostgreSQL; client-supplied queue payloads are verified against authoritative DB rows, preventing tenant forgery attacks.
  3. **HTTP 202 Accepted and Status Polling**:
     - Endpoints `POST /api/documents?async=true`, `POST /:id/versions?async=true`, and `POST /:id/reindex` (with `?async=true`, `Prefer: respond-async`, or `{ async: true }`) return HTTP `202 Accepted` with `{ jobId, status: 'queued', documentId, versionId, message }`.
     - Status inspection endpoint: `GET /api/jobs/:id` enforces server-side authentication and tenant boundary isolation (cross-tenant requests return 404 `JOB_NOT_FOUND`).
  4. **Transient vs. Permanent Failure Classification & Bounded Retries**:
     - `isTransientError`: Identifies HTTP 429 (rate limit), 503/504 gateway errors, `ECONNRESET`, and timeouts as eligible for retry.
     - Exponential backoff with jitter bounded by `INGESTION_MAX_ATTEMPTS` (default 3) and `INGESTION_BACKOFF_MS` (default 1000ms).
     - When retrying, job status transitions to `retrying` with attempt counter and sanitized error summary.
     - Permanent errors (e.g. unparseable documents, missing text) and exhausted retries immediately transition job and version status to `failed` and throw `UnrecoverableError` to halt pointless worker cycling.
  5. **Safe Lease/Heartbeat Ownership, Atomic Chunk Fencing & Conditional Failures (F-01, SEC-10-01, SEC-10-02)**:
     - Database schema adds `locked_by VARCHAR(255)`, `locked_until TIMESTAMPTZ`, and `fencing_token INT NOT NULL DEFAULT 0` via migration `005_add_job_leases.sql`.
     - Atomic conditional updates (`claimJobLease`) claim jobs in `queued`, `retrying`, or expired `processing` (`locked_until < now()`), atomically incrementing `attempts` and `fencing_token`.
     - Active workers maintain a background heartbeat timer (`renewJobLease`) extending `locked_until`.
     - **Database-Enforced Chunk Fencing (SEC-10-02)**: `persistChunksWithEmbeddings` receives `fencingContext` and executes inside `withTransaction`. It locks the `jobs` row using `SELECT ... FOR UPDATE`, strictly validating `status = 'processing'`, `locked_by = workerId`, `fencing_token = fencingToken`, and authoritative `(locked_until > now())`. If invalid, the transaction aborts before deleting or inserting any chunks, marking versions ready, or updating pointers.
     - **Safe Failure Handling (SEC-10-01)**: The worker error handler never unconditionally marks versions `failed`. `releaseJobFailure` validates `locked_by` and `fencing_token` under a `FOR UPDATE` lock. Only if ownership is confirmed does it transition the job and update `document_versions SET status = 'failed' ... WHERE status != 'ready'`, ensuring stale workers cannot overwrite a version another worker marked `ready`.
  6. **Periodic Background Recovery Scanner (F-02 Remediation)**:
     - Worker lifecycle initiates an initial scan at boot and schedules recurring background recovery sweeps (`startPeriodicRecovery`) at a configurable interval (`WORKER_RECOVERY_INTERVAL_MS`, default 30s).
     - Re-entrant guard (`isPeriodicScanning`) prevents overlapping scans within a single worker process.
     - Safe across multiple concurrent worker processes via atomic database-level lease acquisition.
     - Graceful worker shutdown (`SIGINT`/`SIGTERM`) clears timers and awaits in-flight scan completion.
  7. **Scoped Re-index Idempotency with Client Keys & Race-Safe Insertions (F-03, SEC-10-03)**:
     - `POST /api/documents/:id/reindex` supports client-supplied `Idempotency-Key` HTTP header or body property, validated by regex `^[A-Za-z0-9_.:-]+$` (1 to 255 chars).
     - Scopes idempotency keys to `reindex:${doc.id}:${targetVersionId}:${key}`, preserving PostgreSQL composite uniqueness `(organization_id, idempotency_key)`.
     - **Race-Safe Atomic Creation (SEC-10-03)**: `createJob` utilizes `INSERT INTO jobs ... ON CONFLICT (organization_id, idempotency_key) DO NOTHING RETURNING *`. If a row was inserted, it returns `isNew: true`. If a conflict occurred (0 rows returned), it queries the existing row and returns `isNew: false`. Concurrent requests with the same idempotency key resolve deterministically with exactly one request triggering initial queueing.
  8. **Backward Compatibility**:
     - Requests omitting `async=true` / `Prefer: respond-async` continue to process synchronously, returning 201/200, ensuring 100% backward compatibility for existing integration suites.
- **Consequences**:
  - Eliminates HTTP request timeouts for large files.
  - Resilience against third-party LLM/embedding provider rate limits and transient gateway blips.
  - Zero stranded jobs across Redis restarts or network partitions via lease-based recovery and periodic scanner.
  - Strict split-brain safety via database-level transaction fencing tokens: expired workers cannot delete or insert chunks or corrupt document versions.
  - Complete multi-tenant isolation, deterministic status observability, and client-controlled race-safe idempotency.

---

### ADR-011: GitHub Repository and Code Ingestion Architecture

- **Status**: Accepted (Phase 11)
- **Date**: 2026-11-06
- **Context**:
  1. Developers need to ask questions about software codebases alongside markdown, text, and PDF documentation.
  2. Ingesting code repositories presents distinct security and operational challenges:
     - Arbitrary URL fetching vulnerabilities, SSRF, host confusion, and shell injection risks if shelling out to `git clone`.
     - Untrusted repository content (malicious READMEs, prompt injection in comments, binary files, embedded credentials).
     - Scale and resource exhaustion: huge repositories, vendor directories (`node_modules`), build output, minified bundles, lockfiles.
     - Preserving source provenance: line numbers, file paths, programming languages, commit SHAs, and permalinks.
     - Citations must distinguish document citations from code citations without allowing LLMs to fabricate arbitrary URLs.
     - Idempotency and snapshot management: re-importing the same commit should be a no-op; newer commits must produce incremented versions.
- **Decision**:
  1. **Strict GitHub URL Validation & Direct HTTPS REST API Client (No Git Shell-Out)**:
     - URL validation (`apps/api/src/services/github/githubUrlValidator.ts`): Rejects all non-HTTPS schemes, deceptive hostnames (e.g. `github.com.evil.com`), embedded user credentials, alternate ports, local/private IPs, directory traversal, and malformed paths. Only standard public GitHub URLs (`https://github.com/owner/repo`) are accepted.
     - Client strategy (`apps/api/src/services/github/githubClient.ts`): Communicates strictly via GitHub REST API over HTTPS (`api.github.com`). Employs `redirect: 'error'` to prevent redirect hijacking to untrusted third-party hosts. Rejects private repositories explicitly with a clear, safe message. Rate limits (HTTP 429 or `x-ratelimit-remaining: 0`) are mapped to `GitHubRateLimitError` for worker retry with exponential backoff.
  2. **Configurable Resource Limits & Auditable Ignore Policy**:
     - Configurable defaults via environment: `GITHUB_MAX_REPO_BYTES` (50MB), `GITHUB_MAX_FILES` (300), `GITHUB_MAX_FILE_BYTES` (200KB), `GITHUB_REQUEST_TIMEOUT_MS` (15s).
     - Multi-layer exclusion policy (`apps/api/src/services/github/githubPolicy.ts`):
       - Binary file extensions (`.png`, `.exe`, `.wasm`, `.zip`, `.pdf`, `.dylib`, etc.) and runtime null-byte (`\0`) detection.
       - Vendor and dependency directories (`node_modules/`, `vendor/`, `.pnpm/`, `Pods/`).
       - Generated assets, build artifacts, and caches (`dist/`, `build/`, `.next/`, `target/`).
       - Lockfiles (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `cargo.lock`).
       - Credential and secret pattern detection (`BEGIN PRIVATE KEY`, AWS keys, GitHub PATs `ghp_...`, OpenAI keys `sk-...`).
       - Path normalization via `path.posix.normalize` with directory traversal protection.
  3. **Deterministic Line-Based Code Chunking**:
     - Module: `apps/api/src/services/github/codeChunker.ts`.
     - Splits code files on logical line boundaries (preferring blank lines or block ends) up to `maxChunkSizeChars` (default 800) with `chunkOverlapChars` (default 120).
     - Retains exact 1-indexed `lineStart` and `lineEnd` metadata, `filePath`, programming language (via extension mapping), `repoOwner`, `repoName`, `repoRef`, and `commitSha`.
  4. **Integration with BullMQ Background Processing, Fencing, and Idempotency**:
     - `POST /api/github/import` requires authentication and Member+ organization membership (`hasMinimumRole(role, 'member')`).
     - Atomically finds or creates logical document record (`source_type = 'github'`) and document version.
     - Background worker executes `processRepoImportJob` with distributed lease claiming and transaction fencing. Chunks and embeddings are persisted via `persistChunksWithEmbeddings`.
     - Idempotency: re-importing the same commit SHA detects the existing ready version and returns the existing job/version without duplicate chunk persistence. Importing a newer commit SHA increments the version number, processes chunks, and activates the new version monotonically.
  5. **Grounded RAG Integration & Dual Citations**:
     - Database migration `006_add_citation_metadata.sql` adds `metadata JSONB NOT NULL DEFAULT '{}'::jsonb` to `citations`.
     - Citation validator (`apps/api/src/services/chat/citationValidator.ts`) identifies code chunks (`sourceType: 'code'`), extracting `repoOwner`, `repoName`, `repoRef`, `commitSha`, `filePath`, and line ranges.
     - For public repositories, generates deterministic `githubUrl` permalinks (`https://github.com/owner/repo/blob/sha/path#L1-L10`) and internal safe source viewer links (`sourceUrl: /api/github/repos/:id/source?filePath=...`).
     - Strict protection against hallucinated URLs: LLM-generated URLs in model responses are never trusted or emitted as citations.
  6. **Safe Source Viewer Endpoint & Cross-Tenant Security**:
     - `GET /api/github/repos/:id/source` accepts `filePath` and optional `versionId`.
     - Reconstructs file lines from indexed chunks for authorized organization members only.
     - Strict tenant boundary: cross-tenant access returns 404 (`REPO_NOT_FOUND`).
- **Consequences**:
  - Secure, controlled ingestion of public GitHub codebases without shelling out to Git or exposing host environments.
  - Unified search, chat, and retrieval experience across both text documentation and code repositories.
  - High-fidelity source grounding with exact file paths, line ranges, and GitHub permalinks.
  - Zero leakage of tokens, credentials, or internal file paths in errors, logs, or API payloads.


## Frontend session and workspace boundaries

The React workspace uses the existing Fastify bearer-token API. It keeps the token in React memory and clears it on logout, expiry, or an authenticated 401. Refreshing the tab requires signing in again. The API client omits cookies, so cross-site form submissions lack the bearer credential. JavaScript executing in the app origin can act as the user, which makes text-only rendering of untrusted document output and avoiding third-party scripts important.

Each workspace selection mounts a fresh tenant-specific view. Read requests are aborted when the view changes, and completed responses are ignored after abort. Uploads and imports use the existing asynchronous routes. Status follows the persistent job endpoint while the open detail page also refreshes document versions. Member and Admin actions reflect the server roles. Fastify independently authorizes every operation.

## Answer feedback and analytics

One authenticated user can keep one rating and an optional note on each assistant message the user is authorized to read. A database uniqueness constraint makes concurrent upserts converge on one record. Existing duplicates are reduced to the latest rating by migration 007. The chat history includes only the requesting user's rating.

The analytics endpoint requires an Admin in the selected organization. The library is a current-version snapshot. Activity windows cover jobs by creation time, recorded chat retrieval runs by creation time, and current feedback by last meaningful change. A retried job has more than one recorded attempt. Retrieval averages use recorded samples and the dashboard omits standalone search request counts because those calls do not persist retrieval runs. Aggregate responses omit source text, search terms, chat content, feedback notes, and raw job errors.

## Durable chat finalization

Migration 008 binds a client request UUID to the authenticated user, session and normalized request fingerprint. PostgreSQL grants a finite processing claim with a monotonically increasing attempt. Provider calls run outside transaction locks. The final transaction rechecks access and attempt ownership before persisting both messages, retrieval results and citations. A successful replay reads the original messages and current citation tombstones. This keeps a retry safe after an interrupted response or failed generation and avoids storing a second source snapshot in the reservation record.

## Queue degradation and production releases

PostgreSQL is the authoritative outbox for ingestion. The API uses a separate, bounded Redis producer connection. The worker uses a retrying consumer connection. This lets the API accept a durable job while Redis is unreachable, and recovery dispatches it when connectivity returns. API readiness reports PostgreSQL failure as unavailable and Redis failure as degraded.

A one-shot container applies migrations before API and worker startup. The migration runner holds a session advisory lock across its sequence. Application images share one backend runtime and use a separate non-root Nginx runtime for the compiled frontend and same-origin API proxy. The external hosting guide also supports a static frontend with an explicit API origin.
