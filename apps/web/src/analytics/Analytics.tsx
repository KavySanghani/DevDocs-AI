import { useCallback, useState, type ReactNode } from 'react';
import { AnalyticsResponseSchema } from '@devdocs/shared';
import { Dialog, ErrorNotice, formatDate, Loading, Status } from '../components/ui';
import { sourceLabels } from '../documents/contracts';
import { JobProgress } from '../documents/JobProgress';
import type { Api } from '../lib/api';
import { useQuery } from '../lib/requests';

const jobLabels = {
  document_ingestion: 'Document ingestion',
  document_reindex: 'Document re-index',
  document_deletion: 'Document deletion',
  repo_import: 'Repository import',
};

export function Analytics({ organizationId, api }: { organizationId: string; api: Api }) {
  const [days, setDays] = useState(30);
  const [job, setJob] = useState<string>();
  const load = useCallback(async (signal: AbortSignal) => {
    const data = AnalyticsResponseSchema.parse(await api(`/organizations/${organizationId}/analytics?days=${days}`, { signal }));
    if (data.organizationId !== organizationId) throw new Error('These analytics are unavailable in this workspace.');
    return data;
  }, [api, days, organizationId]);
  const query = useQuery(load);
  const data = query.data;

  return <section aria-labelledby="analytics-title">
    <div className="page-heading"><div><h1 id="analytics-title">Analytics</h1>
      <p>Source coverage, ingestion activity, and answer feedback for this workspace.</p></div>
      <label className="window-control">Activity window<select value={days} onChange={(event) => setDays(Number(event.target.value))}>
        <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
      </select></label>
    </div>
    <ErrorNotice message={query.error} retry={query.refresh} />
    {!data && !query.error && <Loading>Loading analytics…</Loading>}
    {data && <>
      <p className="analytics-window muted">Activity recorded from {formatDate(data.since)} through {formatDate(data.until)}. Library totals reflect the current versions.</p>
      <div className="analytics-grid">
        <Metric title="Documents" value={data.documents.reduce((total, row) => total + row.count, 0)} />
        <Metric title="Active indexed chunks" value={data.activeChunks} />
        <Metric title="Jobs created" value={data.jobs.reduce((total, row) => total + row.count, 0)} />
        <Metric title="Answer ratings" value={data.feedback.reduce((total, row) => total + row.count, 0)} />
      </div>
      <AnalyticsTable title="Library by source and status" columns={['Source', 'Status', 'Documents']} empty="No documents in this workspace."
        rows={data.documents.map((row) => [sourceLabels[row.source], <Status value={row.status} />, row.count])} />
      <AnalyticsTable title="Ingestion jobs by current status" columns={['Status', 'Jobs', 'Jobs with multiple attempts']} empty="No jobs created in this window."
        rows={data.jobs.map((row) => [<Status value={row.status} />, row.count, row.retried])} />
      <AnalyticsTable title="Recorded retrieval runs" columns={['Mode', 'Runs', 'Mean retrieval (ms)', 'Mean candidates']} empty="No retrieval runs recorded in this window."
        rows={data.retrieval.map((row) => [row.mode, row.count, row.averageMs ?? '—', row.averageCandidates ?? '—'])} />
      <AnalyticsTable title="Answer feedback" columns={['Rating', 'Responses']} empty="No answer feedback in this window."
        rows={data.feedback.map((row) => [row.rating === 'helpful' ? 'Helpful' : 'Unhelpful', row.count])} />
      <AnalyticsTable title="Recent failed jobs" columns={['Operation', 'Attempts', 'Last updated', 'Details']} empty="No failed jobs in this window."
        rows={data.recentFailures.map((row) => [
          jobLabels[row.type], row.attempts, formatDate(row.updatedAt),
          <button className="button small" onClick={() => setJob(row.jobId)}>View job</button>,
        ])} />
    </>}
    {job && <Dialog title="Failed job details" close={() => setJob(undefined)}>
      <JobProgress api={api} jobId={job} organizationId={organizationId} onSettled={query.refresh} showErrorSummary={false} />
    </Dialog>}
  </section>;
}

function Metric({ title, value }: { title: string; value: number }) {
  return <article className="panel panel-content metric"><h2>{title}</h2><strong>{value.toLocaleString()}</strong></article>;
}

function AnalyticsTable({ title, columns, rows, empty }: { title: string; columns: string[]; rows: ReactNode[][]; empty: string }) {
  return <section className="panel">
    <header className="panel-header"><h2>{title}</h2></header>
    {rows.length > 0 ? <div className="table-scroll"><table aria-label={title}>
      <thead><tr>{columns.map((column) => <th scope="col" key={column}>{column}</th>)}</tr></thead>
      <tbody>{rows.map(([first, ...cells], index) => <tr key={index}><th scope="row">{first}</th>
        {cells.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody>
    </table></div> : <p className="panel-content muted">{empty}</p>}
  </section>;
}
