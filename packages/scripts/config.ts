import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Locate bundled YAML policies and SQL migrations across Node, Vitest, and Next.js standalone runtimes. */
export function resolveRepoFile(...segments: string[]): string {
  const candidates: string[] = []
  if (segments[0] === 'config' && process.env.NIGHTJAR_CONFIG_DIR) {
    candidates.push(join(/*turbopackIgnore: true*/ process.env.NIGHTJAR_CONFIG_DIR, ...segments.slice(1)))
  }
  const cwd = process.cwd()
  candidates.push(
    resolve(/*turbopackIgnore: true*/ cwd, ...segments),
    resolve(/*turbopackIgnore: true*/ cwd, '..', ...segments),
    resolve(/*turbopackIgnore: true*/ cwd, '..', '..', ...segments),
    resolve(/*turbopackIgnore: true*/ dirname(fileURLToPath(import.meta.url)), '..', '..', ...segments),
  )
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  throw Error(`Required asset not found: ${segments.join('/')}`)
}
