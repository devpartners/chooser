// Local stand-in for Azure Static Web Apps: serves web/, applies the routes and
// headers from staticwebapp.config.json, and runs the API in memory.
//   npm run dev            http://localhost:4280, and /demo for a finished battle
//   PORT=5000 HOST_PASSCODE=secret npm run dev
import { randomInt } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../api/src/app.js';
import { memoryStore } from '../api/src/store-memory.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const web = join(root, 'web');
const port = Number(process.env.PORT ?? 4280);
const config = JSON.parse(await readFile(join(web, 'staticwebapp.config.json'), 'utf8'));
const store = memoryStore();
const api = createApp({ store, passcode: process.env.HOST_PASSCODE ?? '', version: 'dev', commit: 'local' });

// A battle that finished a few minutes ago, so the results page has something to show.
// A random five each time: with more, a laptop has no room for every live stat.
const names = ['William', 'Monica', 'Danny', 'Sharon', 'Billy', 'Kevin', 'T.J.', 'Anjali'];
while (names.length > 5) names.splice(randomInt(names.length), 1);
const past = createApp({ store, now: () => Date.now() - 600_000 });
const demo = JSON.parse((await past.handle('POST events', { rawBody: JSON.stringify({
  title: 'Patriots tickets', choices: names, target: 101, durationSeconds: 60, startInSeconds: 10,
}) })).body);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.txt': 'text/plain' };

function matchApi(method, path) {
  for (const key of api.routes) {
    const [verb, pattern] = key.split(' ');
    if (verb !== method) continue;
    const match = new RegExp(`^/api/${pattern.replace(/\{(\w+)\}/g, '(?<$1>[^/]+)')}$`).exec(path);
    if (match) return { key, params: Object.fromEntries(Object.entries(match.groups ?? {}).map(([k, v]) => [k, decodeURIComponent(v)])) };
  }
  return null;
}

createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const asked = normalize(url.pathname);
  const rule = config.routes.find(({ route }) => (route.endsWith('*') ? asked.startsWith(route.slice(0, -1)) : route === asked));
  const path = rule?.rewrite?.startsWith('/api/') ? rule.rewrite : asked;
  try {
    if (path.startsWith('/api/')) {
      const route = matchApi(request.method === 'HEAD' ? 'GET' : request.method, path);
      const original = `http://${request.headers.host}${request.url}`;
      let rawBody = '';
      for await (const chunk of request) rawBody += chunk;
      const result = await api.handle(route?.key ?? 'none', { params: route?.params, query: Object.fromEntries(url.searchParams), headers: { ...request.headers, 'x-ms-original-url': original }, rawBody });
      response.writeHead(result.status, result.headers).end(result.body);
      return;
    }
    if (path === '/demo') { response.writeHead(302, { location: `/w/${demo.code}` }).end(); return; }
    const headers = { ...config.globalHeaders, ...rule?.headers };
    let file = rule?.rewrite ?? (path === '/' ? '/index.html' : path);
    // The draw is shared with the API; the build copies it, here it is just mapped.
    const disk = file === '/js/draw.js' ? join(root, 'api/src/shared/draw.js') : join(web, file);
    let status = 200;
    const body = await readFile(disk).catch(() => { status = 404; file = '/404.html'; return readFile(join(web, file)); });
    response.writeHead(status, { ...headers, 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch (error) {
    console.error(error);
    response.writeHead(500).end('Server error');
  }
}).listen(port, () => console.log(`Chooser is at http://localhost:${port}`));
