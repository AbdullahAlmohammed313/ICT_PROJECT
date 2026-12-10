/**
 * Used ONLY to (re)generate the Better Auth tables with the Better Auth CLI:
 *   npx auth generate --config scripts/better-auth-schema.config.ts --output src/database/schema/auth.generated.ts
 * The runtime auth instance lives in src/auth/ and MUST use the same
 * modelName / additionalFields / plugins as below, or schema validation fails.
 */
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { admin, username } from 'better-auth/plugins';

export const auth = betterAuth({
  database: drizzleAdapter({} as any, { provider: 'pg', usePlural: true }),
  advanced: { database: { generateId: 'uuid' } },
  emailAndPassword: { enabled: true, disableSignUp: true },
  user: {
    additionalFields: {
      departmentId: { type: 'string', required: false, input: false },
      directorateId: { type: 'string', required: false, input: false },
    },
  },
  plugins: [username(), admin()],
});
