# API and data model

## Job and chat flow

```mermaid
sequenceDiagram
    participant UI as Browser
    participant API as Fastify
    participant DB as PostgreSQL
    participant W as BullMQ worker
    participant LLM as Generation provider
    UI->>API: Upload file
    API->>DB: Document version and durable job
    API-->>UI: 202 and job ID
    W->>DB: Claim, index and finalize with fencing
    UI->>API: Ask with request UUID
    API->>DB: Reserve logical turn and retrieve chunks
    API->>LLM: Bounded context and question
    API->>DB: Recheck access, fence and commit messages and citations
    API-->>UI: Grounded answer and source references
```

| API | Role and behavior |
| --- | --- |
| `POST /api/auth/register`, `/login`, `/logout` | Issue or revoke bearer tokens. `GET /api/auth/me` identifies the authenticated user. |
| `GET/POST /api/organizations`, member routes | List memberships, create organizations, and manage roles as Admin. |
| `/api/documents`, `/:id/versions`, `/:id/diff`, `/:id/reindex` | Member and Admin ingestion and version mutations. Read views are available to workspace members. Delete requires Admin. |
| `POST /api/github/import` | Member or Admin imports a public repository. API pins a ref to a commit and returns a durable job. |
| `GET /api/jobs/:id` | Tenant-scoped processing status, attempts and failure information. |
| `POST /api/organizations/:orgId/search` | Query vector, keyword or hybrid retrieval under explicit membership. |
| `/api/chat/sessions`, `POST /api/chat/sessions/:id/messages` | Scoped conversation history and durable, idempotent turns. A repeated request ID with different input returns 409. |
| `GET /api/chat/sources/:chunkId` | Authorized current or historical source excerpt. Deleted chunks return unavailable. |
| `POST /api/messages/:id/feedback` | Save or update the caller's rating on accessible assistant messages. |
| `GET /api/organizations/:orgId/analytics` | Bounded aggregate metrics for Admins. |

## Persistent relationships

- **Users and membership** — User accounts store password hashes. Organization membership maps users to Admin, Member or Viewer. Revoked token identifiers are checked on authenticated calls.
- **Sources** — Organizations own documents and document versions. Documents name an active ready version. Chunks belong to versions and carry document, page, section or code provenance. A stored full-text vector and pgvector embedding provide the lexical and cosine indexes.
- **Durable work** — PostgreSQL jobs hold organization, idempotency key, status, attempts and lease/fencing information. Redis holds delivery jobs while PostgreSQL retains durable state.
- **Answers** — Chat sessions own messages. Turn requests coordinate retries by user, session and UUID. Retrieval runs store configuration, timings and candidate results, including context inclusion. Citations link answers to source metadata and chunks. Feedback records are unique per user and answer.

Migrations 001–006 establish the base schema, token revocation, citations and job leases. Migration 007 adds feedback uniqueness and activity indexes. Migration 008 adds durable turn requests. The migration runner applies pending migrations in order and holds an advisory lock across release operations.

Deleting a document cascades through its versions and chunks. Historical citations retain recorded names and snippets and mark their source unavailable. Chat turns, feedback and retrieval records persist with conversation/account data. The deployment operator controls database backups and log retention. See the [architecture decisions](decisions.md) for module trade-offs.
