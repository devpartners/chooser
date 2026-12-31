// Azure Functions adapter: one HTTP trigger per route in app.js.
import { app } from '@azure/functions';
import { readFileSync } from 'node:fs';
import { createApp } from '../app.js';
import { tableStore } from '../store-table.js';

const readJson = (relative) => JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'));

// Written by scripts/build-dist.sh; absent when running from source.
let build = {};
try { build = readJson('../build-info.json'); } catch { /* running from source */ }

const connectionString = process.env.STORAGE_CONNECTION_STRING;
if (!connectionString) throw new Error('STORAGE_CONNECTION_STRING is not set.');

const store = tableStore({ connectionString });
if (connectionString.includes('UseDevelopmentStorage=true')) await store.ensureTable();

const api = createApp({
  store,
  passcode: process.env.HOST_PASSCODE ?? '',
  version: readJson('../../package.json').version,
  commit: build.commit ?? 'unknown',
});

for (const routeKey of api.routes) {
  const [method, route] = routeKey.split(' ');
  app.http(routeKey.replace(/[^a-zA-Z]+/g, '-').replace(/-$/, ''), {
    methods: method === 'GET' ? ['GET', 'HEAD'] : [method],
    authLevel: 'anonymous',
    route,
    handler: async (request) => {
      const { status, headers, body } = await api.handle(routeKey, {
        params: request.params,
        query: Object.fromEntries(request.query),
        headers: Object.fromEntries(request.headers),
        rawBody: method === 'POST' ? await request.text() : '',
      });
      return { status, headers, body };
    },
  });
}
