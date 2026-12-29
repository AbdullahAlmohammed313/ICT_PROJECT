import { isIP } from 'node:net';

/** Express `trust proxy` value: false (default), a hop count, or a comma list of proxy addresses. */
function trustProxy(value: string): false | number | string {
  const text = value.trim();
  if (!text || text === 'false' || text === '0') return false;
  if (/^[1-9]$/.test(text)) return Number(text);
  // A blanket `true` would let any client forge its address, so it is rejected.
  const entries = text.split(',').map((entry) => entry.trim());
  const valid = entries.every((entry) => {
    if (['loopback', 'linklocal', 'uniquelocal'].includes(entry)) return true;
    const [address, prefix, ...rest] = entry.split('/');
    const family = isIP(address);
    return family !== 0 && !rest.length && (prefix === undefined || (/^[0-9]{1,3}$/.test(prefix) && Number(prefix) >= 1 && Number(prefix) <= (family === 4 ? 32 : 128)));
  });
  if (!valid) throw new Error('TRUST_PROXY must be a hop count (1-9) or a list of proxy IP addresses / CIDR ranges');
  return entries.join(',');
}

export function validateEnvironment(raw: Record<string, unknown>) {
  const stringValue=(key:string,fallback:string)=>{
    const value=raw[key]??fallback;
    if(typeof value!=='string')throw new Error('Invalid configuration type: '+key);
    return value;
  };
  const mode = stringValue('NODE_ENV','development');
  if (!['development', 'test', 'production'].includes(mode)) throw new Error('Invalid NODE_ENV');
  const port = Number(raw.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const databaseUrl = stringValue('DATABASE_URL','').trim();
  try {
    const db = new URL(databaseUrl);
    if (!['postgres:', 'postgresql:'].includes(db.protocol) || !db.hostname || db.pathname.length < 2) throw new Error();
  } catch { throw new Error('DATABASE_URL must be a PostgreSQL connection URL'); }
  const originValue = stringValue('CORS_ORIGINS',mode === 'production' ? '' : 'http://localhost:5173,http://localhost:5174,http://127.0.0.1:5173,http://127.0.0.1:5174');
  const origins = originValue.split(',').map((value) => value.trim()).filter(Boolean);
  if (!origins.length) throw new Error('CORS_ORIGINS must contain explicit origins');
  for (const origin of origins) {
    try {
      const parsed = new URL(origin);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin || (mode === 'production' && parsed.protocol !== 'https:')) throw new Error();
    } catch { throw new Error('CORS_ORIGINS must contain valid HTTP(S) origins (HTTPS in production)'); }
  }
  const secret = stringValue('BETTER_AUTH_SECRET','');
  if (secret.length < 32 || /change.me|placeholder/i.test(secret)) throw new Error('Configure a strong BETTER_AUTH_SECRET');
  const authUrl = stringValue('BETTER_AUTH_URL','http://localhost:3000');
  const authOrigin = new URL(authUrl);
  if (authOrigin.origin !== authUrl || !['http:','https:'].includes(authOrigin.protocol) || (mode==='production' && authOrigin.protocol!=='https:')) throw new Error('Invalid BETTER_AUTH_URL');
  const staffOrigins = stringValue('STAFF_ORIGINS',mode==='production' ? '' : 'http://localhost:5173,http://127.0.0.1:5173').split(',').map(s=>s.trim()).filter(Boolean);
  if (!staffOrigins.length || staffOrigins.some(origin=>!origins.includes(origin))) throw new Error('STAFF_ORIGINS must be an explicit subset of CORS_ORIGINS');
  return { ...raw, TRUST_PROXY: trustProxy(stringValue('TRUST_PROXY','')), BETTER_AUTH_SECRET:secret, BETTER_AUTH_URL:authUrl, STAFF_ORIGINS:staffOrigins.join(','), NODE_ENV: mode, PORT: port, DATABASE_URL: databaseUrl, CORS_ORIGINS: [...new Set(origins)].join(',') };
}
