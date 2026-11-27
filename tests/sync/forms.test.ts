import { describe, expect, it } from 'vitest';
import { createSyncDraftSchema } from '../../src/features/settings/SyncSettings';

const draft = {
  url: 'https://dav.example.test/raytab.json',
  username: 'user',
  password: 'connection-password',
  automatic: true,
  includePrivate: true,
  privatePassword: 'private-password',
};

describe('sync connection form', () => {
  it('reports an invalid server on the address field and accepts the corrected draft', () => {
    const schema = createSyncDraftSchema(false);
    expect(schema.safeParse({ ...draft, url: 'http://dav.example.test' }).error?.issues).toEqual([
      expect.objectContaining({ path: ['url'], message: 'settings.syncInvalidUrl' }),
    ]);
    expect(schema.parse(draft)).toEqual(draft);
  });

  it('allows a locked user to save a normal-only connection and requires an unlock for private data', () => {
    const schema = createSyncDraftSchema(true);
    expect(schema.safeParse(draft).error?.issues).toEqual([
      expect.objectContaining({
        path: ['privatePassword'],
        message: 'settings.unlockPrivateForSync',
      }),
    ]);
    const normal = { ...draft, includePrivate: false, privatePassword: '' };
    expect(schema.parse(normal)).toEqual(normal);
  });

  it('allows daily encrypted sync after unlocking with a valid sync password', () => {
    const schema = createSyncDraftSchema(false, true);
    expect(schema.safeParse({ ...draft, privatePassword: '12345' }).error?.issues).toEqual([
      expect.objectContaining({ path: ['privatePassword'], message: 'settings.passwordLength' }),
    ]);
    const encrypted = { ...draft, privatePassword: '123456' };
    expect(schema.parse(encrypted)).toEqual(encrypted);
    expect(schema.parse({ ...encrypted, automatic: false }).automatic).toBe(false);
  });
});
