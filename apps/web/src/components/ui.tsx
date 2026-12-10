import { useEffect, useId, useRef, type ReactNode } from 'react';
import { AlertCircle, FolderOpen, Layers, X } from 'lucide-react';

export function Brand() {
  return <div className="brand"><span className="brand-icon"><Layers size={21} aria-hidden="true" /></span> DevDocs AI</div>;
}

export function ErrorNotice({ message, retry }: { message?: string | undefined; retry?: (() => void) | undefined }) {
  if (!message) return null;
  return <div className="notice error" role="alert">
    <AlertCircle size={18} aria-hidden="true" /><span>{message}</span>
    {retry && <button className="button small" onClick={retry}>Retry</button>}
  </div>;
}

export function Loading({ children }: { children: ReactNode }) {
  return <p className="loading" role="status">{children}</p>;
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="empty"><FolderOpen size={25} aria-hidden="true" /><h2>{title}</h2><p>{children}</p></div>;
}

export function Status({ value }: { value: string }) {
  return <span className={`status status-${value}`}>{value}</span>;
}

export function Dialog({ title, close, busy = false, children }: {
  title: string; close: () => void; busy?: boolean; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current!;
    const opener = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return <dialog ref={dialog} aria-labelledby={titleId} onCancel={(event) => {
    event.preventDefault();
    if (!busy) close();
  }}>
    <header className="dialog-header"><h2 id={titleId}>{title}</h2>
      <button className="icon-button" aria-label="Close dialog" disabled={busy} onClick={close}><X size={20} /></button>
    </header>
    {children}
  </dialog>;
}

export function formatDate(date: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(date));
}
