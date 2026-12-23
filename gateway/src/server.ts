import http from 'node:http';
import { matchRoute } from './routes';
import { type Backend, PinUnavailableError, type Router } from './router';

export interface GatewayOptions {
  router: Router;
  backends: Record<Backend, string>;
  timeoutMs?: number;
}

const MAX_BODY_BYTES = 1024 * 1024;
const HOP_BY_HOP = ['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'proxy-connection'];

class BodyTooLargeError extends Error {}

export function createGateway({ router, backends, timeoutMs = 30_000 }: GatewayOptions): http.Server {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 256 });

  const server = http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const path = (req.url ?? '/').split('?')[0]!;
    if (method === 'GET' && path === '/healthz') return sendJson(res, 200, { status: 'ok' });

    try {
      const body = await readBody(req);
      const backend = await router.choose(matchRoute(method, path), body);
      try {
        await forward(backend, req, res, body);
      } catch (error) {
        // Reads can safely be tried again on PHP. Writes cannot: the service
        // may have acted on the request before the connection failed.
        if (backend !== 'service' || method !== 'GET' || res.headersSent) throw error;
        console.error(`service failed on ${method} ${path}, using legacy:`, (error as Error).message);
        await forward('legacy', req, res, body);
      }
    } catch (error) {
      if (res.headersSent) return void res.destroy();
      if (error instanceof BodyTooLargeError) return sendJson(res, 413, { message: 'Request body too large.' });
      console.error(`${method} ${path} failed:`, (error as Error).message);
      if (error instanceof PinUnavailableError) {
        return sendJson(res, 503, { message: 'Checkout is temporarily unavailable. Please retry.' });
      }
      return sendJson(res, 502, { message: 'Upstream unavailable. Please retry.' });
    }
  });

  function forward(backend: Backend, req: http.IncomingMessage, res: http.ServerResponse, body: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
      const headers = withoutHopByHop(req.headers);
      headers['content-length'] = String(body.length);
      const upstream = http.request(
        backends[backend] + req.url,
        { method: req.method, headers, agent, timeout: timeoutMs },
        (upstreamRes) => {
          res.writeHead(upstreamRes.statusCode ?? 502, {
            ...withoutHopByHop(upstreamRes.headers),
            'x-served-by': backend,
          });
          upstreamRes.on('error', reject);
          upstreamRes.on('end', resolve);
          upstreamRes.pipe(res);
        },
      );
      upstream.on('timeout', () => upstream.destroy(new Error(`${backend} timed out`)));
      upstream.on('error', reject);
      upstream.end(body);
    });
  }

  server.on('close', () => agent.destroy());
  return server;
}

function withoutHopByHop(headers: http.IncomingHttpHeaders): http.OutgoingHttpHeaders {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP_BY_HOP.includes(name)));
}

async function readBody(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLargeError();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function sendJson(res: http.ServerResponse, status: number, body: object): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}
