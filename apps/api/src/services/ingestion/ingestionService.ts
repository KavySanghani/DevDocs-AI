import { elapsed, event, failureStatus, failureSummary } from '../../config/telemetry.js';
import { query } from '@devdocs/db';
import type { DocumentSourceType, DocumentStatus, IngestionResult } from '@devdocs/shared';
import { getEnv } from '../../config/env.js';
import { normalizeDocumentText } from './normalizer.js';
import { chunkDocument } from './chunker.js';
import { createEmbeddingProvider } from './embeddingProvider.js';
import { persistChunksWithEmbeddings } from './chunkPersistence.js';
import {
  type ChunkWithEmbedding,
  type IngestDocumentParams,
  type IngestionStage,
  type EmbeddingProvider,
  IngestionError,
  LeaseFencingError,
} from './types.js';

interface DocumentVersionRow {
  document_id: string;
  organization_id: string;
  document_name: string;
  source_type: DocumentSourceType;
  version_id: string;
  version_number: number;
  version_status: DocumentStatus;
  content_hash: string;
  source_details: Record<string, unknown> | null;
}

/**
 * Executes the 6-stage document chunking and embedding pipeline:
 * 1. Validation / extracted-text check
 * 2. Normalization / cleaning preserving structure
 * 3. Structure-aware chunking
 * 4. Embedding generation through provider interface
 * 5. Persistence of chunks, pgvector embeddings, and search metadata
 * 6. Finalizing document version status, metrics, and error state
 */
export async function ingestDocumentVersion(
  params: IngestDocumentParams
): Promise<IngestionResult> {
  const { documentId, documentVersionId, organizationId, config } = params;
  const startTime = Date.now();

  let stageStarted = performance.now();
  const stageComplete = (stage: IngestionStage, fields: Record<string, number | string> = {}) => {
    event('ingestion.stage', { stage, documentId, organizationId, durationMs: elapsed(stageStarted), outcome: 'success', ...fields });
    stageStarted = performance.now();
  };
  let currentStage: IngestionStage = 'validation';
  let targetVersionId = documentVersionId;
  let existingSourceDetails: Record<string, unknown> = {};

  try {
    // Stage 1: Validation / extracted text check
    currentStage = 'validation';

    const versionQuery = targetVersionId
      ? `SELECT
           d.id AS document_id,
           d.organization_id,
           d.name AS document_name,
           d.source_type,
           dv.id AS version_id,
           dv.version_number,
           dv.status AS version_status,
           dv.content_hash,
           dv.source_details
         FROM documents d
         JOIN document_versions dv ON dv.document_id = d.id
         WHERE d.id = $1 AND d.organization_id = $2 AND dv.id = $3
         LIMIT 1`
      : `SELECT
           d.id AS document_id,
           d.organization_id,
           d.name AS document_name,
           d.source_type,
           dv.id AS version_id,
           dv.version_number,
           dv.status AS version_status,
           dv.content_hash,
           dv.source_details
         FROM documents d
         JOIN document_versions dv ON dv.id = d.current_version_id
         WHERE d.id = $1 AND d.organization_id = $2
         LIMIT 1`;

    const queryParams = targetVersionId
      ? [documentId, organizationId, targetVersionId]
      : [documentId, organizationId];

    const versionRes = await query<DocumentVersionRow>(versionQuery, queryParams);

    if (versionRes.rows.length === 0) {
      throw new IngestionError(
        'Document or version not found for this organization',
        'validation',
        404
      );
    }

    const row = versionRes.rows[0]!;
    targetVersionId = row.version_id;
    existingSourceDetails = (row.source_details as Record<string, unknown>) ?? {};

    const rawText = existingSourceDetails.rawText;
    if (typeof rawText !== 'string' || rawText.trim().length === 0) {
      throw new IngestionError(
        'Document version has no extracted raw text available for ingestion',
        'validation',
        400
      );
    }

    // Set status to processing during ingestion
    await query(
      `UPDATE document_versions
       SET status = 'processing',
           updated_at = now()
       WHERE id = $1`,
      [targetVersionId]
    );

    // Stage 2: Normalization / cleaning preserving structure
    stageComplete('validation');
    currentStage = 'normalization';
    const normalizedText = normalizeDocumentText(rawText);

    if (normalizedText.trim().length === 0) {
      throw new IngestionError(
        'Document text is empty after normalization',
        'normalization',
        400
      );
    }

    // Stage 3: Structure-aware chunking
    stageComplete('normalization');
    currentStage = 'chunking';
    const chunks = chunkDocument({
      documentName: row.document_name,
      sourceType: row.source_type,
      rawText: normalizedText,
      sourceDetails: existingSourceDetails,
      config,
    });

    if (chunks.length === 0) {
      throw new IngestionError(
        'Chunking produced zero chunks from document text',
        'chunking',
        422
      );
    }

    // Stage 4: Embedding generation
    stageComplete('chunking', { chunkCount: chunks.length });
    currentStage = 'embedding';
    const provider: EmbeddingProvider =
      params.provider ?? createEmbeddingProvider(getEnv());

    const textsToEmbed = chunks.map((c) => c.content);
    let rawEmbeddings: number[][];

    try {
      rawEmbeddings = await provider.embedChunks(textsToEmbed);
    } catch (err) {
      throw new IngestionError(
        failureSummary(err),
        'embedding',
        failureStatus(err) ?? 502,
        err
      );
    }

    if (rawEmbeddings.length !== chunks.length) {
      throw new IngestionError(
        `Embedding count mismatch: expected ${chunks.length}, received ${rawEmbeddings.length}`,
        'embedding',
        502
      );
    }

    // Validate returned embeddings
    for (let i = 0; i < rawEmbeddings.length; i++) {
      const vec = rawEmbeddings[i]!;
      if (!Array.isArray(vec) || vec.length !== provider.dimensions) {
        throw new IngestionError(
          `Embedding at index ${i} has invalid dimension: expected ${provider.dimensions}, got ${vec?.length ?? 'none'}`,
          'embedding',
          502
        );
      }

      for (let d = 0; d < vec.length; d++) {
        if (!Number.isFinite(vec[d])) {
          throw new IngestionError(
            `Embedding at index ${i} contains non-finite number at dimension ${d}`,
            'embedding',
            502
          );
        }
      }
    }

    const chunksWithEmbeddings: ChunkWithEmbedding[] = chunks.map((chunk, idx) => ({
      ...chunk,
      embedding: rawEmbeddings[idx]!,
    }));

    // Stage 5 & 6: Atomic persistence, version finalization, and job finalization
    stageComplete('embedding', { embeddingCount: rawEmbeddings.length, model: provider.model });
    currentStage = 'persistence';
    const totalCharacters = chunks.reduce((acc, c) => acc + c.characterCount, 0);
    const totalEstimatedTokens = chunks.reduce((acc, c) => acc + c.tokenCount, 0);
    const ingestedAt = new Date().toISOString();

    const updatedSourceDetails = {
      ...existingSourceDetails,
      chunkCount: chunks.length,
      totalCharacters,
      totalEstimatedTokens,
      embeddingModel: provider.model,
      embeddingDimensions: provider.dimensions,
      ingestedAt,
      errorStage: null,
    };

    await persistChunksWithEmbeddings({
      documentVersionId: targetVersionId,
      organizationId,
      documentId: row.document_id,
      chunks: chunksWithEmbeddings,
      fencingContext: params.fencingContext,
      versionFinalization: {
        sourceDetails: updatedSourceDetails,
      },
      jobFinalization: params.fencingContext
        ? {
            payloadUpdates: {
              chunkCount: chunks.length,
              totalCharacters,
              totalEstimatedTokens,
              embeddingModel: provider.model,
              completedAt: ingestedAt,
            },
          }
        : undefined,
    });

    stageComplete('persistence');
    currentStage = 'finalization';

    return {
      documentId: row.document_id,
      versionId: targetVersionId,
      chunkCount: chunks.length,
      totalCharacters,
      totalEstimatedTokens,
      embeddingModel: provider.model,
      status: 'ready',
      durationMs: Date.now() - startTime,
    };
  } catch (err) {
    if (err instanceof LeaseFencingError) {
      // Worker has lost its lease or fencing ownership during persistence.
      // Must rethrow immediately without touching document_versions or masking the error!
      throw err;
    }

    const safeMessage = failureSummary(err);
    const stage = err instanceof IngestionError ? err.stage : currentStage;
    event('ingestion.stage', { stage, documentId, organizationId, durationMs: elapsed(stageStarted), outcome: 'failure' }, 'warn');

    // Fail the document version if targetVersionId is resolved AND we are in synchronous mode (no worker fencingContext).
    // In background worker mode, failure handling is exclusively handled by the worker under lease ownership fencing.
    // SEC-10-01: Never overwrite a version that was already marked 'ready'.
    if (targetVersionId && !params.fencingContext) {
      const failedDetails = {
        ...existingSourceDetails,
        errorStage: stage,
        failedAt: new Date().toISOString(),
      };

      try {
        await query(
          `UPDATE document_versions
           SET status = 'failed',
               error_message = $1,
               source_details = $2,
               updated_at = now()
           WHERE id = $3 AND status != 'ready'`,
          [safeMessage, JSON.stringify(failedDetails), targetVersionId]
        );
      } catch {
        // Suppress secondary update failure to rethrow primary error
      }
    }

    if (err instanceof IngestionError) {
      throw err;
    }

    throw new IngestionError(
      `Ingestion failed during ${stage}: ${safeMessage}`,
      stage,
      500,
      err
    );
  }
}
