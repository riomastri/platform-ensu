import { config } from 'dotenv'
import { defineConfig } from 'drizzle-kit'

// Load only the dedicated migration environment.
// The path is relative to the packages/db working directory.
const migrationEnv = config({
  path: '../../.env.migration.local',
  override: true,
})

if (migrationEnv.error) {
  throw migrationEnv.error
}

function getMigrationDatabaseUrl(): string {
  const migrationUrl = process.env.DRIZZLE_MIGRATION_DATABASE_URL?.trim()

  if (!migrationUrl) {
    throw new Error(
      'DRIZZLE_MIGRATION_DATABASE_URL is missing. ' +
        'Configure it in the monorepo root .env.migration.local.',
    )
  }

  return migrationUrl
}

export default defineConfig({
  dialect: 'postgresql',

  // Existing project schema and migration directory.
  schema: './src/schema.ts',
  out: './drizzle',

  strict: true,

  tablesFilter: [
    '!spatial_ref_sys',
    '!geography_columns',
    '!geometry_columns',
    '!raster_columns',
  ],

  // Store the migration journal in the existing drizzle schema.
  migrations: {
    schema: 'drizzle',
    table: '__drizzle_migrations',
  },

  dbCredentials: {
    url: getMigrationDatabaseUrl(),
  },
})
