const COLLECTOR_PATH = '/api/collector/quota';
const COLLECTOR_ORIGINS = new Set([
  'https://dashboard.example.com',
  'https://dashboard.example.invalid',
]);

export function isCollectorEndpoint(value) {
  const raw = typeof value === 'string' ? value : value?.href;
  if (typeof raw !== 'string' || /[?#]/.test(raw)) return false;

  let url;
  try {
    url = value instanceof URL ? value : new URL(value);
  } catch {
    return false;
  }

  return (
    COLLECTOR_ORIGINS.has(url.origin) &&
    url.pathname === COLLECTOR_PATH &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === ''
  );
}
