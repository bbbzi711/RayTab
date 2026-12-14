import { SyncProviderError } from './types';

export function connectionError() {
  return new SyncProviderError('messages.theConnectionFailedCheckTheAddressAndNetwork', 'network');
}

export async function request(url: string, init: RequestInit): Promise<Response> {
  if (new URL(url).protocol !== 'https:')
    throw new SyncProviderError('errors.sync.httpsRequired', 'invalid');
  let response: Response;
  try {
    // A manual redirect returns an opaque redirect in browsers. Never forward
    // authentication headers or request bodies to a server-selected destination.
    response = await fetch(url, {
      ...init,
      redirect: 'manual',
      credentials: 'omit',
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    throw connectionError();
  }
  const method = init.method ?? 'GET';
  const headers = new Headers(init.headers);
  if (method === 'GET' && headers.has('If-None-Match')) {
    if (response.status === 304) return response;
    // Some WebDAV gateways reject conditional reads. Only retry a read, never a write.
    if ([400, 403, 412].includes(response.status)) {
      headers.delete('If-None-Match');
      return request(url, { ...init, headers });
    }
  }
  if (response.status === 304)
    throw new SyncProviderError('errors.sync.invalidRemoteResponse', 'invalid');
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400))
    throw new SyncProviderError('errors.sync.redirectBlocked', 'invalid');
  if (response.status === 401 || response.status === 403)
    throw new SyncProviderError(
      response.status === 401 ? 'errors.sync.unauthorized' : 'errors.sync.forbidden',
      'auth',
      { status: response.status, method },
    );
  if (response.status === 404)
    throw new SyncProviderError('messages.theRemoteFileDoesNotExist', 'not-found');
  if (
    response.status === 409 &&
    (method === 'MKCOL' || (method === 'PUT' && headers.has('If-None-Match')))
  )
    throw new SyncProviderError('errors.sync.missingFolder', 'invalid');
  if (response.status === 409 || response.status === 412)
    throw new SyncProviderError('messages.theRemoteContentWasUpdatedByAnotherDevice', 'conflict');
  // MKCOL reports 405 for an occupied URL. The caller still has to write the backup.
  if (response.status === 405 && method === 'MKCOL') return response;
  if (method === 'LOCK' && [405, 501].includes(response.status))
    throw new SyncProviderError('errors.sync.strongETagRequired', 'conflict');
  if (!response.ok) {
    const transient = [408, 423, 429, 500, 502, 503, 504].includes(response.status);
    throw new SyncProviderError('errors.remoteStatus', transient ? 'network' : 'invalid', {
      status: response.status,
    });
  }
  const successful =
    response.status === 200 ||
    (response.status === 201 && (method === 'PUT' || method === 'MKCOL')) ||
    (response.status === 204 && ['PUT', 'MKCOL', 'UNLOCK'].includes(method));
  if (!successful) throw new SyncProviderError('errors.sync.invalidRemoteResponse', 'invalid');
  return response;
}
