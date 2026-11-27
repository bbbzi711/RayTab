import { AppError, type ErrorValues } from '@/lib/errors';
import { z } from '@/lib/zod';

export type RemoteFile = { content: string; version: string | null };
export class SyncProviderError extends AppError {
  constructor(
    message: string,
    public readonly code: 'auth' | 'not-found' | 'conflict' | 'network' | 'invalid',
    values: ErrorValues = {},
  ) {
    super(message, values);
  }
}
export interface SyncProvider {
  read(ifNoneMatch?: string): Promise<RemoteFile | null | 'not-modified'>;
  write(content: string, expectedVersion: string | null): Promise<string | null>;
}
export const syncConnectionSchema = z.object({
  type: z.literal('webdav'),
  url: z.string(),
  username: z.string(),
  password: z.string(),
});
export type SyncConnection = z.infer<typeof syncConnectionSchema>;
