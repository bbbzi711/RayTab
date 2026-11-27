import { describe, expect, it, vi } from 'vitest';
import { createWebDavProvider, resolveWebDavFileUrl } from '../../src/sync/providers/webdav';
import { serializeError, storedErrorMessage } from '../../src/lib/errors';

describe('sync provider concurrency guards', () => {
  it('refuses redirected WebDAV reads and writes without exposing server locations or credentials', async () => {
    const password = 'fixture-secret';
    const provider = createWebDavProvider({
      type: 'webdav',
      url: 'https://dav.test/backup.json',
      username: 'user',
      password,
    });
    for (const [status, operation] of [
      [301, () => provider.read()],
      [302, () => provider.read('"v1"')],
      [307, () => provider.write('{}', '"v1"')],
      [308, () => provider.write('{}', null)],
    ] as const) {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(password, {
            status,
            headers: { Location: 'https://other.test/?secret=' + password },
          }),
        ),
      );
      await expect(operation()).rejects.toMatchObject({
        code: 'invalid',
        translationKey: 'errors.sync.redirectBlocked',
      });
    }
  });

  it('checks an exact ETag and reads a body only when the server returns one', async () => {
    const provider = createWebDavProvider({
      type: 'webdav',
      url: 'https://dav.test/backup.json',
      username: 'user',
      password: 'p',
    });
    const unchanged = new Response(null, { status: 304 });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(unchanged)
      .mockResolvedValueOnce(new Response('updated', { headers: { etag: '"v2"' } }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(provider.read('"v1"')).resolves.toBe('not-modified');
    await expect(provider.read('W/"v1"')).resolves.toEqual({ content: 'updated', version: '"v2"' });
    await expect(provider.read('"v2"')).resolves.toBeNull();
    expect(fetchMock.mock.calls.map(([, init]) => init.headers['If-None-Match'])).toEqual([
      '"v1"',
      'W/"v1"',
      '"v2"',
    ]);
  });

  it('rejects a 304 when checking no specific version or attempting a write', async () => {
    const provider = createWebDavProvider({
      type: 'webdav',
      url: 'https://dav.test/backup.json',
      username: 'user',
      password: 'p',
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 304 }));
    vi.stubGlobal('fetch', fetchMock);
    for (const version of [undefined, '*', '"v1", "v2"']) {
      await expect(provider.read(version)).rejects.toMatchObject({
        translationKey: 'errors.sync.invalidRemoteResponse',
      });
      expect(fetchMock.mock.lastCall?.[1].headers['If-None-Match']).toBeUndefined();
    }
    await expect(provider.write('{}', null)).rejects.toMatchObject({
      translationKey: 'errors.sync.invalidRemoteResponse',
    });
  });
  it.each([
    ['https://dav.jianguoyun.com/dav/', 'https://dav.jianguoyun.com/dav/RayTab/raytab.json'],
    ['https://dav.jianguoyun.com/dav', 'https://dav.jianguoyun.com/dav/RayTab/raytab.json'],
    ['https://dav.jianguoyun.com/dav/raytab.json', 'https://dav.jianguoyun.com/dav/raytab.json'],
    ['https://dav.jianguoyun.com/dav/custom/', 'https://dav.jianguoyun.com/dav/custom/raytab.json'],
    ['https://dav.test', 'https://dav.test/raytab.json'],
    ['https://dav.test/RayTab/', 'https://dav.test/RayTab/raytab.json'],
    ['https://dav.test/RayTab/custom.json', 'https://dav.test/RayTab/custom.json'],
    ['https://dav.test/RayTab/backup', 'https://dav.test/RayTab/backup'],
    ['https://dav.test/dav/?version=latest', 'https://dav.test/dav/raytab.json?version=latest'],
  ])('resolves %s to its backup file', (url, target) => {
    expect(resolveWebDavFileUrl(url)).toBe(target);
  });

  it.each([
    'https://dav.jianguoyun.com/tab',
    'file:///raytab.json',
    'http://dav.test/raytab.json',
    'http://127.0.0.1:8080/raytab.json',
    'https://user:password@dav.test/raytab.json',
    'invalid-url',
  ])('rejects an invalid WebDAV URL before any network request (%s)', (url) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(() =>
      createWebDavProvider({ type: 'webdav', url, username: 'user', password: 'password' }),
    ).toThrow(
      expect.objectContaining({
        code: 'invalid',
        translationKey: 'errors.sync.webdavUrlRequired',
      }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { status: 401, method: 'GET', key: 'errors.sync.unauthorized' },
    { status: 403, method: 'PUT', key: 'errors.sync.forbidden' },
  ])(
    'distinguishes HTTP $status during $method without exposing response or credentials',
    async ({ status, method, key }) => {
      const secret = 'private-fixture-app-password';
      const provider = createWebDavProvider({
        type: 'webdav',
        url: 'https://dav.test/private-file.json',
        username: 'private-fixture-user',
        password: secret,
      });
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response(`Server echoed ${secret}`, { status })),
      );
      const operation = method === 'GET' ? provider.read() : provider.write('{}', 'previous');
      let failure: unknown;
      try {
        await operation;
      } catch (reason) {
        failure = reason;
      }
      expect(failure).toMatchObject({ code: 'auth', translationKey: key });
      const stored = serializeError(failure);
      expect(stored).toEqual({ code: key, values: { status, method } });
      const message = storedErrorMessage(stored);
      expect(message).toContain(`HTTP ${status}`);
      expect(message).toContain(method);
      expect(JSON.stringify(stored)).not.toContain(secret);
      expect(message).not.toContain('private-fixture');
      expect(message).not.toContain('private-file');
    },
  );

  it.each([false, true])(
    'conditionally creates a missing Nutstore backup in an existing folder (another device has created the file: %s)',
    async (alreadyCreated) => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 404 }))
        .mockResolvedValueOnce(new Response(null, { status: 405 }))
        .mockResolvedValueOnce(
          alreadyCreated
            ? new Response('{}', { headers: { etag: 'other-device' } })
            : new Response(null, { status: 404 }),
        )
        .mockResolvedValueOnce(new Response(null, { status: 201, headers: { etag: 'created' } }));
      vi.stubGlobal('fetch', fetchMock);
      const provider = createWebDavProvider({
        type: 'webdav',
        url: 'https://dav.jianguoyun.com/dav/',
        username: 'user',
        password: 'password',
      });
      await expect(provider.read()).resolves.toBeNull();
      if (alreadyCreated) {
        await expect(provider.write('{}', null)).rejects.toMatchObject({ code: 'conflict' });
        expect(fetchMock.mock.calls.some(([, init]) => init.method === 'PUT')).toBe(false);
      } else {
        await expect(provider.write('{}', null)).resolves.toBe('created');
        expect(fetchMock.mock.lastCall?.[1]).toMatchObject({
          method: 'PUT',
          headers: { 'If-None-Match': '*' },
        });
      }
    },
  );

  it('returns a new ETag after a conditional write and rejects a stale write', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 200, headers: { etag: 'next' } }))
      .mockResolvedValueOnce(new Response(null, { status: 412 }));
    vi.stubGlobal('fetch', fetchMock);
    const provider = createWebDavProvider({
      type: 'webdav',
      url: 'https://dav.test/raytab.json',
      username: 'u',
      password: 'p',
    });
    await expect(provider.write('{}', 'previous')).resolves.toBe('next');
    expect(fetchMock.mock.calls[0][1].headers['If-Match']).toBe('previous');
    await expect(provider.write('{}', 'stale')).rejects.toMatchObject({
      code: 'conflict',
      translationKey: 'messages.theRemoteContentWasUpdatedByAnotherDevice',
    });
  });
});
