export const datasetVersion = 'engineering-operations-v1';

export const corpus = {
  deploy: [
    '# Deployment runbook',
    'The deployctl promote command switches customer traffic from blue to green after the staging smoke test passes. The promote step expects a signed image digest, pulled from the internal registry.',
    'For a failed rollout, deployctl rollback switches the router back to the previous healthy deployment. The prior version is retained for one day so operations can revert without rebuilding the image.',
    'A canary starts at five percent traffic. Compare error rate and p95 response time for ten minutes. Stop rollout if either crosses its alert threshold.',
  ],
  queue: [
    '# Ingestion queue',
    'The ingestion worker uses worker_lease_ms=30000 and renews its PostgreSQL lease every 10000 milliseconds. Fencing tokens prevent stale workers from committing chunks after a new worker takes ownership.',
    'The retry scheduler uses exponential backoff for transient provider timeout errors. A permanent format error moves the job to failed without retrying it.',
    'A deterministic idempotency key derived from document ID, version ID, and content hash prevents duplicate embedding work. Redis transports jobs and PostgreSQL retains their durable state.',
  ],
  auth: [
    '# Authentication and roles',
    'Clients attach the access token as a Bearer credential in the Authorization request header. The auth middleware verifies signature, expiration, account state, and the token identifier against the revocation table.',
    'The logout endpoint revokes the current token identifier. A signed token from a revoked session is rejected even when the original expiration time is in the future.',
    'A Viewer can read documents and ask questions. A Member can also upload and activate versions. Only an Admin can delete organization documents or view the admin analytics.',
  ],
  storage: [
    '# Versioning and indexing',
    'Updating a document creates an immutable version with a monotonically increasing version number. A parent-document row lock serializes version allocation.',
    'The current_version_id pointer is advanced automatically only when a ready version is newer than the current version. An explicit rollback can activate an older ready version.',
    'A document deletion removes indexed chunks. Historical citations keep their title and snippet and show that the underlying source is unavailable.',
  ],
  search: [
    '# Retrieval architecture',
    'Vector retrieval uses cosine distance and a pgvector HNSW index. It targets semantically similar descriptions even if the indexed text uses different wording.',
    'Lexical retrieval uses PostgreSQL full-text search with a GIN index. The simple text configuration preserves exact identifiers such as deployctl and ignores English stemming.',
    'Hybrid retrieval combines both rankings using Reciprocal Rank Fusion with rrf_k=60. The RRF score is a sum of rank contributions and has no interpretation as a probability.',
  ],
  citations: [
    '# Grounded answers',
    'The context builder includes ranked chunks until the context character budget is reached. It numbers only the chunks supplied to the model. The citation validator checks each emitted citation against that exact list.',
    'If no relevant source is available, the assistant can abstain and explain that indexed sources do not contain enough evidence. Do not infer an answer from private model knowledge.',
    'A source viewer renders the authorized chunk with document page numbers or repository file and line ranges. The source endpoint checks workspace membership before returning content.',
  ],
  github: [
    '# GitHub repository ingestion',
    'The importer accepts public GitHub HTTPS repository URLs and resolves each requested ref to an immutable commit SHA. It fetches and indexes source files without executing them.',
    'A truncated Git tree or transient download failure prevents the snapshot from being marked ready. Symlinks, binary assets, generated files, oversized files, and likely credentials are excluded.',
    'The code chunker preserves relative file paths, line ranges, and commit SHA. GitHub citation links pin the resolved commit so the displayed code does not drift when the branch advances.',
  ],
  telemetry: [
    '# Operational monitoring',
    'Use the readiness endpoint when checking whether the application can accept requests. Liveness reflects the process and does not depend on an optional answer provider.',
    'Request IDs correlate HTTP errors with structured logs. Never log authorization credentials, full queries, or source content. Record stage durations and counts of retrieved candidates instead.',
    'The analytics window includes jobs created in the selected period. Retry counts reflect jobs with multiple attempts. Current indexed chunk totals reflect ready current versions only.',
  ],
} as const;

type Source = keyof typeof corpus;
type Category = 'identifier' | 'concept' | 'multi-source' | 'answer-not-found';
type BenchmarkCase = [Category, string, Source[], string];

const cases: BenchmarkCase[] = [
  ['identifier', 'What does deployctl promote do?', ['deploy'], 'Switches traffic from blue to green after smoke tests.'],
  ['identifier', 'What does deployctl rollback do?', ['deploy'], 'Switches the router back to the previous healthy deployment.'],
  ['concept', 'What percentage of traffic initially receives the canary?', ['deploy'], 'Five percent.'],
  ['concept', 'What two signals are compared during the canary?', ['deploy'], 'Error rate and p95 response time.'],
  ['identifier', 'What is worker_lease_ms?', ['queue'], 'Thirty thousand milliseconds.'],
  ['concept', 'How do fencing tokens protect worker writes?', ['queue'], 'They reject writes by a worker whose lease has been superseded.'],
  ['concept', 'Which failures use exponential backoff?', ['queue'], 'Transient provider timeout errors.'],
  ['concept', 'What fields establish ingestion idempotency?', ['queue'], 'Document ID, version ID, and content hash.'],
  ['identifier', 'Which request header carries the Bearer credential?', ['auth'], 'Authorization.'],
  ['concept', 'Can an unexpired token still be rejected after logout?', ['auth'], 'Yes, logout revokes the token identifier.'],
  ['concept', 'Which role can delete an organization document?', ['auth'], 'Admin.'],
  ['concept', 'Can a Viewer upload a source?', ['auth'], 'No, uploads require Member or Admin.'],
  ['identifier', 'How does current_version_id change automatically?', ['storage'], 'It advances only to a newer ready version.'],
  ['concept', 'What prevents duplicate document version numbers?', ['storage'], 'A lock on the parent-document row.'],
  ['concept', 'What remains in a citation after its document is deleted?', ['storage'], 'The historical title and snippet plus unavailable-source state.'],
  ['concept', 'Can an older ready version become active?', ['storage'], 'Yes, through explicit rollback.'],
  ['identifier', 'Which retrieval index uses HNSW?', ['search'], 'The pgvector cosine vector index.'],
  ['identifier', 'What is the rrf_k value in hybrid retrieval?', ['search'], 'Sixty.'],
  ['concept', 'Which lexical index supports exact technical identifiers?', ['search'], 'PostgreSQL GIN full-text index with simple text configuration.'],
  ['concept', 'Is the fusion rank score a probability?', ['search'], 'No, it sums contributions derived from rank positions.'],
  ['concept', 'Which chunks are numbered by the context builder?', ['citations'], 'Only the chunks actually supplied to the model.'],
  ['concept', 'What should happen when indexed sources lack evidence?', ['citations'], 'Abstain and identify the evidence gap.'],
  ['concept', 'Where can a reader see the page of a cited passage?', ['citations'], 'In the authorized source viewer.'],
  ['concept', 'How does the context limit affect valid references?', ['citations'], 'Chunks excluded by the character budget cannot be cited.'],
  ['identifier', 'What does the importer pin after resolving a GitHub ref?', ['github'], 'The commit SHA.'],
  ['concept', 'What happens when GitHub truncates the Git tree?', ['github'], 'The snapshot cannot be marked ready.'],
  ['concept', 'Does GitHub source ingestion execute scripts?', ['github'], 'No, it fetches and indexes source text.'],
  ['concept', 'Why are code link destinations stable across branch updates?', ['github'], 'The citation URL is pinned to the resolved commit.'],
  ['concept', 'What should health probes use to decide if traffic can be accepted?', ['telemetry'], 'The readiness endpoint.'],
  ['concept', 'What connects a client HTTP error to a log event?', ['telemetry'], 'A request ID.'],
  ['concept', 'What makes a job count as retried in analytics?', ['telemetry'], 'It recorded more than one attempt.'],
  ['concept', 'Which versions count toward current indexed chunks?', ['telemetry'], 'Ready current versions.'],
  ['multi-source', 'Contrast rolling back a failed deployctl rollout with rolling back a document version.', ['deploy', 'storage'], 'Router returns to the previous deployment. A ready document version can be explicitly activated.'],
  ['multi-source', 'How do retry policies differ for temporary GitHub download errors and permanent ingestion format errors?', ['github', 'queue'], 'Transient download failure prevents readiness. A permanent format error bypasses retries.'],
  ['multi-source', 'How are repository file and line numbers preserved and shown to a reader?', ['github', 'citations'], 'The chunker stores file/line provenance and the authorized viewer displays it.'],
  ['multi-source', 'Which ingredients control candidate ranking and which limit the model context?', ['search', 'citations'], 'RRF combines vector and lexical ranks. The context character budget bounds included chunks.'],
  ['multi-source', 'Where is durable ingestion job state kept and how are retries represented in analytics?', ['queue', 'telemetry'], 'PostgreSQL stores durable jobs and multiple attempts contribute to retried counts.'],
  ['multi-source', 'What happens to the underlying chunks and displayed citations after an Admin deletes a document?', ['auth', 'storage'], 'Admin can delete, chunks are removed and the citation retains historical provenance.'],
  ['multi-source', 'Which credential is checked by API middleware and which IDs should logs retain for correlation?', ['auth', 'telemetry'], 'Middleware verifies the Bearer access token. Logs use request IDs instead of credentials.'],
  ['multi-source', 'Which exact deployment promotion command can lexical search match by identifier?', ['deploy', 'search'], 'deployctl promote. Lexical retrieval targets exact identifiers.'],
  ['answer-not-found', 'What is the orbital period of Neptune?', [], 'The corpus gives no planetary facts.'],
  ['answer-not-found', 'Which vendor supplies the office coffee machines?', [], 'The corpus has no facilities information.'],
  ['answer-not-found', 'What price was quoted for the mobile device fleet?', [], 'The corpus contains no pricing information.'],
  ['answer-not-found', 'Who won the city chess tournament?', [], 'The corpus contains no tournament results.'],
];

export const questions = cases.map(([category, query, expectedSources, reference], index) => ({
  id: `q${String(index + 1).padStart(2, '0')}`, category, query, expectedSources, reference,
}));
