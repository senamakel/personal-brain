// The server searches by meaning, so it needs the same settings as "pnpm embed". Doesn't replace what is already set.
try {
  process.loadEnvFile()
} catch {
  // There is no .env.
}
