// Read-only client for a GpsGate Server REST API (for example https://gps2.clix.mn).
// Settings come from the environment and are read on every call, so .env is loaded before they are used.
const TIMEOUT_MS = 15000;
const TOKEN_TTL_MS = 30 * 60 * 1000;
const MAX_PAGES = 100;
const DEFAULT_BASE_URL = 'https://gps2.clix.mn/comGpsGate/api/v.1';

export const gpsgateSettings = (env = process.env) => ({
  baseUrl: String(env.GPSGATE_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ''),
  appId: Number(env.GPSGATE_APP_ID || 34),
  username: env.GPSGATE_USERNAME || '',
  password: env.GPSGATE_PASSWORD || ''
});

export const gpsgateConfigured = () => {
  const { username, password } = gpsgateSettings();
  return Boolean(username && password) && process.env.GPSGATE_ENABLED !== 'false';
};

// GpsGate times are UTC; a missing zone must not be read as local time. Year 1 means "never".
export function parseUtc(value) {
  if (!value || String(value).startsWith('0001')) return null;
  const text = String(value);
  const date = new Date(/(z|[+-]\d\d:?\d\d)$/i.test(text) ? text : `${text}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

let session = null; // { key, token, fetchedAt }

async function request(url, options) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await res.text();
  if (!res.ok) {
    const error = new Error(`GpsGate ${options.method} ${new URL(url).pathname} -> ${res.status}`);
    error.status = res.status;
    throw error;
  }
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}

async function login(settings) {
  const data = await request(`${settings.baseUrl}/applications/${settings.appId}/tokens`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ username: settings.username, password: settings.password })
  });
  const token = typeof data === 'string' ? data : data?.token;
  if (!token) throw new Error('GpsGate login succeeded but returned no token');
  return token;
}

async function get(route, prefix) {
  const settings = gpsgateSettings();
  const key = `${settings.baseUrl}|${settings.appId}|${settings.username}`;
  const fetchOnce = async (fresh) => {
    if (fresh || !session || session.key !== key || Date.now() - session.fetchedAt > TOKEN_TTL_MS) {
      session = { key, token: await login(settings), fetchedAt: Date.now() };
    }
    return request(`${settings.baseUrl}${prefix ?? `/applications/${settings.appId}`}${route}`, {
      method: 'GET',
      headers: { Authorization: session.token, Accept: 'application/json' }
    });
  };
  try {
    return await fetchOnce(false);
  } catch (error) {
    if (error.status !== 401) throw error;
    return fetchOnce(true); // the token expired: log in again
  }
}

// GpsGate may return a long list in pages (FromIndex). Keep asking until a page brings nothing new, which also
// works with a server that ignores the parameter and returns everything at once.
async function getAll(route) {
  const byId = new Map();
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const list = await get(page === 0 ? route : `${route}?FromIndex=${byId.size}`);
    if (!Array.isArray(list)) throw new Error(`GpsGate ${route} did not return a list`);
    const before = byId.size;
    for (const item of list) byId.set(item.id, item);
    if (byId.size === before) break;
  }
  return [...byId.values()];
}

export const fetchUsers = () => getAll('/users');
export const fetchStatuses = () => getAll('/usersstatus');
// The application (customer) the settings point at, and every application this login may see
export const fetchApplication = () => get('');
export const fetchApplications = () => get('', '/applications');
