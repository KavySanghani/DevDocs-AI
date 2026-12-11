import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CitationResponseSchema, RetrievedChunkSchema, type ChunkSourceResponse } from '@devdocs/shared';
import { resultReference, searchRequest, sourceReference, type SourceReference } from '../src/knowledge/contracts';
import { SourceViewer } from '../src/knowledge/SourceViewer';
import { ApiError, type Api } from '../src/lib/api';
import { useQuery } from '../src/lib/requests';

vi.mock('../src/lib/requests', () => ({ useQuery: vi.fn() }));

describe('knowledge requests', () => {
  it.each(['keyword', 'vector', 'hybrid'] as const)('forwards %s retrieval mode', (mode) => {
    expect(searchRequest(' runbook ', mode)).toMatchObject({ query: 'runbook', mode });
  });

  it('rejects a whitespace-only query', () => {
    expect(() => searchRequest('  ', 'hybrid')).toThrow('must not be empty');
  });
});

describe('citation references', () => {
  const chunkId = 'e5deba6a-7bb7-4aad-a923-8fe9dbacde91';
  const citation = CitationResponseSchema.parse({ citationNumber: 2, chunkId, documentName: 'runbook.md' });

  it('selects the actual chunk ID independent of its displayed citation number', () => {
    expect(sourceReference(citation)?.chunkId).toBe(chunkId);
  });

  it('treats missing or deleted chunks as unavailable', () => {
    expect(sourceReference({ ...citation, chunkId: null })).toBeUndefined();
    expect(sourceReference({ ...citation, sourceDeleted: true })).toBeUndefined();
    expect(CitationResponseSchema.safeParse({ ...citation, chunkId: 'unverified-chunk' }).success).toBe(false);
  });

});

describe('source viewer', () => {
  const organizationId = '3c9a6d26-b772-48de-9f13-97472ed79811';
  const commitSha = 'a'.repeat(40);
  const stored: ChunkSourceResponse = {
    id: 'e5deba6a-7bb7-4aad-a923-8fe9dbacde91',
    documentId: 'f5f4073b-dd02-4e80-bd4a-e7a92d94e656',
    documentVersionId: 'fead7a49-c47f-4833-88a0-0d58ef706853',
    documentName: 'Historical source snapshot',
    chunkIndex: 0,
    content: 'Example code',
    characterCount: 12,
    createdAt: '2026-01-01T00:00:00.000Z',
    metadata: { sourceType: 'code', repoOwner: 'team', repoName: 'repo', commitSha, repoRef: 'main' },
    filePath: 'space dir/日本語%#.ts',
    lineStart: 2,
    lineEnd: 4,
  };
  const searchRef = resultReference(RetrievedChunkSchema.parse({ ...stored, rank: 1 }));
  const chatRef = sourceReference(CitationResponseSchema.parse({
    citationNumber: 1,
    chunkId: stored.id,
    documentId: stored.documentId,
    documentName: stored.documentName,
    commitSha: 'b'.repeat(40),
    githubUrl: 'https://github.com.evil.test/team/repo/blob/main/wrong.ts',
  }))!;

  async function openSource(reference: SourceReference, response: ChunkSourceResponse | ApiError) {
    const api = vi.fn().mockImplementation(async () => {
      if (response instanceof ApiError) throw response;
      return response;
    });
    const view = createElement(SourceViewer, { api: api as Api, organizationId, reference, close: vi.fn() });
    const query = vi.mocked(useQuery);
    query.mockReset().mockReturnValue({ refresh: vi.fn() });
    renderToStaticMarkup(view);
    const signal = new AbortController().signal;
    const load = query.mock.calls[0]![0];
    try {
      query.mockReturnValue({ data: await load(signal), refresh: vi.fn() });
    } catch (error) {
      query.mockReturnValue({ error: (error as Error).message, refresh: vi.fn() });
    }
    expect(api).toHaveBeenCalledWith(`/chat/sources/${reference.chunkId}?organizationId=${organizationId}`, { signal });
    return renderToStaticMarkup(view);
  }

  it.each([['Search', searchRef], ['Chat', chatRef]] as const)(
    'opens the same authorized historical GitHub excerpt and pinned lines from %s',
    async (_entry, reference) => {
      const html = await openSource(reference, stored);
      expect(html).toContain('Example code');
      expect(html).toContain('View on GitHub');
      expect(html).toContain(`href="https://github.com/team/repo/blob/${commitSha}/space%20dir/%E6%97%A5%E6%9C%AC%E8%AA%9E%25%23.ts#L2-L4"`);
    },
  );

  it.each([
    ['uploaded document', { ...stored, metadata: { ...stored.metadata, sourceType: 'document' } }],
    ['missing provenance', { ...stored, metadata: { sourceType: 'code', githubUrl: 'javascript:alert(1)' } }],
    ['branch instead of commit', { ...stored, metadata: { ...stored.metadata, commitSha: 'main' } }],
    ['URL userinfo in owner', { ...stored, metadata: { ...stored.metadata, repoOwner: 'user@github.com' } }],
    ['deceptive host in owner', { ...stored, metadata: { ...stored.metadata, repoOwner: 'github.com.evil.test' } }],
    ['malformed repository', { ...stored, metadata: { ...stored.metadata, repoName: '..' } }],
    ['malformed path', { ...stored, filePath: 'dir/../source.ts' }],
    ['missing start line', { ...stored, lineStart: null }],
    ['reversed line range', { ...stored, lineEnd: 1 }],
  ] as const)('shows the excerpt without a GitHub link for %s', async (_name, response) => {
    const html = await openSource(searchRef, response);
    expect(html).toContain('Example code');
    expect(html).not.toContain('View on GitHub');
  });

  it('omits the code and external link when the tenant-scoped source request returns 404', async () => {
    const html = await openSource(chatRef, new ApiError('Not found', 404));
    expect(html).toContain('This source is unavailable.');
    expect(html).not.toContain('Example code');
    expect(html).not.toContain('View on GitHub');
  });
});
