import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { JobResponseSchema } from '@devdocs/shared';
import type { Api } from '../lib/api';
import { useQuery } from '../lib/requests';
import { ErrorNotice, Status } from '../components/ui';

const summary = z.object({ job: JobResponseSchema.pick({
  organizationId: true, status: true, stage: true, attempts: true, maxAttempts: true, errorSummary: true,
}) });

export function JobProgress({ api, jobId, organizationId, onSettled, showErrorSummary = true }: {
  api: Api; jobId: string; organizationId: string; onSettled: () => void; showErrorSummary?: boolean;
}) {
  const [finished, setFinished] = useState(false);
  const load = useCallback(async (signal: AbortSignal) => {
    const { job } = summary.parse(await api(`/jobs/${jobId}`, { signal }));
    if (job.organizationId !== organizationId) throw new Error('This job is unavailable in this workspace.');
    return job;
  }, [api, jobId, organizationId]);
  const query = useQuery(load, finished ? 0 : 2500);
  const job = query.data;

  useEffect(() => {
    const terminal = job?.status === 'ready' || job?.status === 'failed';
    if (terminal && !finished) {
      setFinished(true);
      onSettled();
    }
  }, [job, finished, onSettled]);

  return <div className="notice job">
    <div className="job-summary"><strong>Ingestion job</strong>
      <span role="status">{job ? <Status value={job.status} /> : 'Checking status…'}</span>
      {job?.stage && <span>{job.stage.replaceAll('_', ' ')}</span>}
      {job && <span>Attempts {job.attempts} of {job.maxAttempts}</span>}
    </div>
    <ErrorNotice message={query.error ?? (job?.status === 'failed' ? (showErrorSummary && job.errorSummary) || 'Ingestion failed. Check the source and try again.' : undefined)}
      retry={query.error ? query.refresh : undefined} />
  </div>;
}
