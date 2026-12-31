export class ApiError extends Error {}

// Difference between the server's clock and this device's. The reading with the
// quickest round trip is the most trustworthy, so keep that one.
let offset = 0;
let bestTrip = Infinity;
export const serverNow = () => Date.now() + offset;

async function call(path, { method = 'GET', body, headers } = {}) {
  const sent = Date.now();
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      headers: { ...(body && { 'content-type': 'application/json' }), ...headers },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (cause) {
    throw Object.assign(new ApiError('Can’t reach the server. Check your connection and try again.', { cause }), { code: 'network' });
  }
  const received = Date.now();
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new ApiError(data.message ?? 'Something went wrong. Try again.'),
      { code: data.error ?? 'server', field: data.field, status: response.status });
  }
  if (data.serverNow && received - sent < bestTrip) {
    bestTrip = received - sent;
    offset = data.serverNow - (sent + received) / 2;
  }
  return data;
}

export const api = {
  config: () => call('config'),
  create: (event, passcode) => call('events', { method: 'POST', body: event, headers: passcode ? { 'x-passcode': passcode } : {} }),
  event: (code) => call(`events/${encodeURIComponent(code)}`),
  picks: (code, from) => call(`events/${encodeURIComponent(code)}/picks?from=${from}`),
  /** With a body, checks in, cheers and chats. Without one, only looks. */
  crowd: (code, body, since = 0) => call(`events/${encodeURIComponent(code)}/crowd?since=${since}`, body && { method: 'POST', body }),
  host: (code, key, body) => call(`events/${encodeURIComponent(code)}/host`, { method: 'POST', body, headers: { 'x-host-key': key } }),
};
