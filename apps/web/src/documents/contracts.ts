import { z } from 'zod';
import {
  AsyncJobResponseSchema, DocumentResponseSchema, hasMinimumRole,
  type OrganizationRole,
} from '@devdocs/shared';

export const documentListSchema = z.object({
  documents: z.array(DocumentResponseSchema), total: z.number(), totalPages: z.number(),
});

export const ingestionResultSchema = AsyncJobResponseSchema.pick({
  jobId: true, documentId: true,
}).extend({ documentId: z.string().uuid() });

export type TrackedJob = { id: string; documentId: string };

export function documentPermissions(role?: OrganizationRole) {
  return { write: !!role && hasMinimumRole(role, 'member'), delete: role === 'admin' };
}

export function uploadForm(file: File, organizationId: string, name = '') {
  if (!/\.(pdf|md|markdown|txt)$/i.test(file.name)) throw new Error('Choose a PDF, Markdown, or text file.');
  if (!file.size) throw new Error('Choose a file that contains text.');
  const data = new FormData();
  data.set('organizationId', organizationId);
  if (name.trim()) data.set('name', name.trim());
  data.set('file', file);
  return data;
}

export const sourceLabels = { pdf: 'PDF', markdown: 'Markdown', text: 'Plain text', github: 'GitHub' };
