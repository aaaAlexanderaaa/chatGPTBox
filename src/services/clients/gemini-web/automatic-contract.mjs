import {
  GEMINI_WEB_MODEL_DESCRIPTION,
  GEMINI_WEB_THINKING_LEVEL,
} from '../../../config/gemini-web.mjs'
import { GEMINI_NATIVE_CONTRACTS } from './native-profiles.mjs'
import { discoverStructuralGeminiContract } from './structural-contract.mjs'

export async function resolveAutomaticGeminiContract(inventory, options = {}) {
  const known = options.contracts || GEMINI_NATIVE_CONTRACTS
  const fetcher = options.fetch || globalThis.fetch
  if (
    inventory?.ok !== true ||
    !/^boq-gemini-web-uiserver\.BardChatUi\.[a-zA-Z0-9_.-]{1,180}$/.test(inventory.version || '') ||
    !Array.isArray(inventory.sourceUrls) ||
    inventory.sourceUrls.length < 2 ||
    inventory.sourceUrls.length > 4 ||
    new Set(inventory.sourceUrls).size !== inventory.sourceUrls.length
  )
    return null

  for (const raw of inventory.sourceUrls) {
    try {
      if (typeof raw !== 'string' || raw.length > 4096) return null
      const url = new URL(raw)
      const decodedPath = decodeURIComponent(url.pathname)
      if (
        url.origin !== 'https://gemini.gstatic.com' ||
        url.username ||
        url.password ||
        (url.search && !/^\?wli=BardChatUi\.[a-zA-Z0-9_.%:-]{1,200}$/.test(url.search)) ||
        url.hash ||
        /(?:^|\/)\.\.?(?:\/|$)/.test(decodedPath) ||
        (!url.pathname.startsWith('/_/js/') &&
          !url.pathname.startsWith('/_/mss/boq-gemini-web-uiserver/_/js/')) ||
        !url.pathname.includes(`/k=${inventory.version}/`)
      )
        return null
    } catch {
      return null
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12000)
  let total = 0
  try {
    let targetUrls = inventory.sourceUrls
    if (targetUrls.length > 2) {
      const runtimeUrls = targetUrls.filter((raw) => /\/m=_b(?:\/|$)/.test(new URL(raw).pathname))
      const vLefieUrls = targetUrls.filter((raw) => {
        const pathname = new URL(raw).pathname
        return !/\/m=_b(?:\/|$)/.test(pathname) && /\/m=vLefie(?:\/|$)/.test(pathname)
      })
      const exmUrls = targetUrls.filter((raw) => {
        const pathname = new URL(raw).pathname
        return !/\/m=_b(?:\/|$)/.test(pathname) && /\/exm=_b\//.test(pathname)
      })
      const appUrls = vLefieUrls.length === 1 ? vLefieUrls : exmUrls
      if (runtimeUrls.length === 1 && appUrls.length === 1) {
        targetUrls = [runtimeUrls[0], appUrls[0]]
      }
    }

    const sources = await Promise.all(
      targetUrls.map(async (url) => {
        const response = await fetcher(url, {
          method: 'GET',
          credentials: 'omit',
          redirect: 'error',
          cache: 'force-cache',
          signal: controller.signal,
        })
        if (
          !response.ok ||
          (response.url && response.url !== url) ||
          Number(response.headers.get('content-length')) > 8 * 1024 * 1024
        )
          throw new Error('Public code unavailable.')
        const reader = response.body?.getReader()
        if (!reader) throw new Error('Public code unavailable.')
        const decoder = new TextDecoder('utf-8', { fatal: true })
        let source = ''
        try {
          for (;;) {
            const chunk = await reader.read()
            if (chunk.done) break
            total += chunk.value.byteLength
            if (total > 8 * 1024 * 1024)
              throw new Error('Public code exceeds the inspection limit.')
            source += decoder.decode(chunk.value, { stream: true })
          }
          return source + decoder.decode()
        } finally {
          await reader.cancel().catch(() => {})
          reader.releaseLock()
        }
      }),
    )

    const targetModel = known[0]?.modelDescription || GEMINI_WEB_MODEL_DESCRIPTION
    const targetThinking = known[0]?.thinkingLevel || GEMINI_WEB_THINKING_LEVEL
    return await discoverStructuralGeminiContract(sources, inventory.version, {
      modelDescription: targetModel,
      thinkingLevel: targetThinking,
    })
  } catch {
    return null
  } finally {
    controller.abort()
    clearTimeout(timer)
  }
}
