import { describe, expect, it } from 'vitest';
import { CitationResponseSchema } from '@devdocs/shared';
import { githubPermalink, searchRequest, sourceReference } from '../src/knowledge/contracts';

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

  const commitSha = 'a'.repeat(40);
  it('accepts pinned GitHub links with encoded file segments and line ranges', () => {
    const githubUrl = `https://github.com/team/repo/blob/${commitSha}/dir/name%20%23.ts#L2-L4`;
    expect(githubPermalink({ chunkId, commitSha, githubUrl })).toBe(githubUrl);
  });

  it.each([
    'javascript:alert(1)', 'http://github.com/team/repo', 'https://github.com.evil.test/team/repo',
    'https://github.com/team/repo/blob/main/source.ts',
    `https://github.com/team/repo/blob/${commitSha}/source.ts?redirect=1`,
  ])('rejects a non-permalink URL %s', (githubUrl) => {
    expect(githubPermalink({ chunkId, commitSha, githubUrl })).toBeUndefined();
  });
});
