// Dependency-free hostname site matcher shared by the thin content-script shell
// (`content-script.js`) and full site-engine helpers (`src/utils/site-engine.mjs`).

/**
 * Resolve which hostname-derived site key the current page belongs to.
 * Precedence: custom regex (exclusive when useSiteRegexOnly) -> built-in adapter keys.
 *
 * @param {{ siteRegex?: string, useSiteRegexOnly?: boolean }} config
 * @param {string} hostname
 * @param {readonly string[]} siteKeys
 * @returns {string|null}
 */
export function matchSiteName(config, hostname, siteKeys) {
  if (!hostname || !Array.isArray(siteKeys)) return null
  if (config?.useSiteRegexOnly) {
    if (!config.siteRegex) return null
    try {
      const matches = hostname.match(config.siteRegex)
      if (matches) return matches[0]
    } catch {
      // Invalid user regex syntax — no match
    }
    return null
  }
  if (config?.siteRegex) {
    try {
      const userMatches = hostname.match(config.siteRegex)
      if (userMatches) return userMatches[0]
    } catch {
      // Invalid user regex syntax — continue with built-in
    }
  }
  const escaped = siteKeys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (escaped.length === 0) return null
  const builtInRegex = new RegExp(`(?:^|\\.)(${escaped.join('|')})(?:\\.|$)`)
  const builtInMatches = hostname.match(builtInRegex)
  if (builtInMatches) return builtInMatches[1]
  return null
}
