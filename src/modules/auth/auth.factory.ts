import { betterAuth } from 'better-auth';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { admin, username } from 'better-auth/plugins';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../database/database.service.js';
import * as schema from '../../database/schema/index.js';

export function createStaffAuth(database: DatabaseService, config: ConfigService) {
  return betterAuth({
    database: drizzleAdapter(database.db, { provider: 'pg', usePlural: true, schema }),
    secret: config.getOrThrow<string>('BETTER_AUTH_SECRET'),
    baseURL: config.getOrThrow<string>('BETTER_AUTH_URL'),
    basePath: '/internal-auth',
    trustedOrigins: config.getOrThrow<string>('STAFF_ORIGINS').split(','),
    advanced: { database: { generateId: 'uuid' }, cookiePrefix: 'masar', useSecureCookies: config.get('NODE_ENV') === 'production', defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', path: '/' } },
    emailAndPassword: { enabled: true, disableSignUp: true },
    user: { additionalFields: { departmentId: { type: 'string', required: false, input: false }, directorateId: { type: 'string', required: false, input: false } } },
    session: { expiresIn: 30 * 60, updateAge: 5 * 60, cookieCache: { enabled: false } },
    plugins: [username(), admin({ defaultRole: 'DEPT_EMPLOYEE' })],
    // Admin plugin supplies schema/ban hooks only. Nest owns RBAC and account commands; plugin routes are not exposed.
  });
}
export type StaffAuth = ReturnType<typeof createStaffAuth>;
export const STAFF_AUTH = Symbol('STAFF_AUTH');
