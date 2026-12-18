import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

// Schema source of truth: src/db/schema.ts. Apply with `npx drizzle-kit push`, then run db/hardening.sql.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  dbCredentials: {
    host: process.env['SQL_HOST'] ?? 'localhost',
    user: process.env['SQL_USER'] ?? 'postgres',
    password: process.env['SQL_PASSWORD'] ?? '',
    database: process.env['SQL_DB_NAME'] ?? 'orion',
    ssl: process.env['SQL_SSL'] === 'true' ? 'require' : false,
    port: Number(process.env['SQL_PORT'] ?? 5432),
  },
});
