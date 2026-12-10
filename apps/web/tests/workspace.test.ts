import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../src/lib/api';
import { documentPermissions, uploadForm } from '../src/documents/contracts';

afterEach(() => vi.unstubAllGlobals());

describe('workspace permissions', () => {
  it.each([
    [undefined, false, false], ['viewer', false, false],
    ['member', true, false], ['admin', true, true],
  ] as const)('maps %s to document and delete actions', (role, write, remove) => {
    expect(documentPermissions(role)).toEqual({ write, delete: remove });
  });
});

describe('document upload', () => {
  it('sends workspace and name before the file for the multipart route', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ jobId: 'accepted' }, { status: 202 }));
    vi.stubGlobal('fetch', fetch);
    const file = new File(['# Runbook'], 'ops.md', { type: 'text/markdown' });
    const form = uploadForm(file, 'workspace-id', ' Ops ');
    const signal = new AbortController().signal;

    await expect(createApi('access-token')('/documents?async=true', { method: 'POST', body: form, signal }))
      .resolves.toEqual({ jobId: 'accepted' });

    expect(Array.from(form.keys())).toEqual(['organizationId', 'name', 'file']);
    expect(form.get('name')).toBe('Ops');
    expect(form.get('file')).toBe(file);
    const [path, request] = fetch.mock.calls[0]!;
    expect(path).toMatch(/\/api\/documents\?async=true$/);
    expect(request).toMatchObject({ method: 'POST', body: form, signal, credentials: 'omit' });
    expect(request.headers.get('Authorization')).toBe('Bearer access-token');
    expect(request.headers.has('Content-Type')).toBe(false);
  });

  it('rejects unsupported and empty files before sending them', () => {
    expect(() => uploadForm(new File(['data'], 'archive.zip'), 'workspace-id')).toThrow('Choose a PDF');
    expect(() => uploadForm(new File([], 'notes.txt'), 'workspace-id')).toThrow('contains text');
  });
});

describe('API errors', () => {
  it('ends the current authenticated session on an unauthorized response', async () => {
    const endSession = vi.fn();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      error: { code: 'TOKEN_REVOKED', message: 'Token revoked', statusCode: 401 },
    }, { status: 401 })));

    await expect(createApi('access-token', endSession)('/auth/me'))
      .rejects.toMatchObject({ code: 'TOKEN_REVOKED', message: 'Token revoked' });
    expect(endSession).toHaveBeenCalledOnce();
  });

  it('reports connectivity failures and hides internal server details', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('failed')).mockResolvedValueOnce(
      Response.json({ error: { code: 'INTERNAL', message: 'Internal details', statusCode: 500 } }, { status: 500 }),
    );
    vi.stubGlobal('fetch', fetch);

    await expect(createApi()('/documents')).rejects.toMatchObject({ status: 0 });
    await expect(createApi()('/documents')).rejects.toThrow('DevDocs could not complete this request');
  });
});
