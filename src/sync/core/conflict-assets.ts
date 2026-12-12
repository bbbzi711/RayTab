import { siteIconSchema, siteSchema } from '@/storage/model';
import type { SyncConflict } from './merge';

export function conflictResourceId(
  conflict: Pick<SyncConflict, 'entity' | 'id' | 'field'>,
  value: unknown,
) {
  if (conflict.id === 'settings') {
    if (conflict.field === 'wallpaperId' && typeof value === 'string') return value;
  }
  if (conflict.entity !== 'site') return;
  const icon =
    conflict.field === 'icon'
      ? siteIconSchema.parse(value)
      : conflict.field === '*' || (conflict.field === 'deletion' && value != null)
        ? siteSchema.parse(value).icon
        : undefined;
  return icon && 'resourceId' in icon ? icon.resourceId : undefined;
}
