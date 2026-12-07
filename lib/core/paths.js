import os from 'node:os'
import path from 'node:path'

/** Expand a leading ~ and resolve relative paths against baseDir. */
export function resolveUserPath(input, baseDir = process.cwd()) {
  const value = String(input ?? '').trim()
  if (!value) return ''
  if (value === '~') return os.homedir()
  const expanded = value.startsWith('~/') || value.startsWith('~\\')
    ? path.join(os.homedir(), value.slice(2))
    : value
  return path.isAbsolute(expanded) ? expanded : path.resolve(baseDir, expanded)
}

/** Stable per-plugin data directory under DSH home. */
export function resolveDataDir(pluginName, configured) {
  if (configured && String(configured).trim()) {
    return resolveUserPath(configured)
  }
  const root = process.env.DSH_PLUGIN_DATA_DIR
    ? resolveUserPath(process.env.DSH_PLUGIN_DATA_DIR)
    : process.env.DSH_HOME
      ? path.join(process.env.DSH_HOME, 'plugin-data')
      : path.join(os.homedir(), '.dsh', 'plugin-data')
  return path.join(root, pluginName)
}
