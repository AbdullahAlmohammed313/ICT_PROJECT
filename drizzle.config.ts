import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

// Migrations run as the schema owner (masar_owner), not the runtime role.
const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema/index.ts',
  out: './drizzle',
  dbCredentials: { url: url! },
  strict: true,
  verbose: true,
});
