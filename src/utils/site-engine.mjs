// Per-site engine assignment (roadmap C3 / decision D-14).
//
// "On this site, behave like this" is a property of the site (integration),
// not of the engine: the engine is just one item inside the site's rules.
// These helpers are pure so the resolution logic is unit-testable and so
// both the content script (session init) and the settings UI (picker value)
// share one truth.

import {
  parseEngineSelection,
  selectionFromSiteOverride,
} from '../config/engine-selection.mjs'
export { matchSiteName } from './match-site-name.mjs'

/**
 * Returns the explicit per-site engine selection override if configured for
 * `siteName`, or `''` when no explicit site override exists (never falls back
 * to the global default model so callers such as dual-track routing can
 * distinguish a site rule from the global default).
 */
export function resolveExplicitSiteEngineOverride(config, siteName) {
  const override = siteName ? config?.siteEngineOverrides?.[siteName] : null
  const selection = selectionFromSiteOverride(override)
  return parseEngineSelection(selection) ? selection : ''
}

/**
 * The engine a conversation started on `siteName` should use: the site's
 * explicit override when one is set, else the global default selection.
 * The returned shape matches how config itself carries a selection, so it
 * can be fed straight into initSession / model pickers.
 *
 * @param {{ modelName?: string, apiMode?: object|null, siteEngineOverrides?: Record<string, {modelName?: string, apiMode?: object|null}> }} config
 * @param {string|null} siteName
 * @returns {{ modelName?: string, apiMode?: object|null }}
 */
export function resolveEngineForSite(config, siteName) {
  const explicit = resolveExplicitSiteEngineOverride(config, siteName)
  if (explicit) {
    return { modelName: explicit, apiMode: null }
  }
  return { modelName: config?.modelName, apiMode: config?.apiMode ?? null }
}
