import { decodeResources } from '@/features/backup/backup';
import { resourceSchema, type Payload } from '@/features/backup/group-codec';
import { AppError } from '@/lib/errors';
import { z } from '@/lib/zod';
import { decryptJson, encryptedEnvelopeSchema, encryptJson } from '@/security/crypto';
import { spaceResourceIds } from '@/storage/model';
import { repository } from '@/storage/repository';
import { conflictResourceId } from './conflict-assets';
import {
  applyConflictValue,
  createSyncConflict,
  syncConflictSchema,
  type SyncConflict,
} from './merge';

type GroupedCopy = {
  id: string;
  field: 'protected-group' | 'protected-settings';
  changes: SyncConflict[];
};

// Bind each envelope to the group shown in settings. Only the fields that
// actually collided, and the assets needed to restore them, leave memory.
const protectedCopySchema = z.object({
  type: z.literal('raytab-protected-copy-v1'),
  id: z.string(),
  field: z.enum(['protected-group', 'protected-settings']),
  changes: z.array(syncConflictSchema).min(1),
  resources: z.array(resourceSchema),
});

export async function sealProtectedCopy(
  copy: GroupedCopy,
  resources: Payload['resources'],
  password: string,
) {
  const ids = new Set(copy.changes.map((change) => conflictResourceId(change, change.local)));
  const envelope = await encryptJson(
    {
      type: 'raytab-protected-copy-v1',
      ...copy,
      resources: resources.filter((resource) => ids.has(resource.id)),
    },
    password,
  );
  return createSyncConflict({
    entity: 'group',
    id: copy.id,
    field: copy.field,
    local: envelope,
    remote: 'remote',
    applied: 'remote',
  });
}

export async function restoreProtectedCopy(conflict: SyncConflict, password?: string) {
  const state = await repository.read();
  if (!state.privateSecurity.protected || state.privateSecurity.locked)
    throw new AppError('messages.unlockThePrivateSpaceFirst');
  if (!password)
    throw new AppError(
      'messages.enterASyncEncryptionPasswordBeforeSyncingTheProtectedPrivateSpace',
    );
  const envelope = encryptedEnvelopeSchema.parse(conflict.local);
  const copy = protectedCopySchema.parse(await decryptJson<unknown>(envelope, password));
  if (copy.id !== conflict.id || copy.field !== conflict.field)
    throw new AppError('errors.sync.conflictChanged');
  // A shared resource ID already has a public blob. Never replace those bytes
  // with a blob decrypted solely to restore the private space.
  const publicAssets = spaceResourceIds(state.spaces.normal, state.normalSettings);
  await repository.update(
    (draft) => {
      if (!draft.privateSecurity.protected || draft.privateSecurity.locked)
        throw new AppError('messages.unlockThePrivateSpaceFirst');
      for (const change of copy.changes) applyConflictValue(draft, 'private', change, change.local);
    },
    decodeResources(copy.resources.filter((resource) => !publicAssets.has(resource.id))),
    state.revision,
  );
}
