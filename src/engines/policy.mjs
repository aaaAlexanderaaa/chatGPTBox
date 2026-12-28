import { WEB_ENGINE_DEFINITIONS, engineIsEnabled, operationIsImplemented } from './catalog.mjs'
import { EngineError, EngineOperation as Op } from './contract.mjs'

export const ENGINE_EXPOSURE_VERSION = 2

const NON_ADMIN_EXTENSION_OPERATIONS = new Set([
  Op.Generate,
  Op.Append,
  'chatgptweb.conversation.delete',
  'chatgptweb.message.feedback',
])

function fullExternalOperations(definition) {
  return [
    ...Object.entries(definition.operations || {})
      .filter(
        ([name, capability]) =>
          capability.implemented &&
          ![Op.ReadRun, Op.RecoverRun, Op.CancelRun, Op.ReleaseRun].includes(name),
      )
      .map(([name]) => name),
    ...(definition.externalExtensionOperations || []),
  ]
}

export function defaultEngineExposure() {
  return { externalEnabled: false }
}

export function normalizeEngineExposure(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaultEngineExposure()
  return {
    externalEnabled: value.externalEnabled === true,
  }
}

// Called once by the serialized background owner, never as a side effect of a
// settings read. Runtime readiness must not change a user's authorization.
export function migrateEngineExposure(config, definitions = WEB_ENGINE_DEFINITIONS) {
  const current = config.engineExposureVersion === ENGINE_EXPOSURE_VERSION
  const wasV1 = config.engineExposureVersion === 1
  const previous =
    config.engineExposure &&
    typeof config.engineExposure === 'object' &&
    !Array.isArray(config.engineExposure)
      ? config.engineExposure
      : {}
  const exposure = {}
  for (const definition of definitions) {
    if (current) {
      exposure[definition.id] = normalizeEngineExposure(previous[definition.id])
      continue
    }
    if (Object.hasOwn(previous, definition.id)) {
      const entry = previous[definition.id]
      if (wasV1 && entry?.externalEnabled === true && Array.isArray(entry.operations)) {
        // Never silently widen a restricted v1 operation list (e.g. generate-only)
        // to full private history access without explicit re-opt-in.
        const required = fullExternalOperations(definition)
        const hadFullGrants = required.every((op) => entry.operations.includes(op))
        exposure[definition.id] = { externalEnabled: hadFullGrants }
      } else {
        exposure[definition.id] = normalizeEngineExposure(entry)
      }
      continue
    }
    const wasExternal = config.apiServerEnabled === true && engineIsEnabled(config, definition)
    exposure[definition.id] = { externalEnabled: wasExternal }
  }
  return { engineExposureVersion: ENGINE_EXPOSURE_VERSION, engineExposure: exposure }
}

export function assertEngineAdmission(config, definition, operation, caller) {
  if (!caller || !['extension', 'api', 'mcp'].includes(caller.kind) || !caller.principal)
    throw new EngineError('OPERATION_NOT_EXPOSED', 'An authenticated engine caller is required.')
  if (!engineIsEnabled(config, definition))
    throw new EngineError(
      'ENGINE_DISABLED',
      `${definition.label} is disabled. Enable it in Settings → Engines & API.`,
    )
  if (caller.kind === 'extension') {
    if (caller.admin === true) return
    if (
      NON_ADMIN_EXTENSION_OPERATIONS.has(operation) &&
      operationIsImplemented(definition, operation)
    )
      return
    throw new EngineError('OPERATION_NOT_EXPOSED', `${operation} requires an extension page.`)
  }
  if (
    definition.extensionOperations?.includes(operation) &&
    !definition.externalExtensionOperations?.includes(operation)
  )
    throw new EngineError(
      'OPERATION_NOT_EXPOSED',
      'This resource operation is internal to the extension.',
    )
  const exposure = normalizeEngineExposure(config.engineExposure?.[definition.id])
  if (!exposure.externalEnabled)
    throw new EngineError(
      'EXTERNAL_ACCESS_DISABLED',
      `External access to ${definition.label} is disabled. Enable it in Settings → Local API & MCP.`,
    )
  if (!operationIsImplemented(definition, operation))
    throw new EngineError(
      'OPERATION_NOT_EXPOSED',
      `${operation} is not exposed for ${definition.label}.`,
    )
}

export function assertRunAccess(record, caller) {
  if (
    !caller?.principal ||
    !['extension', 'api', 'mcp'].includes(caller.kind) ||
    (!(caller.kind === 'extension' && caller.admin === true) &&
      record.principal !== caller.principal)
  )
    throw new EngineError(
      'OPERATION_NOT_EXPOSED',
      'This execution belongs to a different authenticated caller.',
    )
}

export function effectiveEngineOperations(config, definition, caller) {
  return [
    ...Object.entries(definition.operations || {})
      .filter(([, capability]) => capability.implemented)
      .map(([name]) => name),
    ...(definition.extensionOperations || []),
  ].filter((operation) => {
    if ([Op.ReadRun, Op.RecoverRun, Op.CancelRun, Op.ReleaseRun].includes(operation)) return false // inherited from a specific owned run
    try {
      assertEngineAdmission(config, definition, operation, caller)
      return true
    } catch {
      return false
    }
  })
}
