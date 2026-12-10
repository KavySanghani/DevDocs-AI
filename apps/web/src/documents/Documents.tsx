import { useCallback, useState } from 'react';
import { FileText, GitBranch, RefreshCw, Upload } from 'lucide-react';
import type { OrganizationResponse } from '@devdocs/shared';
import type { Api } from '../lib/api';
import { useQuery } from '../lib/requests';
import { Empty, ErrorNotice, formatDate, Loading, Status } from '../components/ui';
import { documentListSchema, documentPermissions, sourceLabels, type TrackedJob } from './contracts';
import { IngestionDialog } from './IngestionDialog';
import { DocumentDetail } from './DocumentDetail';

export function Documents({ organization, api }: { organization: OrganizationResponse; api: Api }) {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string>();
  const [mode, setMode] = useState<'upload' | 'import'>();
  const [jobs, setJobs] = useState<TrackedJob[]>([]);
  const [notice, setNotice] = useState('');
  const permissions = documentPermissions(organization.role);
  const load = useCallback(async (signal: AbortSignal) => documentListSchema.parse(await api(
    `/documents?organizationId=${organization.id}&page=${page}`, { signal },
  )), [api, organization.id, page]);
  const library = useQuery(load, selected ? 0 : 5000);

  function track(id: string, documentId: string) {
    setJobs((previous) => previous.some((job) => job.id === id) ? previous : [...previous, { id, documentId }]);
    setNotice('Request accepted. Follow the ingestion job below.');
    setMode(undefined);
    setSelected(documentId);
  }

  if (selected) return <DocumentDetail key={selected} id={selected} api={api} organizationId={organization.id}
    permissions={permissions} notice={notice} jobs={jobs.filter((job) => job.documentId === selected)}
    track={track} close={() => { setSelected(undefined); setNotice(''); library.refresh(); }}
    deleted={() => { setSelected(undefined); setNotice('Document deleted.'); setPage(1); library.refresh(); }} />;

  return <section aria-labelledby="documents-title">
    <div className="page-heading">
      <div><h1 id="documents-title">Documents</h1><p>Manage the sources indexed in {organization.name}.</p></div>
      {permissions.write && <div className="actions">
        <button className="button" onClick={() => setMode('import')}><GitBranch size={17} /> Import repository</button>
        <button className="button primary" onClick={() => setMode('upload')}><Upload size={17} /> Upload document</button>
      </div>}
    </div>
    {notice && <p role="status" className="notice">{notice}</p>}
    <ErrorNotice message={library.error} retry={library.refresh} />
    {!library.data && !library.error && <Loading>Loading documents…</Loading>}
    {library.data && <div className="panel">
      <header className="panel-header"><h2>Library <span>{library.data.total}</span></h2>
        <button className="icon-button" onClick={library.refresh} aria-label="Refresh documents"><RefreshCw size={17} /></button>
      </header>
      {library.data.documents.length === 0 ? <Empty title="No documents here">
        {page === 1 && permissions.write ? 'Upload a document or import a public repository to get started.' : 'There are no indexed sources on this page.'}
      </Empty> : <div className="table-scroll"><table>
        <thead><tr><th scope="col">Name</th><th scope="col">Source</th><th scope="col">Version</th><th scope="col">Status</th><th scope="col">Chunks</th><th scope="col">Added</th></tr></thead>
        <tbody>{library.data.documents.map((doc) => <tr key={doc.id}>
          <th scope="row"><button className="text-button item-link" onClick={() => { setNotice(''); setSelected(doc.id); }}>
            {doc.sourceType === 'github' ? <GitBranch size={17} /> : <FileText size={17} />} {doc.name}
          </button></th>
          <td>{sourceLabels[doc.sourceType]}</td><td>{doc.currentVersion ? `v${doc.currentVersion.versionNumber}` : '—'}</td>
          <td><Status value={doc.status} /></td><td>{doc.currentVersion?.chunkCount ?? '—'}</td><td>{formatDate(doc.createdAt)}</td>
        </tr>)}</tbody>
      </table></div>}
      {(page > 1 || library.data.totalPages > 1) && <footer className="pagination">
        <button className="button small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page} of {library.data.totalPages}</span>
        <button className="button small" disabled={page >= library.data.totalPages} onClick={() => setPage(page + 1)}>Next</button>
      </footer>}
    </div>}
    {mode && <IngestionDialog api={api} organizationId={organization.id} mode={mode} close={() => setMode(undefined)} onQueued={track} />}
  </section>;
}
