import { GEMINI_WEB_MAX_TABS } from '../config/gemini-web.mjs'

export const GEMINI_WEB_RUNTIME_KEY = 'geminiWebRuntimeV1'

export function isGeminiPage(raw) {
  try {
    const url = new URL(raw)
    return (
      url.origin === 'https://gemini.google.com' &&
      /^\/app(?:\/[a-zA-Z0-9_-]+)?\/?$/.test(url.pathname)
    )
  } catch {
    return false
  }
}

export function notSent(message) {
  const error = new Error(message)
  error.dispatched = false
  return error
}

export function nativeError(result, unsent = false) {
  return Object.assign(new Error(result.message || 'Gemini could not confirm this operation.'), {
    code: result.code,
    ...(result.accountBlocked === true ? { accountBlocked: true } : {}),
    ...(unsent || result.dispatched === false ? { dispatched: false } : {}),
  })
}

export function holdsOf(state) {
  return Object.values(state.holds)
}

export function checkedEntry(state, entry) {
  const current = state.tabs.find(
    (item) =>
      item.tabId === entry.tabId &&
      item.ownerId === entry.ownerId &&
      item.binding === entry.binding,
  )
  if (!current)
    throw new Error('The Gemini writer allocation changed. No request will be replayed.')
  return current
}

export function createGeminiJournal({ browser, setConfig, now }) {
  let stateQueue = Promise.resolve()
  let submissionQueue = Promise.resolve()
  let observedAccountPause = null

  async function load() {
    const stored = await browser.storage.local.get(GEMINI_WEB_RUNTIME_KEY)
    if (!stored || typeof stored !== 'object')
      throw notSent(
        'Gemini safety state could not be read. Check extension storage before sending.',
      )
    let value = stored[GEMINI_WEB_RUNTIME_KEY]
    if (value === undefined)
      return {
        version: 2,
        tabs: [],
        holds: {},
        accountSalt: '',
        accountFingerprint: '',
      }
    if (value && (value.version === undefined || value.version === 1)) {
      const previous = value.hold
      if (previous && (typeof previous !== 'object' || typeof previous.requestId !== 'string'))
        throw new Error('The legacy Gemini hold cannot be identified. Inspect its safety state.')
      const tab = value.tabs?.find((entry) => entry.tabId === previous?.tabId)
      const { hold: _legacyHold, ...rest } = value
      void _legacyHold
      value = {
        ...rest,
        version: 2,
        holds: previous
          ? { [previous.requestId]: { ...previous, binding: previous.binding || tab?.binding } }
          : {},
      }
    }
    if (value && value.version === 2 && 'hold' in value) {
      const { hold: _legacyFence, ...rest } = value
      void _legacyFence
      value = rest
    }
    if (
      !value ||
      value.version !== 2 ||
      !Array.isArray(value.tabs) ||
      value.tabs.length > GEMINI_WEB_MAX_TABS ||
      !value.holds ||
      typeof value.holds !== 'object' ||
      Array.isArray(value.holds) ||
      Object.entries(value.holds).some(([id, hold]) => !id || hold?.requestId !== id)
    )
      throw new Error(
        'Gemini safety state is invalid. Inspect the website before repairing local state.',
      )
    if (
      (value.accountSalt &&
        (typeof value.accountSalt !== 'string' || value.accountSalt.length > 128)) ||
      (value.accountFingerprint && !/^[a-f0-9]{64}$/.test(value.accountFingerprint)) ||
      [...value.tabs, ...(value.readTab ? [value.readTab] : [])].some(
        (entry) =>
          !Number.isInteger(entry?.tabId) ||
          typeof entry.ownerId !== 'string' ||
          typeof entry.binding !== 'string' ||
          entry.accountSalt !== value.accountSalt ||
          entry.accountFingerprint !== value.accountFingerprint,
      )
    )
      throw new Error(
        'Gemini account or tab binding state is invalid. Check the website before repairing local state.',
      )
    return structuredClone(value)
  }

  async function save(state) {
    await browser.storage.local.set({ [GEMINI_WEB_RUNTIME_KEY]: state })
  }

  function stateAction(change, write = false) {
    const pending = stateQueue
      .catch(() => {})
      .then(async () => {
        const state = await load()
        const result = await change(state)
        if (write) await save(state)
        return structuredClone(result)
      })
    stateQueue = pending.then(
      () => {},
      () => {},
    )
    return pending
  }

  const mutate = (change) => stateAction(change, true)

  function submissionAction(action) {
    const pending = submissionQueue.catch(() => {}).then(action)
    submissionQueue = pending.then(
      () => {},
      () => {},
    )
    return pending
  }

  async function pauseAccount(error) {
    if (error.accountBlocked !== true) return
    observedAccountPause = { code: error.code, message: error.message, at: now() }
    await submissionAction(() =>
      mutate((state) => {
        state.accountPause = observedAccountPause
      }),
    )
    await setConfig({ geminiWebReady: false })
  }

  const persistEntry = (entry) =>
    mutate((state) => {
      Object.assign(checkedEntry(state, entry), {
        documentId: entry.documentId,
        writerEpoch: entry.writerEpoch,
      })
    })

  async function updateHold(entry, requestId, change) {
    return mutate((state) => {
      const current = state.holds[requestId]
      if (
        !current ||
        current.ownerId !== entry.ownerId ||
        current.documentId !== entry.documentId ||
        current.writerEpoch !== (entry.writerEpoch || 0)
      )
        throw new Error('The Gemini submission protection changed. Inspect its original execution.')
      return change(state, current)
    })
  }

  const clearHold = (entry, requestId) =>
    updateHold(entry, requestId, (state) => {
      delete state.holds[requestId]
    })

  async function checkAccountPause() {
    const paused = observedAccountPause || (await stateAction((state) => state.accountPause))
    if (paused || observedAccountPause)
      throw new Error(
        (observedAccountPause || paused).message ||
          'Check the paused Gemini account before submitting another request.',
      )
  }

  return {
    stateAction,
    mutate,
    submissionAction,
    pauseAccount,
    persistEntry,
    updateHold,
    clearHold,
    checkAccountPause,
    getObservedAccountPause: () => observedAccountPause,
    setObservedAccountPause: (value) => {
      observedAccountPause = value
    },
  }
}
