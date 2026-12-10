import { useState } from 'react';
import { Search as SearchIcon } from 'lucide-react';
import {
  RetrievalModeSchema, SearchResponseSchema, type RetrievalLatencyBreakdown, type SearchResponse,
} from '@devdocs/shared';
import { Empty, ErrorNotice, Loading } from '../components/ui';
import type { Api } from '../lib/api';
import { useAction } from '../lib/requests';
import { resultReference, searchRequest, type SourceReference } from './contracts';
import { sourceLocation, SourceViewer } from './SourceViewer';

export function Diagnostics({ mode, candidates, latency }: {
  mode: string; candidates: number; latency: RetrievalLatencyBreakdown;
}) {
  const rows = [
    ['Mode', mode], ['Candidates', candidates],
    ['Embedding', `${latency.embeddingMs} ms`], ['Retrieval', `${latency.retrievalMs} ms`],
    ['Vector', latency.vectorMs === undefined ? undefined : `${latency.vectorMs} ms`],
    ['Lexical', latency.lexicalMs === undefined ? undefined : `${latency.lexicalMs} ms`],
    ['Rewrite step', latency.rewriteMs === undefined ? undefined : `${latency.rewriteMs} ms`],
    ['Citation validation', latency.citationValidationMs === undefined ? undefined : `${latency.citationValidationMs} ms`],
    ['Fusion', latency.fusionMs === undefined ? undefined : `${latency.fusionMs} ms`],
    ['Generation', latency.generationMs === undefined ? undefined : `${latency.generationMs} ms`],
    ['Total', `${latency.totalMs} ms`],
  ] as const;
  return <details className="diagnostics"><summary>Retrieval diagnostics</summary>
    <dl>{rows.map(([label, value]) => value !== undefined && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </details>;
}

export function SearchPage({ api, organizationId }: { api: Api; organizationId: string }) {
  const [results, setResults] = useState<SearchResponse>();
  const [source, setSource] = useState<SourceReference>();
  const action = useAction();
  return <section aria-labelledby="search-title">
    <div className="page-heading"><div><h1 id="search-title">Search</h1><p>Find documents and code in this workspace.</p></div></div>
    <form className="panel panel-content search-form" onSubmit={(event) => {
      event.preventDefault();
      const inputs = new FormData(event.currentTarget);
      setResults(undefined);
      void action.run(async (signal) => {
        const body = searchRequest(String(inputs.get('query')), RetrievalModeSchema.parse(inputs.get('mode')));
        return SearchResponseSchema.parse(await api(`/organizations/${organizationId}/search`, { method: 'POST', body, signal }));
      }, setResults);
    }}>
      <label>Search query<input name="query" type="search" placeholder="Find an API, symbol, or concept" maxLength={2000} required /></label>
      <label>Retrieval mode<select name="mode" defaultValue="hybrid">
        <option value="hybrid">Hybrid</option><option value="vector">Vector</option><option value="keyword">Keyword</option>
      </select></label>
      <button className="button primary" disabled={action.pending}><SearchIcon size={17} /> Search</button>
    </form>
    <ErrorNotice message={action.error} />
    {action.pending && <Loading>Searching indexed sources…</Loading>}
    {results && <>
      <Diagnostics mode={results.mode} candidates={results.totalCandidates} latency={results.latency} />
      {results.chunks.length === 0 ? <div className="panel"><Empty title="No matching sources">
        Try a more specific query or verify that the workspace has ready documents.
      </Empty></div> :
        <ol className="result-list">{results.chunks.map((chunk) => <li className="panel panel-content" key={chunk.id}>
          <h2><button className="text-button" onClick={() => setSource(resultReference(chunk))}>{chunk.documentName}</button></h2>
          <p className="muted">{[chunk.sourceType === 'code' || chunk.filePath ? 'Code' : 'Document', sourceLocation(chunk)].filter(Boolean).join(' · ')}</p>
          <p className="excerpt">{chunk.content.length > 360 ? `${chunk.content.slice(0, 360)}…` : chunk.content}</p>
          <p className="muted">Rank {chunk.rank}
            {chunk.rrfScore != null ? ` · RRF score ${chunk.rrfScore.toPrecision(4)}` :
              chunk.similarityScore !== undefined ? ` · Similarity ${chunk.similarityScore.toFixed(3)}` :
                chunk.lexicalScore != null ? ` · Lexical score ${chunk.lexicalScore.toPrecision(4)}` : ''}
          </p>
        </li>)}</ol>}
    </>}
    {!results && !action.pending && !action.error && <div className="panel"><Empty title="Search your indexed sources">
      Use a symbol name, a term from a document, or a natural-language description.
    </Empty></div>}
    {source && <SourceViewer api={api} organizationId={organizationId} reference={source} close={() => setSource(undefined)} />}
  </section>;
}
