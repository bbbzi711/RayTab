import { connectionError, request } from './http';
import { SyncProviderError, type SyncProvider, type SyncConnection } from './types';

function resolveWebDavTarget(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new SyncProviderError('errors.sync.webdavUrlRequired', 'invalid');
  }
  const nutstore = url.hostname === 'dav.jianguoyun.com';
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (nutstore && url.pathname !== '/dav' && !url.pathname.startsWith('/dav/'))
  )
    throw new SyncProviderError('errors.sync.webdavUrlRequired', 'invalid');
  url.hash = '';
  // Nutstore lists folders at the account root but rejects file uploads there.
  const usesNutstoreRoot = nutstore && (url.pathname === '/dav' || url.pathname === '/dav/');
  if (usesNutstoreRoot) url.pathname = '/dav/RayTab/';
  const directoryUrl = usesNutstoreRoot ? url.href : undefined;
  if (url.pathname.endsWith('/')) url.pathname += 'raytab.json';
  return { fileUrl: url.href, directoryUrl, nutstore };
}

export function resolveWebDavFileUrl(value: string) {
  return resolveWebDavTarget(value).fileUrl;
}

const strongETag = /^"[\x21\x23-\x7e\x80-\xff]*"$/;
const lockBody =
  '<D:lockinfo xmlns:D="DAV:"><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype></D:lockinfo>';

async function digestVersion(content: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
  return 'sha256:' + hex;
}

export function createWebDavProvider(config: SyncConnection): SyncProvider {
  const { fileUrl, directoryUrl, nutstore } = resolveWebDavTarget(config.url);
  const bytes = new TextEncoder().encode(config.username + ':' + config.password);
  const auth = {
    Authorization: 'Basic ' + btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')),
  };

  // Nutstore expects its opaque tag verbatim. Never accept a wildcard, weak tag or list.
  function usableTag(tag: string) {
    return strongETag.test(tag) || (nutstore && /^[a-zA-Z0-9._-]+$/.test(tag));
  }
  function fileVersion(response: Response, content: string) {
    const tag = response.headers.get('etag');
    return tag && usableTag(tag) ? tag : digestVersion(content);
  }

  const read: SyncProvider['read'] = async (ifNoneMatch) => {
    const headers: Record<string, string> = {
      ...auth,
      Accept: 'application/json',
    };
    // A wildcard or list could validate a different file version than our local baseline.
    if (!nutstore && ifNoneMatch && strongETag.test(ifNoneMatch))
      headers['If-None-Match'] = ifNoneMatch;
    try {
      const response = await request(fileUrl, {
        headers,
        cache: 'no-store',
      });
      if (response.status === 304) return 'not-modified';
      const content = await response.text().catch(() => {
        throw connectionError();
      });
      const version = await fileVersion(response, content);
      return version === ifNoneMatch ? 'not-modified' : { content, version };
    } catch (error) {
      if (error instanceof SyncProviderError && error.code === 'not-found') return null;
      throw error;
    }
  };

  async function put(content: string, condition: Record<string, string>) {
    const response = await request(fileUrl, {
      method: 'PUT',
      headers: { ...auth, 'Content-Type': 'application/json', ...condition },
      body: content,
    });
    return fileVersion(response, content);
  }

  async function writeWithLock(content: string, expected: string) {
    const locked = await request(fileUrl, {
      method: 'LOCK',
      headers: {
        ...auth,
        'If-Match': '*',
        Depth: '0',
        Timeout: 'Second-120',
        'Content-Type': 'application/xml; charset=utf-8',
      },
      body: lockBody,
    });
    const token = locked.headers.get('Lock-Token');
    if (!token || !/^<[a-z][a-z0-9+.-]*:[^<>\s]+>$/i.test(token))
      throw new SyncProviderError('errors.sync.strongETagRequired', 'conflict');
    try {
      // The initial read happened outside the lock. Recheck before writing.
      const current = await read();
      if (!current || current === 'not-modified' || current.version !== expected)
        throw new SyncProviderError(
          'messages.theRemoteContentWasUpdatedByAnotherDevice',
          'conflict',
        );
      return await put(content, { If: '(' + token + ')', 'If-Match': '*' });
    } finally {
      await request(fileUrl, { method: 'UNLOCK', headers: { ...auth, 'Lock-Token': token } });
    }
  }

  return {
    read,
    async write(content, expectedVersion) {
      if (directoryUrl && expectedVersion === null) {
        const folder = await request(directoryUrl, {
          method: 'MKCOL',
          headers: auth,
        });
        // Another device can create the directory and backup after our first read.
        if (folder.status === 405 && (await read()))
          throw new SyncProviderError(
            'messages.theRemoteContentWasUpdatedByAnotherDevice',
            'conflict',
          );
      }
      if (expectedVersion === null) return put(content, { 'If-None-Match': '*' });
      if (usableTag(expectedVersion)) return put(content, { 'If-Match': expectedVersion });
      if (/^sha256:[a-f0-9]{64}$/.test(expectedVersion))
        return writeWithLock(content, expectedVersion);
      throw new SyncProviderError('errors.sync.strongETagRequired', 'conflict');
    },
  };
}
