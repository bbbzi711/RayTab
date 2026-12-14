import { z } from '@/lib/zod';
import { syncConflictSchema } from './merge';

const storedErrorSchema = z.object({
  code: z.string(),
  values: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});
export const syncStatusSchema = z.object({
  schemaVersion: z.literal(1),
  conflicts: z.array(syncConflictSchema),
  recovery: z
    .object({
      groupId: z.string().min(1),
      sites: z.number().int().nonnegative(),
      folders: z.number().int().nonnegative(),
      createdGroup: z.boolean(),
    })
    .optional(),
  lastSuccess: z.string().optional(),
  lastError: storedErrorSchema.optional(),
  automaticPaused: z.boolean().optional(),
  retryCount: z.number().int().nonnegative().optional(),
  nextRetryAt: z.string().optional(),
});
export type SyncStatus = z.infer<typeof syncStatusSchema>;
