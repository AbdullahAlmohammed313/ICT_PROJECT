import { validateEnvironment } from '../../../src/config/env';

const SECRET = 'a-very-long-random-secret-value-1234567890';
const base = { DATABASE_URL: 'postgres://app@localhost:5432/masar', BETTER_AUTH_SECRET: SECRET };
const prod = { ...base, NODE_ENV: 'production', CORS_ORIGINS: 'https://staff.example.gov,https://citizen.example.gov', STAFF_ORIGINS: 'https://staff.example.gov', BETTER_AUTH_URL: 'https://api.example.gov' };

describe('validateEnvironment', () => {
  it('applies development defaults', () => {
    const env = validateEnvironment(base);
    expect(env).toMatchObject({ NODE_ENV: 'development', PORT: 3000, BETTER_AUTH_URL: 'http://localhost:3000', STAFF_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173' });
    expect(env.CORS_ORIGINS.split(',')).toHaveLength(4);
  });

  it('accepts a complete production configuration and keeps unrelated keys', () => {
    expect(validateEnvironment({ ...prod, EXTRA: 'kept' })).toMatchObject({ NODE_ENV: 'production', EXTRA: 'kept', STAFF_ORIGINS: 'https://staff.example.gov' });
  });

  it('trims, de-duplicates and validates origins', () => {
    const env = validateEnvironment({ ...base, CORS_ORIGINS: ' http://a.test , http://a.test,http://b.test ', STAFF_ORIGINS: 'http://a.test' });
    expect(env.CORS_ORIGINS).toBe('http://a.test,http://b.test');
  });

  it.each([
    ['unknown NODE_ENV', { ...base, NODE_ENV: 'staging' }, /NODE_ENV/],
    ['port 0', { ...base, PORT: '0' }, /PORT/],
    ['port above range', { ...base, PORT: 70000 }, /PORT/],
    ['non-numeric port', { ...base, PORT: 'eighty' }, /PORT/],
    ['missing database url', { BETTER_AUTH_SECRET: SECRET }, /DATABASE_URL/],
    ['non-postgres url', { ...base, DATABASE_URL: 'mysql://localhost/masar' }, /DATABASE_URL/],
    ['database url without db name', { ...base, DATABASE_URL: 'postgres://localhost:5432/' }, /DATABASE_URL/],
    ['non-string value', { ...base, DATABASE_URL: 42 }, /Invalid configuration type: DATABASE_URL/],
    ['short secret', { ...base, BETTER_AUTH_SECRET: 'short' }, /BETTER_AUTH_SECRET/],
    ['placeholder secret', { ...base, BETTER_AUTH_SECRET: 'change-me-to-a-long-random-string-xxxxxx' }, /BETTER_AUTH_SECRET/],
    ['origin with a path', { ...base, CORS_ORIGINS: 'http://a.test/app', STAFF_ORIGINS: 'http://a.test/app' }, /CORS_ORIGINS/],
    ['non-http origin', { ...base, CORS_ORIGINS: 'ftp://a.test', STAFF_ORIGINS: 'ftp://a.test' }, /CORS_ORIGINS/],
    ['empty origin list', { ...base, CORS_ORIGINS: ' , ' }, /CORS_ORIGINS/],
    ['staff origin outside CORS', { ...base, CORS_ORIGINS: 'http://a.test', STAFF_ORIGINS: 'http://b.test' }, /STAFF_ORIGINS/],
    ['auth url with a path', { ...base, BETTER_AUTH_URL: 'http://localhost:3000/api' }, /BETTER_AUTH_URL/],
    ['production without explicit origins', { ...base, NODE_ENV: 'production', BETTER_AUTH_URL: 'https://api.x' }, /CORS_ORIGINS/],
    ['production http origin', { ...prod, CORS_ORIGINS: 'http://staff.example.gov', STAFF_ORIGINS: 'http://staff.example.gov' }, /HTTPS/],
    ['production http auth url', { ...prod, BETTER_AUTH_URL: 'http://api.example.gov' }, /BETTER_AUTH_URL/],
    ['production without staff origins', { ...prod, STAFF_ORIGINS: '' }, /STAFF_ORIGINS/],
  ])('rejects %s', (_name, input, message) => {
    expect(() => validateEnvironment(input as Record<string, unknown>)).toThrow(message);
  });

  it.each([[undefined, false], ['', false], ['false', false], ['0', false], ['1', 1], [' 10.0.0.1 , 192.168.0.0/16,loopback', '10.0.0.1,192.168.0.0/16,loopback'], ['fd00::/8', 'fd00::/8']])('TRUST_PROXY %p becomes %p (H-2)', (value, expected) => {
    expect(validateEnvironment({ ...base, TRUST_PROXY: value }).TRUST_PROXY).toBe(expected);
  });
  it.each(['true', '10', '-1', 'proxy.local', '10.0.0.1/33', '10.0.0.1/0', '10.0.0.1/8/8', '10.0.0.1,'])('rejects TRUST_PROXY %p', (value) => {
    expect(() => validateEnvironment({ ...base, TRUST_PROXY: value })).toThrow(/TRUST_PROXY/);
  });
});
