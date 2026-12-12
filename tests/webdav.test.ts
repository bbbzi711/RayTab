import { expect, it, vi } from 'vitest';
import { createWebDavProvider } from '@/sync/providers/webdav';

const config = {
  type: 'webdav',
  url: 'https://dav.test:9443/my%20folder/',
  username: '用户',
  password: '密码🔑',
} as const;
const nutstore = 'https://dav.jianguoyun.com/dav/';

function mockServer(...responses: Response[]) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => responses.shift()!);
  vi.stubGlobal('fetch', fetch);
  return {
    fetch,
    methods: () => fetch.mock.calls.map(([, init]) => init?.method ?? 'GET'),
    headers: (index: number) => new Headers(fetch.mock.calls[index][1]?.headers),
  };
}

it('uses UTF-8 Basic auth and the exact Nutstore tag on write without conditional GET', async () => {
  const tag = 'd4f0-abc.12';
  const { headers, fetch } = mockServer(
    new Response('old', { headers: { etag: tag } }),
    new Response('old', { headers: { etag: tag } }),
    new Response(null, { status: 204 }),
  );
  const dav = createWebDavProvider({ ...config, url: nutstore });
  expect(await dav.read()).toEqual({ content: 'old', version: tag });
  expect(await dav.read(tag)).toBe('not-modified');
  await dav.write('new', tag);
  expect(fetch.mock.calls[0][0]).toBe(nutstore + 'RayTab/raytab.json');
  expect(headers(0).get('Authorization')).toBe(
    'Basic ' + Buffer.from('用户:密码🔑').toString('base64'),
  );
  expect(headers(1).has('If-None-Match')).toBe(false);
  expect(headers(2).get('If-Match')).toBe(tag);
});

it('rechecks the Nutstore directory on concurrent creation', async () => {
  const server = mockServer(new Response(null, { status: 405 }), new Response('other'));
  const dav = createWebDavProvider({ ...config, url: nutstore });
  await expect(dav.write('new', null)).rejects.toMatchObject({ code: 'conflict' });
  expect(server.methods()).toEqual(['MKCOL', 'GET']);
});

const token = '<urn:uuid:abc-123>';
const locked = () => new Response(null, { headers: { 'Lock-Token': token } });
it.each(['W/"weak"', '', 'opaque'])(
  'locks and verifies the full version when the tag is %s',
  async (etag) => {
    const read = () => new Response('old', { headers: { etag } });
    const server = mockServer(
      read(),
      locked(),
      read(),
      new Response(null, { status: 204 }),
      new Response(null, { status: 204 }),
    );
    const dav = createWebDavProvider(config);
    const file = await dav.read();
    if (!file || file === 'not-modified') throw Error();
    expect(file.version).toMatch(/^sha256:/);
    await dav.write('new', file.version);
    expect(server.methods()).toEqual(['GET', 'LOCK', 'GET', 'PUT', 'UNLOCK']);
    expect(server.headers(3).get('If')).toBe('(' + token + ')');
    expect(server.headers(4).get('Lock-Token')).toBe(token);
    expect(server.fetch.mock.calls.every(([url]) => url === config.url + 'raytab.json')).toBe(true);
  },
);

it('unlocks without writing if the file changed before obtaining the lock', async () => {
  const server = mockServer(
    new Response('old'),
    locked(),
    new Response('changed'),
    new Response(null, { status: 204 }),
  );
  const dav = createWebDavProvider(config);
  const file = await dav.read();
  if (!file || file === 'not-modified') throw Error();
  await expect(dav.write('new', file.version)).rejects.toMatchObject({ code: 'conflict' });
  expect(server.methods()).toEqual(['GET', 'LOCK', 'GET', 'UNLOCK']);
});

it('unlocks after a failed conditional write', async () => {
  const server = mockServer(
    new Response('old'),
    locked(),
    new Response('old'),
    new Response(null, { status: 412 }),
    new Response(null, { status: 204 }),
  );
  const dav = createWebDavProvider(config);
  const file = await dav.read();
  if (!file || file === 'not-modified') throw Error();
  await expect(dav.write('new', file.version)).rejects.toMatchObject({ code: 'conflict' });
  expect(server.methods()).toEqual(['GET', 'LOCK', 'GET', 'PUT', 'UNLOCK']);
});

it('never submits arbitrary validators or follows a redirect', async () => {
  const server = mockServer(
    new Response(null, { status: 302, headers: { location: 'https://another.test/' } }),
  );
  const dav = createWebDavProvider({ ...config, url: nutstore });
  for (const version of ['*', 'W/"weak"', '"one", "two"', '', 'bad\r\ntag'])
    await expect(dav.write('new', version)).rejects.toMatchObject({ code: 'conflict' });
  await expect(dav.read()).rejects.toMatchObject({ code: 'invalid' });
  expect(server.methods()).toEqual(['GET']);
  expect(server.fetch.mock.calls[0][1]).toMatchObject({ redirect: 'manual', credentials: 'omit' });
});

it('classifies interrupted response bodies as connection failures', async () => {
  const response = new Response('data');
  vi.spyOn(response, 'text').mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
  const server = mockServer(response);
  await expect(createWebDavProvider(config).read()).rejects.toMatchObject({ code: 'network' });
  expect(server.fetch.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
});

it('retries an unsupported conditional GET only once and uses the version of the complete response', async () => {
  const server = mockServer(
    new Response(null, { status: 403 }),
    new Response('new', { headers: { etag: '"new"' } }),
    new Response(null, { status: 403 }),
  );
  const dav = createWebDavProvider(config);
  expect(await dav.read('"old"')).toEqual({ content: 'new', version: '"new"' });
  expect(server.headers(0).get('If-None-Match')).toBe('"old"');
  expect(server.headers(1).has('If-None-Match')).toBe(false);
  await expect(dav.write('update', '"new"')).rejects.toMatchObject({ code: 'auth' });
  expect(server.methods()).toEqual(['GET', 'GET', 'PUT']);
});

it.each([405, 501])(
  'preserves the file if the server lacks both validators and locks (%i)',
  async (status) => {
    const server = mockServer(new Response('old'), new Response(null, { status }));
    const dav = createWebDavProvider(config);
    const file = await dav.read();
    if (!file || file === 'not-modified') throw Error();
    await expect(dav.write('new', file.version)).rejects.toThrow('errors.sync.strongETagRequired');
    expect(server.methods()).toEqual(['GET', 'LOCK']);
  },
);

it('diagnoses missing parent directories and rejects multi-status writes', async () => {
  mockServer(new Response(null, { status: 409 }), new Response(null, { status: 207 }));
  const dav = createWebDavProvider(config);
  await expect(dav.write('new', null)).rejects.toThrow('errors.sync.missingFolder');
  await expect(dav.write('new', '"tag"')).rejects.toThrow('errors.sync.invalidRemoteResponse');
});
