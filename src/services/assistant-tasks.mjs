import Browser from 'webextension-polyfill'
import { isEnabledEngineSelection } from '../config/engine-selection.mjs'
import { normalizeDomainHost } from '../config/native-chatgpt.mjs'
import { ASSISTANT_TASK_PORT, RuntimeMessage } from '../protocol/messages.mjs'

export const ASSISTANT_TASKS_STORAGE_KEY = 'assistantTasks'
export const MAX_ASSISTANT_TASKS = 40

export const ASSISTANT_TASK_ACTIVE_STATUSES = Object.freeze(
  new Set(['queued', 'preparing', 'submitted', 'thinking', 'streaming']),
)

export const ASSISTANT_TASK_TERMINAL_STATUSES = Object.freeze(
  new Set(['completed', 'stopped', 'incomplete', 'failed']),
)

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'fbclid',
  'gclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  'ref',
  'spm',
])

/**
 * Normalize a page URL for deterministic local history lookup.
 * Strips marketing tracking parameters and ordinary fragment anchors, while
 * preserving SPA hash routes (`#/...`).
 */
export function normalizeSourceUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return ''
  try {
    const parsed = new URL(rawUrl.trim())
    if (!['http:', 'https:', 'file:'].includes(parsed.protocol)) return ''
    const keptParams = []
    for (const [k, v] of parsed.searchParams.entries()) {
      if (TRACKING_QUERY_PARAMS.has(k.toLowerCase())) continue
      keptParams.push([k, v])
    }
    keptParams.sort(([a], [b]) => a.localeCompare(b))
    const search = keptParams.length ? `?${new URLSearchParams(keptParams).toString()}` : ''
    const pathname = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : parsed.pathname
    const hash = parsed.hash && parsed.hash.startsWith('#/') ? parsed.hash : ''
    return `${parsed.origin}${pathname}${search}${hash}`
  } catch {
    return ''
  }
}

export function isAssistantTaskActive(task) {
  return Boolean(task && ASSISTANT_TASK_ACTIVE_STATUSES.has(task.status))
}

/**
 * Deterministic fast/deep dual-track engine resolver.
 * Priority: explicit temporaryEngine > fnEngine > domain preference > siteEngine >
 * fast/deep dual track default > global config.modelName.
 */
export function resolveDualTrackEngine({
  intent = '',
  scope = 'selection',
  output = 'chat',
  fnEngine = '',
  siteEngine = '',
  temporaryEngine = '',
  hostname = '',
  config = {},
} = {}) {
  const host = normalizeDomainHost(hostname)
  const domainEngine = host ? config?.sitePreferences?.[host]?.engine || '' : ''
  const isDeepScope =
    intent === 'deep' ||
    output === 'annotations' ||
    ['page', 'multi-tab', 'pdf', 'url'].includes(scope)
  const isFastScope =
    intent === 'fast' ||
    output === 'replacement' ||
    ['selection', 'input', 'region', 'element'].includes(scope)

  const pickValid = (candidate) =>
    typeof candidate === 'string' && candidate.trim() && isEnabledEngineSelection(candidate, config)
      ? candidate.trim()
      : ''

  const fastCandidate = pickValid(config?.fastEngineSelection)
  const deepCandidate = pickValid(config?.deepEngineSelection)
  const globalCandidate = pickValid(config?.modelName) || config?.modelName || ''

  const explicit =
    pickValid(temporaryEngine) ||
    pickValid(fnEngine) ||
    pickValid(domainEngine) ||
    pickValid(siteEngine)

  let engine = explicit
  let track = explicit ? 'explicit' : 'default'

  if (!engine) {
    if (isDeepScope && deepCandidate) {
      engine = deepCandidate
      track = 'deep'
    } else if (isFastScope && fastCandidate) {
      engine = fastCandidate
      track = 'fast'
    } else if (deepCandidate && !isFastScope) {
      engine = deepCandidate
      track = 'deep'
    } else if (fastCandidate && !isDeepScope) {
      engine = fastCandidate
      track = 'fast'
    } else {
      engine = globalCandidate
      track = isDeepScope ? 'deep' : 'fast'
    }
  }

  let alternateEngine = ''
  if (deepCandidate && deepCandidate !== engine) {
    alternateEngine = deepCandidate
  } else if (fastCandidate && fastCandidate !== engine) {
    alternateEngine = fastCandidate
  } else if (globalCandidate && globalCandidate !== engine) {
    alternateEngine = globalCandidate
  }

  return {
    engine,
    track,
    fastEngine: fastCandidate || globalCandidate,
    deepEngine: deepCandidate || globalCandidate,
    alternateEngine,
  }
}

/**
 * Sort functions by domain usage frequency first (local counts only), preserving
 * base catalog order for ties.
 */
export function sortFunctionsByDomainUsage(functions, usageByDomain = {}, hostname = '') {
  if (!Array.isArray(functions) || functions.length <= 1) return functions || []
  const host = normalizeDomainHost(hostname)
  const domainCounts = host && usageByDomain?.[host] && typeof usageByDomain[host] === 'object'
    ? usageByDomain[host]
    : null
  const globalCounts =
    usageByDomain?.__global && typeof usageByDomain.__global === 'object'
      ? usageByDomain.__global
      : null
  if (!domainCounts && !globalCounts) return functions
  return functions
    .map((item, idx) => ({
      item,
      idx,
      domainScore: Number(domainCounts?.[item.id]) || 0,
      globalScore: Number(globalCounts?.[item.id]) || 0,
    }))
    .sort((a, b) => {
      if (b.domainScore !== a.domainScore) return b.domainScore - a.domainScore
      if (b.globalScore !== a.globalScore) return b.globalScore - a.globalScore
      return a.idx - b.idx
    })
    .map(({ item }) => item)
}

export function incrementDomainFunctionUsage(usageByDomain = {}, hostname = '', functionId = '') {
  if (!functionId || typeof functionId !== 'string') return usageByDomain
  const next = usageByDomain && typeof usageByDomain === 'object' ? structuredClone(usageByDomain) : {}
  const host = normalizeDomainHost(hostname)
  const bump = (bucketKey) => {
    const bucket = next[bucketKey] && typeof next[bucketKey] === 'object' ? next[bucketKey] : {}
    bucket[functionId] = (Number(bucket[functionId]) || 0) + 1
    // Keep top 40 function counters per bucket
    const entries = Object.entries(bucket)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 40)
    next[bucketKey] = Object.fromEntries(entries)
  }
  bump('__global')
  if (host) {
    bump(host)
    // Cap tracked domains to 60 so storage stays bounded
    const domainKeys = Object.keys(next).filter((k) => k !== '__global')
    if (domainKeys.length > 60) {
      for (const stale of domainKeys.slice(0, domainKeys.length - 60)) {
        delete next[stale]
      }
    }
  }
  return next
}

export function createAssistantTaskStore(storage = Browser.storage?.local) {
  let writeQueue = Promise.resolve()

  const readRaw = async () => {
    const data = await storage.get({ [ASSISTANT_TASKS_STORAGE_KEY]: [] })
    return Array.isArray(data?.[ASSISTANT_TASKS_STORAGE_KEY])
      ? data[ASSISTANT_TASKS_STORAGE_KEY]
      : []
  }

  const trimTasks = (tasks) => {
    if (tasks.length <= MAX_ASSISTANT_TASKS) return tasks
    const active = tasks.filter(isAssistantTaskActive)
    const settled = tasks.filter((item) => !isAssistantTaskActive(item))
    const keepSettled = Math.max(0, MAX_ASSISTANT_TASKS - active.length)
    const kept = [...active, ...settled.slice(0, keepSettled)]
    kept.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
    return kept
  }

  const enqueue = (fn) => {
    const task = writeQueue.catch(() => {}).then(fn)
    writeQueue = task.then(
      () => {},
      () => {},
    )
    return task
  }

  return {
    async list() {
      const tasks = await readRaw()
      return tasks.sort(
        (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0),
      )
    },
    async get(taskId) {
      if (!taskId) return null
      const tasks = await readRaw()
      return tasks.find((item) => item.taskId === taskId) || null
    },
    upsert(record) {
      return enqueue(async () => {
        const tasks = await readRaw()
        const idx = tasks.findIndex((item) => item.taskId === record.taskId)
        const now = Date.now()
        const merged = {
          ...(idx >= 0 ? tasks[idx] : {}),
          ...record,
          updatedAt: now,
          createdAt: idx >= 0 ? tasks[idx].createdAt || now : record.createdAt || now,
        }
        if (idx >= 0) tasks[idx] = merged
        else tasks.unshift(merged)
        const trimmed = trimTasks(tasks)
        await storage.set({ [ASSISTANT_TASKS_STORAGE_KEY]: trimmed })
        return merged
      })
    },
    patch(taskId, updater) {
      return enqueue(async () => {
        const tasks = await readRaw()
        const idx = tasks.findIndex((item) => item.taskId === taskId)
        if (idx < 0) return null
        const patchValue = typeof updater === 'function' ? updater(tasks[idx]) : updater
        if (!patchValue) return tasks[idx]
        const next = {
          ...tasks[idx],
          ...patchValue,
          taskId,
          updatedAt: Date.now(),
        }
        tasks[idx] = next
        const trimmed = trimTasks(tasks)
        await storage.set({ [ASSISTANT_TASKS_STORAGE_KEY]: trimmed })
        return next
      })
    },
    remove(taskId) {
      return enqueue(async () => {
        const tasks = await readRaw()
        const next = tasks.filter((item) => item.taskId !== taskId)
        if (next.length === tasks.length) return tasks
        await storage.set({ [ASSISTANT_TASKS_STORAGE_KEY]: next })
        return next
      })
    },
    markRead(taskId) {
      return enqueue(async () => {
        const tasks = await readRaw()
        let changed = false
        for (let i = 0; i < tasks.length; i++) {
          if (taskId ? tasks[i].taskId === taskId : tasks[i].unread) {
            if (tasks[i].unread) {
              tasks[i] = { ...tasks[i], unread: false }
              changed = true
            }
          }
        }
        if (changed) await storage.set({ [ASSISTANT_TASKS_STORAGE_KEY]: tasks })
        return tasks
      })
    },
    reconcileOrphaned(activeTaskIds = new Set()) {
      return enqueue(async () => {
        const tasks = await readRaw()
        let changed = false
        for (let i = 0; i < tasks.length; i++) {
          const item = tasks[i]
          if (isAssistantTaskActive(item) && !activeTaskIds.has(item.taskId)) {
            tasks[i] = {
              ...item,
              status: 'incomplete',
              outcome: 'incomplete',
              error:
                item.error ||
                'The background worker restarted before this task finished. You can retry or inspect the engine session.',
              updatedAt: Date.now(),
            }
            changed = true
          }
        }
        if (changed) await storage.set({ [ASSISTANT_TASKS_STORAGE_KEY]: tasks })
        return tasks
      })
    },
  }
}

export async function requestAssistantTaskList() {
  return Browser.runtime.sendMessage({ type: RuntimeMessage.AssistantTaskList, data: {} })
}

export async function requestAssistantTaskCreate(payload) {
  return Browser.runtime.sendMessage({ type: RuntimeMessage.AssistantTaskCreate, data: payload })
}

export async function requestAssistantTaskCancel(taskId) {
  return Browser.runtime.sendMessage({
    type: RuntimeMessage.AssistantTaskCancel,
    data: { taskId },
  })
}

export async function requestAssistantTaskDelete(taskId) {
  return Browser.runtime.sendMessage({
    type: RuntimeMessage.AssistantTaskDelete,
    data: { taskId },
  })
}

export async function requestAssistantTaskMarkRead(taskId = null) {
  return Browser.runtime.sendMessage({
    type: RuntimeMessage.AssistantTaskMarkRead,
    data: { taskId },
  })
}

export async function requestAssistantTaskHandoff(taskId, { openSidePanel = false, tabId, windowId } = {}) {
  return Browser.runtime.sendMessage({
    type: RuntimeMessage.AssistantTaskHandoff,
    data: { taskId, openSidePanel, tabId, windowId },
  })
}

export async function requestUrlSessions(url) {
  return Browser.runtime.sendMessage({
    type: RuntimeMessage.QueryUrlSessions,
    data: { url },
  })
}

export async function requestRecordFunctionUsage(hostname, functionId) {
  return Browser.runtime.sendMessage({
    type: RuntimeMessage.RecordFunctionUsage,
    data: { hostname, functionId },
  })
}

export const listAssistantTasks = requestAssistantTaskList
export const startAssistantTask = requestAssistantTaskCreate
export const cancelAssistantTask = requestAssistantTaskCancel
export const deleteAssistantTask = requestAssistantTaskDelete
export const markAssistantTaskRead = requestAssistantTaskMarkRead
export const queryUrlSessions = requestUrlSessions
export const recordDomainFunctionUsage = requestRecordFunctionUsage

/**
 * Subscribe to background assistant task snapshots, status updates, and
 * low-latency streaming packets over `ASSISTANT_TASK_PORT`.
 */
export function subscribeAssistantTasks(onEvent, { watchTaskId = null } = {}) {
  let port = null
  let disposed = false
  try {
    port = Browser.runtime.connect({ name: ASSISTANT_TASK_PORT })
  } catch {
    return () => {}
  }

  const onMessage = (msg) => {
    if (disposed || !msg || typeof msg !== 'object') return
    onEvent?.(msg)
  }
  const onDisconnect = () => {
    port = null
  }
  port.onMessage.addListener(onMessage)
  port.onDisconnect.addListener(onDisconnect)

  if (watchTaskId) {
    try {
      port.postMessage({ type: 'watch', taskId: watchTaskId })
    } catch {
      // ignore
    }
  }

  return () => {
    if (disposed) return
    disposed = true
    if (port) {
      if (watchTaskId) {
        try {
          port.postMessage({ type: 'unwatch', taskId: watchTaskId })
        } catch {
          // ignore
        }
      }
      try {
        port.onMessage.removeListener(onMessage)
        port.onDisconnect.removeListener(onDisconnect)
        port.disconnect()
      } catch {
        // ignore
      }
      port = null
    }
  }
}
