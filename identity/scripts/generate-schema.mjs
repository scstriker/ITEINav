import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, writeFileSync } from 'node:fs'
import { getMigrations } from 'better-auth/db/migration'
import { identityConfig } from '../src/auth.ts'

const database = new DatabaseSync(':memory:')
try {
  const config = identityConfig({ database, baseURL: 'http://localhost:8789', secret: 'schema-generation-only-not-a-runtime-secret' })
  const migration = await getMigrations(config)
  const directory = new URL('../migrations/', import.meta.url)
  mkdirSync(directory, { recursive: true })
  writeFileSync(new URL('0001_identity.sql', directory), '-- Better Auth / OAuth Provider 1.7.10; generated from src/auth.ts.\n' + await migration.compileMigrations() + '\n')
  console.log('Generated migrations/0001_identity.sql')
} finally { database.close() }
