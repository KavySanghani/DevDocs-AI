import { GitHubImportRequestSchema } from '@devdocs/shared';
import type { Api } from '../lib/api';
import { useAction } from '../lib/requests';
import { Dialog, ErrorNotice } from '../components/ui';
import { ingestionResultSchema, uploadForm } from './contracts';

export function IngestionDialog({ mode, api, organizationId, documentId, onQueued, close }: {
  mode: 'upload' | 'import' | 'version';
  api: Api;
  organizationId: string;
  documentId?: string;
  onQueued: (jobId: string, documentId: string) => void;
  close: () => void;
}) {
  const action = useAction();
  const isImport = mode === 'import';
  const title = isImport ? 'Import repository' : mode === 'version' ? 'Upload new version' : 'Upload document';
  return <Dialog title={title} close={close} busy={action.pending}>
    <form className="form" onSubmit={(event) => {
      event.preventDefault();
      const inputs = new FormData(event.currentTarget);
      void action.run(async (signal) => {
        if (isImport) {
          const repoUrl = String(inputs.get('repoUrl')).trim();
          const ref = String(inputs.get('ref')).trim();
          const body = GitHubImportRequestSchema.parse({ repoUrl, ref: ref || undefined, organizationId });
          return ingestionResultSchema.parse(await api('/github/import', { method: 'POST', body, signal }));
        }
        const file = inputs.get('file');
        if (!(file instanceof File)) throw new Error('Choose a file to upload.');
        const body = uploadForm(file, organizationId, String(inputs.get('name') ?? ''));
        const path = documentId ? `/documents/${documentId}/versions` : '/documents';
        return ingestionResultSchema.parse(await api(`${path}?async=true`, { method: 'POST', body, signal }));
      }, ({ jobId, documentId: target }) => onQueued(jobId, target));
    }}>
      {isImport ? <>
        <p className="muted">Import source files from a public GitHub repository.</p>
        <label>Repository URL<input name="repoUrl" type="url" placeholder="https://github.com/owner/repository" required /></label>
        <label>Branch, tag, or commit <span className="muted">(optional)</span><input name="ref" maxLength={255} placeholder="Default branch" /></label>
      </> : <>
        <label>File<input name="file" type="file" accept=".pdf,.md,.markdown,.txt" required /></label>
        {mode === 'upload' && <label>Display name <span className="muted">(optional)</span><input name="name" maxLength={255} /></label>}
      </>}
      <ErrorNotice message={action.error} />
      <footer className="actions">
        <button className="button" type="button" disabled={action.pending} onClick={close}>Cancel</button>
        <button className="button primary" disabled={action.pending}>{action.pending ? 'Submitting…' : title}</button>
      </footer>
    </form>
  </Dialog>;
}
