import { useCallback, useState } from 'react';
import { Plus, Send } from 'lucide-react';
import {
  ChatMessageTurnResponseSchema, ChatSessionDetailResponseSchema, ChatSessionListResponseSchema,
  ChatSessionResponseSchema, type ChatMessageResponse, type ChatMessageTurnResponse,
} from '@devdocs/shared';
import { Empty, ErrorNotice, Loading } from '../components/ui';
import type { Api } from '../lib/api';
import { useAction, useQuery } from '../lib/requests';
import { sourceReference, type SourceReference } from './contracts';
import { Diagnostics } from './Search';
import { Feedback } from './Feedback';
import { sourceLocation, SourceViewer } from './SourceViewer';

export function ChatPage({ api, organizationId }: { api: Api; organizationId: string }) {
  const [selected, setSelected] = useState<string>();
  const [page, setPage] = useState(1);
  const action = useAction();
  const load = useCallback(async (signal: AbortSignal) => {
    const data = ChatSessionListResponseSchema.parse(await api(
      `/chat/sessions?organizationId=${organizationId}&page=${page}`, { signal },
    ));
    if (data.sessions.some((session) => session.organizationId !== organizationId)) {
      throw new Error('Conversation history is unavailable for this workspace.');
    }
    return data;
  }, [api, organizationId, page]);
  const list = useQuery(load);

  return <section aria-labelledby="chat-title">
    <div className="page-heading"><div><h1 id="chat-title">Chat</h1><p>Ask questions and inspect the sources behind each answer.</p></div>
      <button className="button primary" disabled={action.pending} onClick={() => {
        void action.run(async (signal) => {
          const session = ChatSessionResponseSchema.parse(await api('/chat/sessions', {
            method: 'POST', body: { organizationId }, signal,
          }));
          if (session.organizationId !== organizationId) throw new Error('The conversation is unavailable in this workspace.');
          return session;
        }, (session) => { setSelected(session.id); setPage(1); list.refresh(); });
      }}><Plus size={17} /> {action.pending ? 'Creating…' : 'New conversation'}</button>
    </div>
    <ErrorNotice message={action.error} />
    <div className="chat-layout">
      <aside className="panel" aria-label="Conversation history">
        <header className="panel-header"><h2>Conversations</h2></header>
        <div className="panel-content conversation-list">
          <ErrorNotice message={list.error} retry={list.refresh} />
          {!list.data && !list.error && <Loading>Loading conversations…</Loading>}
          {list.data?.sessions.length === 0 && <p className="muted">No conversations yet.</p>}
          {list.data?.sessions.map((session) => <button className="conversation-button" key={session.id}
            aria-current={session.id === selected ? 'true' : undefined} onClick={() => setSelected(session.id)}>{session.title}</button>)}
          {list.data && (page > 1 || list.data.totalPages > 1) && <div className="actions">
            <button className="button small" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
            <button className="button small" disabled={page >= list.data.totalPages} onClick={() => setPage(page + 1)}>Next</button>
          </div>}
        </div>
      </aside>
      {selected ? <Conversation key={selected} id={selected} api={api} organizationId={organizationId} onChange={list.refresh} /> :
        <div className="panel"><Empty title="Open a conversation">Start a new conversation or choose one from your history.</Empty></div>}
    </div>
  </section>;
}

function Conversation({ id, api, organizationId, onChange }: {
  id: string; api: Api; organizationId: string; onChange: () => void;
}) {
  const [draft, setDraft] = useState('');
  const [retry, setRetry] = useState<{ requestId: string; content: string }>();
  const [turn, setTurn] = useState<ChatMessageTurnResponse>();
  const [source, setSource] = useState<SourceReference>();
  const path = `/chat/sessions/${id}`;
  const load = useCallback(async (signal: AbortSignal) => {
    const detail = ChatSessionDetailResponseSchema.parse(await api(`${path}?organizationId=${organizationId}`, { signal }));
    if (detail.session.id !== id || detail.session.organizationId !== organizationId ||
      detail.messages.some((message) => message.sessionId !== id)) {
      throw new Error('The conversation is unavailable in this workspace.');
    }
    return detail;
  }, [api, id, organizationId, path]);
  const history = useQuery(load);
  const send = useAction();
  const messages = [...(history.data?.messages ?? [])];
  if (turn) {
    for (const message of [turn.userMessage, turn.assistantMessage]) {
      if (!messages.some((known) => known.id === message.id)) messages.push(message);
    }
  }

  function sendQuestion(question: { requestId: string; content: string }) {
    void send.run(async (signal) => {
      setRetry(question);
      setDraft('');
      try {
        const response = ChatMessageTurnResponseSchema.parse(await api(`${path}/messages`, {
          method: 'POST', body: question, signal,
        }));
        if (response.userMessage.sessionId !== id || response.assistantMessage.sessionId !== id) {
          throw new Error('This answer belongs to an unavailable conversation.');
        }
        return { ...response, assistantMessage: { ...response.assistantMessage, citations: response.citations } };
      } finally {
        if (!signal.aborted) { history.refresh(); onChange(); }
      }
    }, (response) => {
      setRetry(undefined);
      setTurn(response);
    });
  }

  return <div className="panel conversation">
    <header className="panel-header"><h2>{history.data?.session.title ?? 'Conversation'}</h2>
      <button className="button small" onClick={history.refresh} disabled={send.pending}>Refresh history</button>
    </header>
    <div className="panel-content">
      <ErrorNotice message={history.error} retry={history.refresh} />
      {!history.data && !history.error && <Loading>Loading conversation…</Loading>}
      {history.data && messages.length === 0 && <Empty title="Ask your first question">
        Answers can cite ready documents and repository files in this workspace.
      </Empty>}
      {messages.length > 0 && <ol className="messages" aria-label="Messages">{messages.map((message) => (
        <Message key={message.id} message={message} open={setSource} api={api} organizationId={organizationId}
          insufficientEvidence={message.insufficientEvidence ?? (turn?.assistantMessage.id === message.id && turn.insufficientEvidence)} />
      ))}</ol>}
      {turn && <Diagnostics mode={turn.retrieval.retriever} candidates={turn.retrieval.candidateCount} latency={turn.latency} />}
      {send.pending && <Loading>Finding evidence and composing an answer…</Loading>}
      <ErrorNotice message={send.error} />
      {send.error && retry && <div className="actions">
        <button className="button small" disabled={send.pending} onClick={() => sendQuestion(retry)}>Retry same question</button>
        <button className="text-button" onClick={() => setRetry(undefined)}>Dismiss retry</button>
      </div>}
      {history.data && <form className="form composer" onSubmit={(event) => {
        event.preventDefault();
        const content = draft.trim();
        if (!content || send.pending || retry) return;
        sendQuestion({ requestId: crypto.randomUUID(), content });
      }}>
        <label>Question<textarea rows={3} maxLength={4000} required value={draft}
          onChange={(event) => setDraft(event.target.value)} placeholder="How does this service handle retries?" /></label>
        <div className="actions"><button className="button primary" disabled={send.pending || !!retry || !draft.trim()}><Send size={16} /> Send question</button></div>
      </form>}
    </div>
    {source && <SourceViewer api={api} organizationId={organizationId} reference={source} close={() => setSource(undefined)} />}
  </div>;
}

function Message({ message, insufficientEvidence, open, api, organizationId }: {
  message: ChatMessageResponse; insufficientEvidence: boolean; open: (source: SourceReference) => void;
  api: Api; organizationId: string;
}) {
  const citations = message.citations ?? [];
  return <li className={`message message-${message.role}`}>
    <h3>{message.role === 'user' ? 'You' : message.role === 'assistant' ? 'DevDocs AI' : 'System'}</h3>
    {insufficientEvidence && <p className="evidence-state">Insufficient evidence</p>}
    <div className="answer-text">{message.content}</div>
    {message.role === 'assistant' && !insufficientEvidence && citations.length === 0 && <p className="muted">No validated citations for this answer.</p>}
    {citations.length > 0 && <ul className="citation-list" aria-label="Citations">
      {citations.map((citation) => {
        const reference = sourceReference(citation);
        return <li key={citation.id ?? citation.citationNumber}>
          {reference ? <button className="button small" onClick={() => open(reference)}>
            [{citation.citationNumber}] {citation.documentName}
          </button> : <span className="citation-unavailable">[{citation.citationNumber}] {citation.documentName} · Source unavailable</span>}
          {sourceLocation(citation) && <p className="muted">{sourceLocation(citation)}</p>}
        </li>;
      })}
    </ul>}
    {message.role === 'assistant' && <Feedback api={api} organizationId={organizationId} messageId={message.id} initial={message.feedback} />}
  </li>;
}
