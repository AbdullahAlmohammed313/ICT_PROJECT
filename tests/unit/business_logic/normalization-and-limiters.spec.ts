import { HttpException } from '@nestjs/common';
import { normalizeDigits, normalizeName, normalizePhone } from '../../../src/modules/citizens/citizen-normalization';
import { LoginLimiter } from '../../../src/modules/auth/login-limiter.service';
import { PublicRateLimitService } from '../../../src/modules/public-tracking/public-rate-limit.service';

describe('citizen normalization', () => {
  it('normalizeDigits converts Arabic-Indic and Persian digits only', () => {
    expect(normalizeDigits('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789');
    expect(normalizeDigits('۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789');
    expect(normalizeDigits('abc ١٢-3')).toBe('abc 12-3');
    expect(normalizeDigits('')).toBe('');
  });
  it('normalizeName unifies alef/teh marbuta/yeh, strips diacritics and tatweel, collapses spaces', () => {
    expect(normalizeName('  أحمـــد   إبراهيم آل مُحَمَّد  ')).toBe('احمد ابراهيم ال محمد');
    expect(normalizeName('فاطمة')).toBe('فاطمه');
    expect(normalizeName('مصطفى')).toBe('مصطفي');
    expect(normalizeName('ٱلنور')).toBe('النور');
    expect(normalizeName('JOHN Smith')).toBe('john smith');
    expect(normalizeName('ـــ ً')).toBe('');
  });
  it('normalizePhone strips separators and the Syrian country prefix', () => {
    expect(normalizePhone('+963 933-123-456')).toBe('0933123456');
    expect(normalizePhone('00963933123456')).toBe('0933123456');
    expect(normalizePhone('963933123456')).toBe('0933123456');
    expect(normalizePhone('(093) 312 3456')).toBe('0933123456');
    expect(normalizePhone('٠٩٣٣١٢٣٤٥٦')).toBe('0933123456');
    expect(normalizePhone('+9631234')).toBe('+9631234'); // prefix kept when not followed by a 9xxxxxxxx mobile
  });
});

describe('LoginLimiter (single process)', () => {
  afterEach(() => jest.useRealTimers());
  it('allows 10 attempts per username, then 429 (case-insensitive)', () => {
    const l = new LoginLimiter();
    for (let i = 0; i < 10; i++) l.check('10.0.0.' + i, i % 2 ? 'Clerk' : 'clerk');
    expect(() => l.check('10.0.0.99', 'CLERK')).toThrow(HttpException);
    expect(() => l.check('10.0.0.99', 'other')).not.toThrow();
  });
  it('allows 30 attempts per IP across usernames (needs TRUST_PROXY behind a proxy — H-2)', () => {
    const l = new LoginLimiter();
    for (let i = 0; i < 30; i++) l.check('192.168.1.1', 'user' + i);
    expect(() => l.check('192.168.1.1', 'fresh-user')).toThrow(expect.objectContaining({ status: 429 }));
    expect(() => l.check('192.168.1.2', 'fresh-user')).not.toThrow();
  });
  it('gives back successful attempts but keeps earlier failures (M-5)', () => {
    const l = new LoginLimiter();
    for (let i = 0; i < 50; i++) { l.check('ip', 'busy'); l.succeeded('ip', 'BUSY'); }
    for (let i = 0; i < 9; i++) l.check('ip', 'busy'); // failures
    l.check('ip', 'busy'); l.succeeded('ip', 'busy');
    expect(() => l.check('ip', 'busy')).not.toThrow(); // 10th failure
    expect(() => l.check('ip', 'busy')).toThrow(expect.objectContaining({ status: 429 }));
    expect(() => l.succeeded('unknown-ip', 'nobody')).not.toThrow();
  });
  it('releases buckets after 15 minutes', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-19T08:00:00Z'));
    const l = new LoginLimiter();
    for (let i = 0; i < 10; i++) l.check('ip', 'busy');
    expect(() => l.check('ip', 'busy')).toThrow();
    jest.setSystemTime(new Date('2026-12-19T08:15:01Z'));
    expect(() => l.check('ip', 'busy')).not.toThrow();
  });
  it('refuses new keys once 10,000 buckets are tracked', () => {
    const l = new LoginLimiter();
    for (let i = 0; i < 5000; i++) l.check('ip' + i, 'u' + i); // 2 buckets each
    expect(() => l.check('new-ip', 'new-user')).toThrow(expect.objectContaining({ status: 429 }));
  });
});

describe('PublicRateLimitService (single process)', () => {
  afterEach(() => jest.useRealTimers());
  it('allows 60 requests per IP per minute', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-19T08:00:00Z'));
    const r = new PublicRateLimitService();
    for (let i = 0; i < 60; i++) r.check('1.1.1.1');
    expect(() => r.check('1.1.1.1')).toThrow(expect.objectContaining({ status: 429 }));
    expect(() => r.check('2.2.2.2')).not.toThrow();
    jest.setSystemTime(new Date('2026-12-19T08:01:00Z'));
    expect(() => r.check('1.1.1.1')).not.toThrow();
  });
  it('caps the whole instance at 600 requests per minute', () => {
    const r = new PublicRateLimitService();
    for (let i = 0; i < 600; i++) r.check('ip-' + (i % 20));
    expect(() => r.check('brand-new-ip')).toThrow(expect.objectContaining({ status: 429 }));
  });
});
