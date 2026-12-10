import { SearchRequestSchema, type CitationResponse, type RetrievalMode, type RetrievedChunk } from '@devdocs/shared';

export interface SourceReference {
  chunkId: string;
  documentId?: string | null | undefined;
  commitSha?: string | null | undefined;
  githubUrl?: string | null | undefined;
}

export function sourceReference(citation: CitationResponse): SourceReference | undefined {
  if (!citation.chunkId || citation.sourceDeleted) return undefined;
  return {
    chunkId: citation.chunkId,
    documentId: citation.documentId,
    commitSha: citation.commitSha,
    githubUrl: citation.githubUrl,
  };
}

export function resultReference(chunk: RetrievedChunk): SourceReference {
  return { chunkId: chunk.id, documentId: chunk.documentId, commitSha: chunk.commitSha, githubUrl: chunk.githubUrl };
}

export function searchRequest(query: string, mode: RetrievalMode) {
  const result = SearchRequestSchema.safeParse({ query: query.trim(), mode });
  if (!result.success) throw new Error(result.error.issues[0]?.message);
  return result.data;
}

export function githubPermalink(source: SourceReference) {
  if (!source.githubUrl || !source.commitSha || !/^[\da-f]{40}$/i.test(source.commitSha)) return undefined;
  try {
    const url = new URL(source.githubUrl);
    const parts = url.pathname.split('/');
    if (url.origin !== 'https://github.com' || url.username || url.password || url.search ||
      !parts[1] || !parts[2] || parts[3] !== 'blob' || parts[4] !== source.commitSha || !parts[5]) {
      return undefined;
    }
    if (url.hash && !/^#L[1-9]\d*(?:-L[1-9]\d*)?$/.test(url.hash)) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}
