import { loadConfig } from './config'
import { createContext } from './core/context'
import { buildApp } from './app'

const config = loadConfig()
if (config.RUN_MIGRATIONS) {
  const { runMigrations } = await import('@diu/db/migrate')
  await runMigrations(config.DATABASE_DIRECT_URL ?? config.DATABASE_URL)
}
const ctx = createContext(config, 'api')
const app = await buildApp(ctx)

const shutdown = async (signal: string) => {
  ctx.log.info({ signal }, 'shutting down')
  await app.close()
  await ctx.close()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))

await app.listen({ port: config.PORT, host: config.HOST })
