import { useCallback } from 'react';
import { ExternalLink } from 'lucide-react';
import { ChunkSourceResponseSchema, githubSourcePermalink } from '@devdocs/shared';
import { Dialog, ErrorNotice, Loading } from '../components/ui';
import { type Api, ApiError } from '../lib/api';
import { useQuery } from '../lib/requests';
import type { SourceReference } from './contracts';

export function sourceLocation({ filePath, lineStart, lineEnd, pageNumber, sectionTitle }: {
  filePath?: string | null | undefined;
  lineStart?: number | null | undefined;
  lineEnd?: number | null | undefined;
  pageNumber?: number | null | undefined;
  sectionTitle?: string | null | undefined;
}) {
  if (filePath) {
    const lines = lineStart ? (lineEnd && lineStart !== lineEnd ? `lines ${lineStart}–${lineEnd}` : `line ${lineStart}`) : '';
    return [filePath, lines].filter(Boolean).join(' · ');
  }
  return [pageNumber && `Page ${pageNumber}`, sectionTitle].filter(Boolean).join(' · ');
}

export function SourceViewer({ api, organizationId, reference, close }: {
  api: Api; organizationId: string; reference: SourceReference; close: () => void;
}) {
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const source = ChunkSourceResponseSchema.parse(await api(
        `/chat/sources/${reference.chunkId}?organizationId=${organizationId}`, { signal },
      ));
      if (source.id !== reference.chunkId || (reference.documentId && source.documentId !== reference.documentId)) {
        throw new Error('The referenced chunk is unavailable.');
      }
      return source;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) throw new Error('This source is unavailable. It may have been deleted.');
      throw error;
    }
  }, [api, organizationId, reference]);
  const query = useQuery(load);
  const source = query.data;
  const owner = source?.metadata?.repoOwner;
  const repository = source?.metadata?.repoName;
  const url = source?.metadata?.sourceType === 'code' ? githubSourcePermalink({
    repoOwner: owner, repoName: repository, commitSha: source.metadata.commitSha,
    filePath: source.filePath, lineStart: source.lineStart, lineEnd: source.lineEnd,
  }) : undefined;
  const repositoryName = typeof owner === 'string' && typeof repository === 'string' ? `${owner}/${repository}` : undefined;
  return <Dialog title="Source excerpt" close={close}>
    <ErrorNotice message={query.error} retry={query.refresh} />
    {!source && !query.error && <Loading>Loading source…</Loading>}
    {source && <>
      <h3 className="source-title">{source.documentName}</h3>
      <p className="muted">{[repositoryName, sourceLocation(source)].filter(Boolean).join(' · ')}</p>
      {source.filePath ? <pre className="source" tabIndex={0}><code>{source.content.split('\n').map((line, index) => (
        <span className="code-line" key={index}>
          {source.lineStart != null && <span className="line-number" aria-hidden="true">{source.lineStart + index}</span>}
          <span>{line}</span>
        </span>
      ))}</code></pre> : <pre className="source prose-source" tabIndex={0}>{source.content}</pre>}
      {url && <a className="button" href={url} target="_blank" rel="noopener noreferrer">View on GitHub <ExternalLink size={16} /></a>}
    </>}
  </Dialog>;
}
