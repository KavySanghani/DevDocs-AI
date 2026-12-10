import { useCallback, useState } from 'react';
import { ArrowLeft, GitBranch, Trash2, Upload } from 'lucide-react';
import {
  DocumentDetailResponseSchema, DocumentDiffResponseSchema,
  type DocumentDiffResponse, type DocumentVersionSummary,
} from '@devdocs/shared';
import { z } from 'zod';
import type { Api } from '../lib/api';
import { useAction, useQuery } from '../lib/requests';
import { Dialog, ErrorNotice, formatDate, Loading, Status } from '../components/ui';
import { ingestionResultSchema, sourceLabels, type documentPermissions, type TrackedJob } from './contracts';
import { IngestionDialog } from './IngestionDialog';
import { JobProgress } from './JobProgress';

const detailSchema = z.object({ document: DocumentDetailResponseSchema.omit({ sourceDetails: true }) });

export function DocumentDetail({ id, api, organizationId, permissions, notice, jobs, track, close, deleted }: {
  id: string;
  api: Api;
  organizationId: string;
  permissions: ReturnType<typeof documentPermissions>;
  notice: string;
  jobs: TrackedJob[];
  track: (id: string, documentId: string) => void;
  close: () => void;
  deleted: () => void;
}) {
  const [upload, setUpload] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const action = useAction();
  const remove = useAction();
  const path = `/documents/${id}`;
  const load = useCallback(async (signal: AbortSignal) => {
    const { document } = detailSchema.parse(await api(path, { signal }));
    if (document.organizationId !== organizationId) throw new Error('This document is unavailable in this workspace.');
    return document;
  }, [api, path, organizationId]);
  const detail = useQuery(load, 5000);
  const doc = detail.data;
  const versions = doc?.versions ?? [];

  function activate(version: DocumentVersionSummary) {
    setFeedback('');
    void action.run((signal) => api(`${path}/versions/${version.id}/activate`, { method: 'POST', signal }), () => {
      setFeedback(`Version ${version.versionNumber} is now active.`);
      detail.refresh();
    });
  }

  function reindex(version: DocumentVersionSummary) {
    setFeedback('');
    void action.run(async (signal) => ingestionResultSchema.parse(await api(`${path}/reindex`, {
      method: 'POST', body: { async: true, versionId: version.id }, signal,
    })), ({ jobId, documentId }) => track(jobId, documentId));
  }

  return <section aria-labelledby="document-title">
    <button className="text-button back" onClick={close}><ArrowLeft size={16} /> Documents</button>
    <div className="page-heading">
      <div><h1 id="document-title">{doc?.name ?? 'Document details'}</h1>
        {doc && <p>{sourceLabels[doc.sourceType]} · Added {formatDate(doc.createdAt)}</p>}
      </div>
      {doc && <div className="actions">
        {permissions.write && doc.sourceType !== 'github' && <button className="button primary" onClick={() => setUpload(true)}>
          <Upload size={17} /> Upload version</button>}
        {permissions.delete && <button className="button danger" onClick={() => setRemoving(true)}>
          <Trash2 size={17} /> Delete</button>}
      </div>}
    </div>
    <ErrorNotice message={detail.error} retry={detail.refresh} />
    {(feedback || notice) && <p className="notice" role="status">{feedback || notice}</p>}
    {jobs.map((job) => <JobProgress key={job.id} api={api} jobId={job.id} organizationId={organizationId} onSettled={detail.refresh} />)}
    {!doc && !detail.error && <Loading>Loading document…</Loading>}
    {doc && <>
      {doc.sourceType === 'github' && <RepositoryDetails api={api} id={doc.id} organizationId={organizationId} />}
      <div className="panel">
        <header className="panel-header"><h2>Version history</h2><Status value={doc.status} /></header>
        <ErrorNotice message={action.error} />
        {versions.length === 0 ? <p className="panel-content muted">There are no versions yet.</p> :
          <div className="table-scroll"><table>
            <thead><tr><th scope="col">Version</th><th scope="col">Status</th><th scope="col">Chunks</th><th scope="col">Created</th>
              {permissions.write && <th scope="col">Actions</th>}</tr></thead>
            <tbody>{versions.map((version) => <tr key={version.id}>
              <th scope="row">v{version.versionNumber} {version.isCurrent && <span className="active-version">Active</span>}</th>
              <td><Status value={version.status} />{version.errorMessage && <div className="version-error">{version.errorMessage}</div>}</td>
              <td>{version.chunkCount ?? '—'}</td><td>{formatDate(version.createdAt)}</td>
              {permissions.write && <td><div className="actions">
                {version.status === 'ready' && !version.isCurrent && <button className="button small" disabled={action.pending}
                  aria-label={`Activate version ${version.versionNumber}`} onClick={() => activate(version)}>Activate</button>}
                {doc.sourceType !== 'github' && (version.status === 'ready' || version.status === 'failed') &&
                  <button className="button small" disabled={action.pending} aria-label={`Re-index version ${version.versionNumber}`}
                    onClick={() => reindex(version)}>Re-index</button>}
              </div></td>}
            </tr>)}</tbody>
          </table></div>}
      </div>
      {versions.length >= 2 && <CompareVersions api={api} path={path} versions={versions} />}
    </>}
    {upload && <IngestionDialog mode="version" api={api} organizationId={organizationId} documentId={id}
      close={() => setUpload(false)} onQueued={(jobId, docId) => { setUpload(false); setFeedback(''); track(jobId, docId); detail.refresh(); }} />}
    {removing && doc && <Dialog title="Delete document" close={() => setRemoving(false)} busy={remove.pending}>
      <p>Delete <strong>{doc.name}</strong> and all of its indexed versions from this workspace?</p>
      <ErrorNotice message={remove.error} />
      <footer className="actions">
        <button className="button" autoFocus onClick={() => setRemoving(false)} disabled={remove.pending}>Cancel</button>
        <button className="button danger" disabled={remove.pending} onClick={() => {
          void remove.run((signal) => api(path, { method: 'DELETE', signal }), deleted);
        }}>{remove.pending ? 'Deleting…' : 'Delete document'}</button>
      </footer>
    </Dialog>}
  </section>;
}

const repoSchema = z.object({ data: z.object({
  organizationId: z.string(), repoOwner: z.string().optional(), repoName: z.string().optional(),
  repoRef: z.string().optional(), commitSha: z.string().optional(), fileCount: z.number().optional(),
}) });

function RepositoryDetails({ api, id, organizationId }: { api: Api; id: string; organizationId: string }) {
  const load = useCallback(async (signal: AbortSignal) => {
    const { data } = repoSchema.parse(await api(`/github/repos/${id}`, { signal }));
    if (data.organizationId !== organizationId) throw new Error('Repository details are unavailable.');
    return data;
  }, [api, id, organizationId]);
  const query = useQuery(load, 5000);
  const repo = query.data;
  return <div className="notice">
    <ErrorNotice message={query.error} retry={query.refresh} />
    {!repo && !query.error && <Loading>Loading repository details…</Loading>}
    {repo && <div className="job-summary"><GitBranch size={17} aria-hidden="true" />
      {repo.repoOwner && repo.repoName && <strong>{repo.repoOwner}/{repo.repoName}</strong>}
      {repo.repoRef && <span>{repo.repoRef}</span>}
      {repo.commitSha && <code title={repo.commitSha}>{repo.commitSha.slice(0, 12)}</code>}
      {repo.fileCount !== undefined && <span>{repo.fileCount} files</span>}
    </div>}
  </div>;
}

function CompareVersions({ api, path, versions }: { api: Api; path: string; versions: DocumentVersionSummary[] }) {
  const [diff, setDiff] = useState<DocumentDiffResponse>();
  const action = useAction();
  return <div className="panel">
    <header className="panel-header"><h2>Compare versions</h2></header>
    <div className="panel-content">
      <form className="actions compare" onSubmit={(event) => {
        event.preventDefault();
        const inputs = new FormData(event.currentTarget);
        const fromVersion = String(inputs.get('from'));
        const toVersion = String(inputs.get('to'));
        setDiff(undefined);
        void action.run(async (signal) => {
          if (fromVersion === toVersion) throw new Error('Select two different versions to compare.');
          const query = new URLSearchParams({ fromVersion, toVersion });
          return DocumentDiffResponseSchema.parse(await api(`${path}/diff?${query}`, { signal }));
        }, setDiff);
      }}>
        <label>From<select name="from" defaultValue={versions[1]?.id}>
          {versions.map((version) => <option key={version.id} value={version.id}>Version {version.versionNumber}</option>)}
        </select></label>
        <label>To<select name="to" defaultValue={versions[0]?.id}>
          {versions.map((version) => <option key={version.id} value={version.id}>Version {version.versionNumber}</option>)}
        </select></label>
        <button className="button" disabled={action.pending}>{action.pending ? 'Comparing…' : 'Compare'}</button>
      </form>
      <ErrorNotice message={action.error} />
      {diff && <>
        <p role="status">{diff.isContentIdentical ? 'The two versions have identical content.' :
          `Version ${diff.fromVersion.versionNumber} to ${diff.toVersion.versionNumber} · +${diff.linesAdded} / −${diff.linesRemoved} lines`}</p>
        {!diff.isContentIdentical && <pre className="source" tabIndex={0}>{diff.unifiedDiff}</pre>}
      </>}
    </div>
  </div>;
}
