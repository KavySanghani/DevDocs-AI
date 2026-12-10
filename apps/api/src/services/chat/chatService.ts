import { elapsed, event } from '../../config/telemetry.js';
import { query, withTransaction } from '@devdocs/db';
import { createHash, randomUUID } from 'node:crypto';
import type {
  AnswerFeedback,
  ChatMessageResponse,
  ChatMessageTurnResponse,
  ChatSessionDetailResponse,
  ChatSessionListResponse,
  ChatSessionResponse,
  ChunkSourceResponse,
  CitationResponse,
  RetrievalMode,
} from '@devdocs/shared';
import { getEnv } from '../../config/env.js';
import type { EmbeddingProvider } from '../ingestion/types.js';
import { createLLMProvider } from '../generation/groqProvider.js';
import type { LLMProvider } from '../generation/types.js';
import { getOrganizationMember } from '../organizationService.js';
import { searchHybridChunks } from '../retrieval/hybridSearch.js';
import { buildChatPrompt } from './chatPromptBuilder.js';
import { validateAndSanitizeCitations } from './citationValidator.js';
import { rewriteQueryForChat } from './queryRewriter.js';

export class ChatError extends Error {
  constructor(
    message: string,
    public readonly code: string = 'CHAT_ERROR',
    public readonly statusCode: number = 400
  ) {
    super(message);
    this.name = 'ChatError';
  }
}

export interface ChatServiceOptions {
  embeddingProvider?: EmbeddingProvider | undefined;
  llmProvider?: LLMProvider | undefined;
}

interface ChatSessionRow {
  id: string;
  organization_id: string;
  user_id: string | null;
  title: string;
  created_at: Date;
  updated_at: Date;
}

interface MessageRow {
  id: string;
  session_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  retrieval_run_id: string | null;
  insufficient_evidence?: boolean | null;
  feedback?: AnswerFeedback | null;
  created_at: Date;
}

interface CitationRow {
  id: string;
  message_id: string;
  chunk_id: string | null;
  citation_number: number;
  document_id: string | null;
  document_name: string;
  page_number: number | null;
  section_title: string | null;
  file_path: string | null;
  line_start: number | null;
  line_end: number | null;
  snippet: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: Date;
}

/**
 * Creates a new chat session scoped to an authorized organization.
 */
export async function createChatSession(params: {
  organizationId: string;
  userId: string;
  title?: string | undefined;
}): Promise<ChatSessionResponse> {
  const member = await getOrganizationMember(params.organizationId, params.userId);
  if (!member) {
    throw new ChatError('Forbidden: Not a member of this organization', 'FORBIDDEN', 403);
  }

  const title = params.title?.trim() || 'New Conversation';

  const res = await query<ChatSessionRow>(
    `INSERT INTO chat_sessions (organization_id, user_id, title)
     VALUES ($1, $2, $3)
     RETURNING id, organization_id, user_id, title, created_at, updated_at`,
    [params.organizationId, params.userId, title]
  );

  const row = res.rows[0]!;
  return {
    id: row.id,
    organizationId: row.organization_id,
    userId: row.user_id,
    title: row.title,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * Lists the authenticated user's chat sessions in a specified organization.
 */
export async function listChatSessions(params: {
  organizationId: string;
  userId: string;
  page?: number | undefined;
  limit?: number | undefined;
}): Promise<ChatSessionListResponse> {
  const member = await getOrganizationMember(params.organizationId, params.userId);
  if (!member) {
    throw new ChatError('Forbidden: Not a member of this organization', 'FORBIDDEN', 403);
  }

  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(100, Math.max(1, params.limit ?? 20));
  const offset = (page - 1) * limit;

  const countRes = await query<{ count: string }>(
    `SELECT count(*) FROM chat_sessions
     WHERE organization_id = $1 AND user_id = $2`,
    [params.organizationId, params.userId]
  );
  const total = parseInt(countRes.rows[0]?.count ?? '0', 10);

  const sessionsRes = await query<ChatSessionRow>(
    `SELECT id, organization_id, user_id, title, created_at, updated_at
     FROM chat_sessions
     WHERE organization_id = $1 AND user_id = $2
     ORDER BY updated_at DESC
     LIMIT $3 OFFSET $4`,
    [params.organizationId, params.userId, limit, offset]
  );

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return {
    sessions: sessionsRes.rows.map((row) => ({
      id: row.id,
      organizationId: row.organization_id,
      userId: row.user_id,
      title: row.title,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    })),
    total,
    page,
    limit,
    totalPages,
  };
}

/**
 * Retrieves a chat session by ID, including its conversation messages and citations.
 * Enforces tenant boundary and user ownership/membership.
 */
async function authorizedChatSession(sessionId: string, userId: string, organizationId?: string) {
  const sessionRes = await query<ChatSessionRow>(
    `SELECT id, organization_id, user_id, title, created_at, updated_at
     FROM chat_sessions
     WHERE id = $1`,
    [sessionId]
  );

  if (sessionRes.rows.length === 0) {
    throw new ChatError('Chat session not found', 'NOT_FOUND', 404);
  }

  const session = sessionRes.rows[0]!;

  // Optional orgId check if provided
  if (organizationId && session.organization_id !== organizationId) {
    throw new ChatError('Chat session not found in this organization', 'NOT_FOUND', 404);
  }

  // Tenant authorization: user must be member of organization
  const member = await getOrganizationMember(session.organization_id, userId);
  if (!member) {
    throw new ChatError('Chat session not found', 'NOT_FOUND', 404);
  }

  // Session ownership check: user must own session or be admin
  if (session.user_id && session.user_id !== userId && member.role !== 'admin') {
    throw new ChatError('Chat session not found', 'NOT_FOUND', 404);
  }

  return session;
}

export async function getChatSession(
  sessionId: string,
  userId: string,
  organizationId?: string,
  selectedMessageIds?: string[],
): Promise<ChatSessionDetailResponse> {
  const session = await authorizedChatSession(sessionId, userId, organizationId);
  // Fetch conversation messages
  const msgRes = await query<MessageRow>(
    `SELECT m.id, m.session_id, m.role, m.content, m.retrieval_run_id, m.created_at,
            (r.configuration->'insufficientEvidence' = 'true'::jsonb) AS insufficient_evidence,
            CASE WHEN f.id IS NOT NULL THEN json_build_object('rating', f.rating, 'note', f.note) END AS feedback
     FROM messages m
     LEFT JOIN retrieval_runs r ON r.id = m.retrieval_run_id
     LEFT JOIN feedback f ON f.message_id = m.id AND f.user_id = $2
     WHERE m.session_id = $1 AND ($3::uuid[] IS NULL OR m.id = ANY($3))
     ORDER BY m.created_at ASC, m.id ASC`,
    [sessionId, userId, selectedMessageIds ?? null]
  );

  // Fetch citations for all messages in this session
  const messageIds = msgRes.rows.map((m) => m.id);
  const citationsByMessageId = new Map<string, CitationResponse[]>();

  if (messageIds.length > 0) {
    const citeRes = await query<CitationRow>(
      `SELECT id, message_id, chunk_id, citation_number, document_id, document_name,
              page_number, section_title, file_path, line_start, line_end, snippet, metadata, created_at
       FROM citations
       WHERE message_id = ANY($1::uuid[])
       ORDER BY citation_number ASC`,
      [messageIds]
    );

    for (const c of citeRes.rows) {
      const sourceDeleted = !c.chunk_id || !c.document_id;
      const meta = (c.metadata ?? {}) as Record<string, unknown>;
      const list = citationsByMessageId.get(c.message_id) ?? [];
      list.push({
        id: c.id,
        citationNumber: c.citation_number,
        chunkId: c.chunk_id ?? undefined,
        documentId: c.document_id ?? undefined,
        documentName: c.document_name,
        pageNumber: c.page_number,
        sectionTitle: c.section_title,
        filePath: c.file_path,
        lineStart: c.line_start,
        lineEnd: c.line_end,
        snippet: c.snippet,
        sourceDeleted: sourceDeleted ? true : undefined,
        sourceType: (meta.sourceType as 'document' | 'code') ?? undefined,
        repoOwner: typeof meta.repoOwner === 'string' ? meta.repoOwner : undefined,
        repoName: typeof meta.repoName === 'string' ? meta.repoName : undefined,
        repoRef: typeof meta.repoRef === 'string' ? meta.repoRef : undefined,
        commitSha: typeof meta.commitSha === 'string' ? meta.commitSha : undefined,
        githubUrl: typeof meta.githubUrl === 'string' ? meta.githubUrl : undefined,
        sourceUrl: typeof meta.sourceUrl === 'string' ? meta.sourceUrl : undefined,
        metadata: meta,
      });
      citationsByMessageId.set(c.message_id, list);
    }
  }

  const messages: ChatMessageResponse[] = msgRes.rows.map((m) => ({
    id: m.id,
    sessionId: m.session_id,
    role: m.role,
    content: m.content,
    retrievalRunId: m.retrieval_run_id,
    ...(m.insufficient_evidence == null ? {} : { insufficientEvidence: m.insufficient_evidence }),
    ...(m.feedback ? { feedback: m.feedback } : {}),
    citations: citationsByMessageId.get(m.id) || [],
    createdAt: m.created_at.toISOString(),
  }));

  return {
    session: {
      id: session.id,
      organizationId: session.organization_id,
      userId: session.user_id,
      title: session.title,
      createdAt: session.created_at.toISOString(),
      updatedAt: session.updated_at.toISOString(),
    },
    messages,
  };
}

type TurnDiagnostics = {
  retriever: RetrievalMode;
  candidateCount: number;
  topK: number;
  insufficientEvidence: boolean;
  latency: ChatMessageTurnResponse['latency'];
};

interface TurnRequestRow {
  fingerprint: string;
  status: 'processing' | 'failed' | 'ready';
  attempt: number;
  user_message_id: string | null;
  assistant_message_id: string | null;
  diagnostics: TurnDiagnostics | null;
}

export async function postChatMessage(
  params: {
    sessionId: string;
    userId: string;
    requestId?: string | undefined;
    content: string;
    mode?: RetrievalMode | undefined;
    topK?: number | undefined;
    documentId?: string | undefined;
    maxContextChars?: number | undefined;
  },
  options: ChatServiceOptions = {}
): Promise<ChatMessageTurnResponse> {
  const started = performance.now();
  const env = getEnv();
  const content = params.content.trim();
  if (!content) throw new ChatError('Message content must not be empty', 'VALIDATION_ERROR', 400);

  const session = await authorizedChatSession(params.sessionId, params.userId);
  const requestId = params.requestId ?? randomUUID();
  const mode = params.mode ?? 'hybrid';
  const topK = Math.min(env.RAG_MAX_TOP_K, Math.max(1, params.topK ?? 5));
  const maxContextChars = params.maxContextChars ?? env.RAG_MAX_CONTEXT_CHARS;
  const key = [session.id, params.userId, requestId];
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([content, params.mode ?? null, params.topK ?? null, params.documentId ?? null, params.maxContextChars ?? null]))
    .digest('hex');
  const reservation = await query<{ attempt: number }>(
    `INSERT INTO chat_turn_requests (session_id, user_id, request_id, fingerprint, status, lease_until)
     VALUES ($1, $2, $3, $4, 'processing', clock_timestamp() + interval '5 minutes')
     ON CONFLICT (session_id, user_id, request_id) DO UPDATE
     SET status = 'processing', attempt = chat_turn_requests.attempt + 1, lease_until = EXCLUDED.lease_until
     WHERE chat_turn_requests.fingerprint = EXCLUDED.fingerprint
       AND (chat_turn_requests.status = 'failed'
         OR (chat_turn_requests.status = 'processing' AND chat_turn_requests.lease_until <= clock_timestamp()))
     RETURNING attempt`,
    [...key, fingerprint],
  );
  const attempt = reservation.rows[0]?.attempt;
  if (attempt === undefined) {
    const existing = (await query<TurnRequestRow>(
      `SELECT fingerprint, status, attempt, user_message_id, assistant_message_id, diagnostics
       FROM chat_turn_requests WHERE session_id = $1 AND user_id = $2 AND request_id = $3`,
      key,
    )).rows[0];
    if (!existing || existing.fingerprint !== fingerprint) {
      throw new ChatError('This request ID was already used for a different question or settings.', 'CHAT_REQUEST_CONFLICT', 409);
    }
    if (existing.status !== 'ready' || !existing.user_message_id || !existing.assistant_message_id || !existing.diagnostics) {
      throw new ChatError('This question is already processing or ready to retry. Retry with the same request ID.', 'CHAT_REQUEST_PENDING', 409);
    }
    const history = await getChatSession(session.id, params.userId, session.organization_id,
      [existing.user_message_id, existing.assistant_message_id]);
    const userMessage = history.messages.find((message) => message.id === existing.user_message_id);
    const assistantMessage = history.messages.find((message) => message.id === existing.assistant_message_id);
    if (!userMessage || !assistantMessage) throw new ChatError('Chat turn unavailable', 'NOT_FOUND', 404);
    return turnResponse(userMessage, assistantMessage, existing.diagnostics, []);
  }

  try {
    const history = await query<MessageRow>(
      `SELECT id, session_id, role, content, retrieval_run_id, created_at FROM messages
       WHERE session_id = $1 ORDER BY created_at DESC, id DESC LIMIT 4`,
      [session.id],
    );
    const llmProvider = options.llmProvider ?? createLLMProvider(env);
    const rewriteStarted = performance.now();
    const rewrittenQuery = await rewriteQueryForChat({
      currentQuery: content, history: history.rows.reverse(), llmProvider,
    });
    const rewriteMs = elapsed(rewriteStarted);
    const retrieval = await searchHybridChunks({
      organizationId: session.organization_id, query: rewrittenQuery, mode, topK, documentId: params.documentId,
    }, options.embeddingProvider);

    let answer = 'I could not find sufficient information in the indexed sources to answer this question.';
    let insufficientEvidence = true;
    let citations: CitationResponse[] = [];
    let includedChunks: ChatMessageTurnResponse['retrieval']['chunks'] = [];
    let generationMs: number | undefined;
    let citationValidationMs: number | undefined;

    if (retrieval.chunks.length > 0) {
      const prompt = buildChatPrompt(rewrittenQuery, retrieval.chunks, maxContextChars);
      if (prompt.includedChunks.length > 0) {
        includedChunks = prompt.includedChunks;
        const generationStarted = performance.now();
        const result = await llmProvider.generate(prompt.userPrompt, prompt.systemPrompt);
        generationMs = elapsed(generationStarted);
        event('generation.chat', { organizationId: session.organization_id, model: result.model,
          provider: result.provider, promptTokens: result.promptTokens, completionTokens: result.completionTokens, generationMs });
        const validationStarted = performance.now();
        const validation = validateAndSanitizeCitations(result.content, includedChunks);
        citationValidationMs = elapsed(validationStarted);
        answer = validation.sanitizedAnswer;
        insufficientEvidence = validation.insufficientEvidence;
        citations = validation.citations;
        event('chat.citations', { citationValidationMs, valid: validation.validCitationCount, invalid: validation.invalidCitationCount });
      }
    }

    const response = await withTransaction(async (db) => {
      // Fence finalization by the claimed attempt and check access again after external calls.
      const fence = await db.query(
        `SELECT 1 FROM chat_turn_requests t JOIN chat_sessions s ON s.id = t.session_id
         JOIN organization_members om ON om.organization_id = s.organization_id AND om.user_id = t.user_id
         WHERE t.session_id = $1 AND t.user_id = $2 AND t.request_id = $3 AND t.attempt = $4
           AND t.status = 'processing' AND t.lease_until > clock_timestamp()
           AND s.organization_id = $5 AND (s.user_id IS NULL OR s.user_id = $2 OR om.role = 'admin')
         FOR UPDATE OF t FOR SHARE OF om`,
        [...key, attempt, session.organization_id],
      );
      if (!fence.rowCount) throw new ChatError('The chat attempt ended. Retry with the same request ID.', 'CHAT_REQUEST_PENDING', 409);
      await db.query(
        `UPDATE chat_sessions SET updated_at = clock_timestamp(),
           title = CASE WHEN title = 'New Conversation' THEN $2 ELSE title END WHERE id = $1`,
        [session.id, content.length > 40 ? content.slice(0, 40) + '...' : content],
      );
      const runId = (await db.query<{ id: string }>(
        `INSERT INTO retrieval_runs
         (organization_id, query, rewritten_query, retriever, configuration, latency_ms, candidate_count)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [session.organization_id, content, content === rewrittenQuery ? null : rewrittenQuery, mode,
          JSON.stringify({ topK, documentId: params.documentId ?? null, mode, insufficientEvidence,
            latency: retrieval.latency, rewriteMs, generationMs, citationValidationMs }),
          retrieval.latency.totalMs, retrieval.totalCandidates],
      )).rows[0]!.id;

      const contextIds = new Set(includedChunks.map((chunk) => chunk.id));
      for (const chunk of retrieval.chunks) {
        await db.query(
          `INSERT INTO retrieval_results (retrieval_run_id, chunk_id, rank, score, retriever_name, metadata)
           SELECT $1, c.id, $3, $4, $5, $6 FROM chunks c WHERE c.id = $2`,
          [runId, chunk.id, chunk.rank, chunk.score ?? chunk.similarityScore ?? 0, mode,
            JSON.stringify({ vectorRank: chunk.vectorRank ?? null, lexicalRank: chunk.lexicalRank ?? null,
              rrfScore: chunk.rrfScore ?? null, includedInContext: contextIds.has(chunk.id) })],
        );
      }

      const user = (await db.query<MessageRow>(
        `INSERT INTO messages (session_id, role, content, created_at)
         VALUES ($1, 'user', $2, clock_timestamp()) RETURNING *`, [session.id, content],
      )).rows[0]!;
      const assistant = (await db.query<MessageRow>(
        `INSERT INTO messages (session_id, role, content, retrieval_run_id, created_at)
         VALUES ($1, 'assistant', $2, $3, clock_timestamp()) RETURNING *`, [session.id, answer, runId],
      )).rows[0]!;
      await db.query('UPDATE retrieval_runs SET message_id = $1 WHERE id = $2', [assistant.id, runId]);

      const persisted: CitationResponse[] = [];
      for (const cite of citations) {
        const row = (await db.query<{ id: string; chunk_id: string | null; document_id: string | null }>(
          `INSERT INTO citations (
             message_id, chunk_id, citation_number, document_id, document_name,
             page_number, section_title, file_path, line_start, line_end, snippet, metadata
           ) VALUES ($1, (SELECT id FROM chunks WHERE id = $2), $3, (SELECT id FROM documents WHERE id = $4),
                     $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id, chunk_id, document_id`,
          [assistant.id, cite.chunkId, cite.citationNumber, cite.documentId, cite.documentName,
            cite.pageNumber, cite.sectionTitle, cite.filePath, cite.lineStart, cite.lineEnd, cite.snippet,
            JSON.stringify({ ...cite.metadata, sourceType: cite.sourceType, repoOwner: cite.repoOwner,
              repoName: cite.repoName, repoRef: cite.repoRef, commitSha: cite.commitSha, githubUrl: cite.githubUrl,
              sourceUrl: cite.sourceUrl })],
        )).rows[0]!;
        persisted.push({ ...cite, id: row.id, chunkId: row.chunk_id, documentId: row.document_id, sourceDeleted: !row.chunk_id });
      }

      const diagnostics: TurnDiagnostics = {
        retriever: mode, candidateCount: retrieval.totalCandidates, topK, insufficientEvidence,
        latency: { ...retrieval.latency, rewriteMs, generationMs, citationValidationMs, totalMs: elapsed(started) },
      };
      await db.query(
        `UPDATE chat_turn_requests SET status = 'ready', user_message_id = $5, assistant_message_id = $6, diagnostics = $7
         WHERE session_id = $1 AND user_id = $2 AND request_id = $3 AND attempt = $4`,
        [...key, attempt, user.id, assistant.id, JSON.stringify(diagnostics)],
      );
      return turnResponse(messageResponse(user, []), {
        ...messageResponse(assistant, persisted), insufficientEvidence,
      }, diagnostics, includedChunks);
    });
    event('chat.turn', { organizationId: session.organization_id, runId: response.retrieval.runId,
      outcome: insufficientEvidence ? 'abstained' : 'success', totalMs: response.latency.totalMs });
    return response;
  } catch (error) {
    try {
      await query(
        `UPDATE chat_turn_requests SET status = 'failed'
         WHERE session_id = $1 AND user_id = $2 AND request_id = $3 AND attempt = $4 AND status = 'processing'`,
        [...key, attempt],
      );
    } catch {
      // A database outage leaves the claim recoverable on its lease deadline.
    }
    event('chat.turn', { organizationId: session.organization_id, outcome: 'failure', totalMs: elapsed(started) }, 'warn');
    throw error;
  }
}

function messageResponse(row: MessageRow, citations: CitationResponse[]): ChatMessageResponse {
  return {
    id: row.id, sessionId: row.session_id, role: row.role, content: row.content,
    retrievalRunId: row.retrieval_run_id, citations, createdAt: row.created_at.toISOString(),
  };
}

function turnResponse(
  userMessage: ChatMessageResponse, assistantMessage: ChatMessageResponse, diagnostics: TurnDiagnostics,
  chunks: ChatMessageTurnResponse['retrieval']['chunks'],
): ChatMessageTurnResponse {
  return {
    userMessage, assistantMessage, citations: assistantMessage.citations ?? [],
    retrieval: { runId: assistantMessage.retrievalRunId ?? undefined, retriever: diagnostics.retriever,
      candidateCount: diagnostics.candidateCount, topK: diagnostics.topK, chunks },
    insufficientEvidence: diagnostics.insufficientEvidence, latency: diagnostics.latency,
  };
}

/**
 * Retrieves full source chunk context for citation viewing in the UI.
 * Strictly verifies tenant boundary and user organization membership.
 */
export async function getChunkSource(
  chunkId: string,
  userId: string,
  organizationId?: string,
): Promise<ChunkSourceResponse> {
  const res = await query<{
    id: string;
    chunk_index: number;
    content: string;
    character_count: number;
    token_count: number | null;
    page_number: number | null;
    section_title: string | null;
    file_path: string | null;
    line_start: number | null;
    line_end: number | null;
    metadata: Record<string, unknown>;
    created_at: Date;
    document_version_id: string;
    document_id: string;
    document_name: string;
    organization_id: string;
  }>(
    `SELECT
       c.id, c.chunk_index, c.content, c.character_count, c.token_count,
       c.page_number, c.section_title, c.file_path, c.line_start, c.line_end,
       c.metadata, c.created_at,
       dv.id as document_version_id,
       d.id as document_id, d.name as document_name, d.organization_id
     FROM chunks c
     JOIN document_versions dv ON c.document_version_id = dv.id
     JOIN documents d ON dv.document_id = d.id
     WHERE c.id = $1`,
    [chunkId]
  );

  if (res.rows.length === 0) {
    throw new ChatError('Source chunk not found', 'NOT_FOUND', 404);
  }

  const row = res.rows[0]!;

  // Tenant security: verify user membership in chunk's organization
  const member = await getOrganizationMember(row.organization_id, userId);
  if (!member || (organizationId && organizationId !== row.organization_id)) {
    throw new ChatError('Source chunk not found', 'NOT_FOUND', 404);
  }

  return {
    id: row.id,
    documentId: row.document_id,
    documentName: row.document_name,
    documentVersionId: row.document_version_id,
    chunkIndex: row.chunk_index,
    content: row.content,
    characterCount: row.character_count,
    tokenCount: row.token_count,
    pageNumber: row.page_number,
    sectionTitle: row.section_title,
    filePath: row.file_path,
    lineStart: row.line_start,
    lineEnd: row.line_end,
    metadata: row.metadata,
    createdAt: row.created_at.toISOString(),
  };
}
