import { SyncProviderError } from './types';

export async function request(url: string, init: RequestInit) {
  if (new URL(url).protocol !== 'https:')
    throw new SyncProviderError('errors.sync.httpsRequired', 'invalid');
  let response: Response;
  try {
    // A manual redirect returns an opaque redirect in browsers. Never forward
    // authentication headers or request bodies to a server-selected destination.
    response = await fetch(url, { ...init, redirect: 'manual' });
  } catch {
    throw new SyncProviderError('messages.theConnectionFailedCheckTheAddressAndNetwork', 'network');
  }
  if (response.status === 304 && response.type !== 'opaqueredirect') {
    if ((init.method ?? 'GET') === 'GET' && new Headers(init.headers).has('If-None-Match'))
      return response;
    throw new SyncProviderError('errors.sync.invalidRemoteResponse', 'invalid');
  }
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400))
    throw new SyncProviderError('errors.sync.redirectBlocked', 'invalid');
  if (response.status === 401 || response.status === 403)
    throw new SyncProviderError(
      response.status === 401 ? 'errors.sync.unauthorized' : 'errors.sync.forbidden',
      'auth',
      { status: response.status, method: (init.method ?? 'GET').toUpperCase() },
    );
  if (response.status === 404)
    throw new SyncProviderError('messages.theRemoteFileDoesNotExist', 'not-found');
  if (response.status === 409 || response.status === 412)
    throw new SyncProviderError('messages.theRemoteContentWasUpdatedByAnotherDevice', 'conflict');
  // MKCOL reports 405 for an occupied URL. The caller still has to write the backup.
  if (response.status === 405 && init.method === 'MKCOL') return response;
  if (!response.ok)
    throw new SyncProviderError('errors.remoteStatus', 'network', { status: response.status });
  return response;
}
