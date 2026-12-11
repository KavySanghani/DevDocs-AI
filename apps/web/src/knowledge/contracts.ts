import { SearchRequestSchema, type CitationResponse, type RetrievalMode, type RetrievedChunk } from '@devdocs/shared';

export interface SourceReference {
  chunkId: string;
  documentId?: string | null | undefined;
}

export function sourceReference(citation: CitationResponse): SourceReference | undefined {
  if (!citation.chunkId || citation.sourceDeleted) return undefined;
  return {
    chunkId: citation.chunkId,
    documentId: citation.documentId,
  };
}

export function resultReference(chunk: RetrievedChunk): SourceReference {
  return { chunkId: chunk.id, documentId: chunk.documentId };
}

export function searchRequest(query: string, mode: RetrievalMode) {
  const result = SearchRequestSchema.safeParse({ query: query.trim(), mode });
  if (!result.success) throw new Error(result.error.issues[0]?.message);
  return result.data;
}
