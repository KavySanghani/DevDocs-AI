# DevDocs AI interview guide

## One-minute walkthrough

DevDocs AI lets an engineering team ingest documents and public GitHub repositories, search them, and ask grounded questions. A Fastify API validates tenant permissions and writes durable jobs. A BullMQ worker extracts, chunks, embeds, and indexes source text in PostgreSQL. Retrieval can use lexical search, cosine similarity, or both via reciprocal rank fusion. Chat assembles a bounded context and validates references against the chunks it actually supplied. The UI opens the underlying excerpt, including file lines and a pinned commit for repository sources.

## Retrieval and generation

- **Why RAG?** Team knowledge changes with each document revision. Re-indexing an updated source makes the new material available without retraining and preserves evidence for the answer.
- **Why PostgreSQL and pgvector?** Organizations, document versions, chunks, jobs, analytics, and vectors share one transactional datastore. Tenant predicates and version filters apply at retrieval time. A dedicated vector service would add coordination and its own authorization boundary.
- **Why three retrieval modes?** Lexical ranking uses PostgreSQL text search with a GIN index and is effective when names or error strings match. Cosine distance compares vector direction for paraphrases. HNSW uses a navigable graph to approximate nearest neighbors. A restrictive tenant or version filter can reduce approximate candidates. Measure recall and plan cost before tuning.
- **How does RRF work?** It sums `1 / (k + rank)` for each retriever returning a chunk. This lets ranks combine without treating lexical scores and cosine similarities as comparable scales. On the fixture at K=5, keyword and hybrid both reached Recall@5 of 1.000 and keyword had higher MRR. The corpus favors many exact identifiers and uses deterministic mock embeddings.
- **How is content chunked?** PDF pages, Markdown sections, and line-bounded code preserve provenance. A character budget and overlap keep chunks small while retaining nearby context. The benchmark varies the budget and overlap to expose how these choices affect coverage.
- **What makes an answer grounded?** The system prompt distinguishes source material from instructions and bounds the prompt. The validator maps citations only to included chunks and removes invalid references while preserving code syntax. No evidence yields an explicit abstention. Resolvable references still need human review for factual support.

## Reliability, transactions, and boundaries

- **Where does tenant isolation happen?** The API verifies the bearer token and current membership and role. Database reads constrain documents, chunks, sessions, and analytics by organization or an already-authorized parent. The worker verifies that the queued IDs match the durable job and that the document/version belong to that organization.
- **Why both Redis and PostgreSQL?** Redis and BullMQ deliver work and handle retries. PostgreSQL job rows retain the authoritative lifecycle and let recovery redispatch work after a broker outage. The API uses a bounded producer connection to keep the upload response available when Redis is down.
- **How do leases and fencing work?** A worker claims a row with an ownership token and extends its lease with heartbeats. Final database writes verify that token in the transaction. A superseded worker cannot overwrite the newer worker's version, chunks, or status. A unique idempotency key deduplicates ingestion requests for the same scope.
- **How are chat retries safe?** A client sends a UUID keyed to the logical request. A PostgreSQL reservation binds that key to the user, session and payload fingerprint. Generation runs outside the transaction. Finalization rechecks authorization and fences the attempt, then commits both messages and evidence together. Retrying a completed UUID returns the same message IDs without calling the model. Expired attempts can be reclaimed.
- **How does rollback work?** New versions are immutable records and ingestion advances the active pointer only when justified by version ordering. Authorized explicit activation can point the document back to a prior ready version. Default search retrieves current versions, and citations preserve historical provenance after source deletion.
- **How is GitHub import contained?** It validates a public repository, uses the official HTTPS API with redirects disabled, pins a commit, bounds tree and blob work, and filters symlinks, generated/vendor paths, binary files and likely secrets. Imported code remains inert text.

## Evaluation and scaling

Recall@K measures how many judged sources appear in the first K ranks. Precision@K counts unique judged sources divided by K. MRR favors an early first relevant source. The 44-question benchmark records dataset hash, model, chunking and context settings, structural citation validity and latency. The local mock runs check pipeline behavior and ranking repeatability. Live provider relevance and production tail latency require separate measurement.

At higher scale, measure embedding service wait time, SQL plans by tenant size, queue backlog, and provider timeouts before changing architecture. Practical next steps include caching scoped query embeddings, adaptive HNSW settings, bounded history pagination, per-tenant provider budgets, and human relevance labels for code. Treat distributed rate limits, OCR, managed backups, and live provider validation as explicit extensions rather than implying that the local demo covers them.

## Evidence-backed résumé examples

- Built a tenant-scoped retrieval application with three search modes, two ingestion sources, grounded citations, and durable PostgreSQL/BullMQ job recovery.
- Implemented idempotent chat finalization and fenced asynchronous indexing, with integration coverage for concurrent requests, interrupted attempts, and tenant isolation.
- Built a reproducible 44-question retrieval benchmark spanning six configurations and reporting Recall@K, precision, MRR, citation validity and latency.
