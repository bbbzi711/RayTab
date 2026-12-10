import { request } from './http';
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
  return { fileUrl: url.href, directoryUrl };
}

export function resolveWebDavFileUrl(value: string) {
  return resolveWebDavTarget(value).fileUrl;
}

// Only strong ETags can guard an update with If-Match. A content digest can
// still verify a full GET when the server has no usable validator.
const strongETag = /^"[\x21\x23-\x7e\x80-\xff]*"$/;

async function fileVersion(response: Response, content: string) {
  const etag = response.headers.get('etag');
  if (etag && strongETag.test(etag)) return etag;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
  return 'sha256:' + hex;
}

export function createWebDavProvider(config: SyncConnection): SyncProvider {
  const { fileUrl, directoryUrl } = resolveWebDavTarget(config.url);
  const authorization = `Basic ${btoa(`${config.username}:${config.password}`)}`;
  const read: SyncProvider['read'] = async (ifNoneMatch) => {
    const headers: Record<string, string> = {
      Authorization: authorization,
      Accept: 'application/json',
    };
    // A wildcard or list could validate a different file version than our local baseline.
    if (ifNoneMatch && strongETag.test(ifNoneMatch)) headers['If-None-Match'] = ifNoneMatch;
    try {
      const response = await request(fileUrl, {
        headers,
        cache: 'no-store',
      });
      if (response.status === 304) return 'not-modified';
      const content = await response.text();
      const version = await fileVersion(response, content);
      return version === ifNoneMatch ? 'not-modified' : { content, version };
    } catch (error) {
      if (error instanceof SyncProviderError && error.code === 'not-found') return null;
      throw error;
    }
  };

  return {
    read,
    async write(content, expectedVersion) {
      if (directoryUrl && expectedVersion === null) {
        const folder = await request(directoryUrl, {
          method: 'MKCOL',
          headers: { Authorization: authorization },
        });
        // Another device can create the directory and backup after our first read.
        if (folder.status === 405 && (await read()))
          throw new SyncProviderError(
            'messages.theRemoteContentWasUpdatedByAnotherDevice',
            'conflict',
          );
      }
      const headers: Record<string, string> = {
        Authorization: authorization,
        'Content-Type': 'application/json',
      };
      if (expectedVersion && !strongETag.test(expectedVersion))
        throw new SyncProviderError('errors.sync.strongETagRequired', 'conflict');
      if (expectedVersion) headers['If-Match'] = expectedVersion;
      else headers['If-None-Match'] = '*';
      const response = await request(fileUrl, { method: 'PUT', headers, body: content });
      return fileVersion(response, content);
    },
  };
}
