import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { fixtureTls } from './tls-fixture';

export const username = 'webdav-fixture-user';
export const appPassword = 'webdav-fixture-app-password';

export async function webDavFixture({
  failure,
  nutstore,
}: { failure?: 401 | 403; nutstore?: boolean } = {}) {
  const events: {
    method: string;
    path: string;
    status: number;
    responseBytes: number;
    ifMatch?: string;
    ifNoneMatch?: string;
  }[] = [];
  let content: string | undefined;
  let version = 0;
  const directoryPath = nutstore ? '/dav/RayTab/' : '/dav/';
  const filePath = `${directoryPath}raytab.json`;
  let directoryExists = !nutstore;
  const authorization = `Basic ${Buffer.from(`${username}:${appPassword}`).toString('base64')}`;
  const server = createServer(fixtureTls, async (request, response) => {
    const method = request.method ?? '';
    const path = request.url ?? '';
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, If-Match, If-None-Match',
    );
    response.setHeader('Access-Control-Allow-Methods', 'GET, PUT, OPTIONS, PROPFIND, MKCOL');
    response.setHeader('Access-Control-Expose-Headers', 'ETag');
    const send = (status: number, body = '') => {
      events.push({
        method,
        path,
        status,
        responseBytes: Buffer.byteLength(body),
        ifMatch: request.headers['if-match'],
        ifNoneMatch: request.headers['if-none-match'],
      });
      response.writeHead(status);
      response.end(body);
    };
    if (method === 'OPTIONS') {
      response.writeHead(204);
      response.end();
      return;
    }
    if (request.headers.authorization !== authorization) {
      send(401);
      return;
    }
    if (path === '/dav/' || path === '/') {
      send(method === 'PROPFIND' ? 207 : 403);
      return;
    }
    if (nutstore && path === directoryPath && method === 'MKCOL') {
      send(directoryExists ? 405 : 201);
      directoryExists = true;
      return;
    }
    if (path !== filePath || !directoryExists) {
      send(404);
      return;
    }
    if (failure) {
      send(failure);
      return;
    }
    const etag = `"${version}"`;
    if (method === 'GET') {
      if (content !== undefined) {
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('ETag', etag);
        if (request.headers['if-none-match'] === etag) {
          send(304);
          return;
        }
      }
      send(content === undefined ? 404 : 200, content);
      return;
    }
    if (method === 'PUT') {
      if (
        (content === undefined && request.headers['if-none-match'] !== '*') ||
        (content !== undefined && request.headers['if-match'] !== etag)
      ) {
        send(412);
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const created = content === undefined;
      content = Buffer.concat(chunks).toString('utf8');
      response.setHeader('ETag', `"${++version}"`);
      send(created ? 201 : 200);
      return;
    }
    send(405);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    url: `${origin}${filePath}`,
    filePath,
    events,
    content: () => content,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}
