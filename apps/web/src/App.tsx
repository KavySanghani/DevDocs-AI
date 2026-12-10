import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChartNoAxesColumn, FileText, LogOut, MessageSquareText, Plus, Search } from 'lucide-react';
import {
  CreateOrganizationRequestSchema, OrganizationResponseSchema, UserResponseSchema, type AuthResponse,
  type OrganizationResponse,
} from '@devdocs/shared';
import { z } from 'zod';
import { Auth } from './components/Auth';
import { Brand, Dialog, ErrorNotice, Loading } from './components/ui';
import { createApi, type Api } from './lib/api';
import { useAction, useQuery } from './lib/requests';
import { Documents } from './documents/Documents';
import { ChatPage } from './knowledge/Chat';
import { SearchPage } from './knowledge/Search';
import { Analytics } from './analytics/Analytics';

const navigation = [
  { view: 'documents', label: 'Documents', Icon: FileText },
  { view: 'search', label: 'Search', Icon: Search },
  { view: 'chat', label: 'Chat', Icon: MessageSquareText },
  { view: 'analytics', label: 'Analytics', Icon: ChartNoAxesColumn },
] as const;

function getView() {
  return navigation.find((item) => window.location.hash === `#${item.view}`)?.view ?? 'documents';
}

const profileSchema = z.object({ user: UserResponseSchema, organizations: z.array(OrganizationResponseSchema) });

export const App = () => {
  const [auth, setAuth] = useState<{ session?: AuthResponse & { endsAt: number }; notice: string }>({ notice: '' });
  const { session, notice } = auth;
  const endSession = useCallback((token: string, message: string) => {
    setAuth((current) => current.session?.token === token ? { notice: message } : current);
  }, []);
  const token = session?.token;
  const api = useMemo(() => createApi(token, () => {
    if (token) endSession(token, 'Your session ended. Sign in to continue.');
  }), [token, endSession]);

  useEffect(() => {
    if (!session) return;
    const expiry = window.setTimeout(() => endSession(session.token, 'Your session expired. Sign in to continue.'),
      Math.max(0, session.endsAt - Date.now()));
    return () => window.clearTimeout(expiry);
  }, [endSession, session]);

  return session ? <Workspace key={session.user.id} api={api} onLogout={() => endSession(session.token, '')} /> :
    <Auth notice={notice} onSession={(next) => {
      setAuth({ session: { ...next, endsAt: Date.now() + next.expiresIn * 1000 }, notice: '' });
    }} />;
};

function Workspace({ api, onLogout }: { api: Api; onLogout: () => void }) {
  const [requestedView, setView] = useState(getView);
  useEffect(() => {
    const update = () => setView(getView());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  const [selected, setSelected] = useState<string>();
  const [created, setCreated] = useState<OrganizationResponse>();
  const [creating, setCreating] = useState(false);
  const action = useAction();
  const load = useCallback(async (signal: AbortSignal) => profileSchema.parse(await api('/auth/me', { signal })), [api]);
  const profile = useQuery(load);
  const known = profile.data?.organizations ?? [];
  const organizations = created && !known.some((organization) => organization.id === created.id) ? [...known, created] : known;
  const organization = organizations.find((item) => item.id === selected) ?? organizations[0];
  const admin = organization?.role === 'admin';
  const view = requestedView === 'analytics' && !admin ? 'documents' : requestedView;

  return <div className="workspace-shell">
    <a className="skip-link" href="#workspace-content" onClick={(event) => {
      event.preventDefault();
      document.getElementById('workspace-content')?.focus();
    }}>Skip to workspace content</a>
    <header className="topbar"><Brand /><div className="account">
      <span>{profile.data?.user.email}</span>
      <button className="button small" disabled={action.pending} onClick={() => {
        void action.run((signal) => api('/auth/logout', { method: 'POST', signal }), onLogout);
      }}><LogOut size={16} /> {action.pending ? 'Signing out…' : 'Sign out'}</button>
    </div></header>
    <aside className="sidebar">
      <div className="workspace-picker">
        <label>Workspace<select value={organization?.id ?? ''} onChange={(event) => setSelected(event.target.value)}>
          {!organization && <option value="">No workspace</option>}
          {organizations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        {organization?.role && <span className="role-label">{organization.role}</span>}
        <button className="text-button" onClick={() => setCreating(true)}><Plus size={16} /> New workspace</button>
      </div>
      {organization && <nav aria-label="Workspace navigation">
         {navigation.filter((item) => admin || item.view !== 'analytics').map(({ view: item, label, Icon }) => <a className="nav-item" key={item} href={`#${item}`}
          aria-current={view === item ? 'page' : undefined}><Icon size={18} aria-hidden="true" /> {label}</a>)}
      </nav>}
    </aside>
    <main id="workspace-content" tabIndex={-1}>
      <ErrorNotice message={action.error} />
      <ErrorNotice message={profile.error} retry={profile.refresh} />
      {!profile.data && !profile.error && <Loading>Loading workspace…</Loading>}
       {organization && view === 'documents' && <Documents key={organization.id} organization={organization} api={api} />}
      {organization && view === 'search' && <SearchPage key={organization.id} organizationId={organization.id} api={api} />}
      {organization && view === 'chat' && <ChatPage key={organization.id} organizationId={organization.id} api={api} />}
      {organization && admin && view === 'analytics' && <Analytics key={organization.id} organizationId={organization.id} api={api} />}
      {profile.data && !organization && <section className="panel panel-content onboarding">
        <h1>Create your first workspace</h1>
        <p className="muted">A workspace holds your team’s documents and repositories.</p>
        <button className="button primary" onClick={() => setCreating(true)}><Plus size={17} /> Create workspace</button>
      </section>}
    </main>
    {creating && <NewWorkspace api={api} close={() => setCreating(false)} done={(item) => {
      setCreated(item);
      setSelected(item.id);
      setCreating(false);
      profile.refresh();
    }} />}
  </div>;
}

function NewWorkspace({ api, close, done }: { api: Api; close: () => void; done: (organization: OrganizationResponse) => void }) {
  const action = useAction();
  return <Dialog title="New workspace" close={close} busy={action.pending}>
    <form className="form" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      void action.run(async (signal) => {
        const result = CreateOrganizationRequestSchema.safeParse({ name: String(data.get('name')).trim() });
        if (!result.success) throw new Error(result.error.issues[0]?.message);
        const response = await api<{ organization: unknown }>('/organizations', { method: 'POST', body: result.data, signal });
        return OrganizationResponseSchema.parse(response.organization);
      }, done);
    }}>
      <label>Workspace name<input name="name" placeholder="Platform Engineering" minLength={2} maxLength={100} required autoFocus /></label>
      <ErrorNotice message={action.error} />
      <footer className="actions">
        <button type="button" className="button" disabled={action.pending} onClick={close}>Cancel</button>
        <button className="button primary" disabled={action.pending}>{action.pending ? 'Creating…' : 'Create workspace'}</button>
      </footer>
    </form>
  </Dialog>;
}
