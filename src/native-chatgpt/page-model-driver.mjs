// DOM driver for ChatGPT's native model switcher and composer thinking-effort controls.
// Drives only visible native controls; never wraps window.fetch or page globals.
import {
  extractModelLabelFromTrigger,
  matchesEffort,
  matchesModelLabel,
  parseObservedEffort,
} from './model-lock-policy.mjs'

const EXTENSION_OWNED_SELECTOR =
  '[data-chatgptbox-native-dock], [data-chatgptbox-assistant], [data-chatgptbox-native-draft], [data-chatgptbox-native-paste]'

const NON_EFFORT_PILL_RE =
  /\b(?:search|web|canvas|study|research|image|attach|upload|voice|dictate|connector|app|code|agent)\b|搜索|画布|畫布|研究|图片|圖片|附件|语音|語音/i

const THINKING_PILL_HINT_RE =
  /\b(?:thinking|reason(?:ing)?|pro|light|low|quick|standard|medium|extended|high|heavy|extra[\s-]*high|xhigh|max)\b|思考|推理|轻度|輕度|标准|標準|进阶|進階|深度|深入|极高|極高|快速/i

const KNOWN_MODEL_HEADER_RE = /\b(?:chatgpt|gpt[\s-]*\d|o[1-9])\b/i

const SUBMENU_SKIP_RE = /\b(?:configure|upgrade|settings|help|logout)\b|配置|升级|升級|设置|設定/i

const EFFORT_ORDER_4 = ['min', 'standard', 'extended', 'max']
const EFFORT_ORDER_5 = ['min', 'standard', 'extended', 'xhigh', 'max']

function isOwnedByExtension(element) {
  return Boolean(element?.closest?.(EXTENSION_OWNED_SELECTOR))
}

function isVisibleElement(element, doc) {
  if (!element || !element.isConnected) return false
  if (element.disabled || element.getAttribute('aria-disabled') === 'true') return false
  if (element.closest('[hidden], [aria-hidden="true"], [inert]')) return false
  const style = doc.defaultView?.getComputedStyle?.(element)
  if (style && (style.display === 'none' || style.visibility === 'hidden')) return false
  return true
}

function isInteractiveElement(element, doc) {
  return isVisibleElement(element, doc) && !isOwnedByExtension(element)
}

function escapeAttrValue(value) {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value)
  }
  return String(value).replace(/["\\]/g, '\\$&')
}

function sleep(win, ms) {
  return new Promise((resolve) => win.setTimeout(resolve, ms))
}

async function waitForCondition(doc, predicate, timeoutMs = 550) {
  const immediate = predicate()
  if (immediate) return immediate
  const win = doc.defaultView
  return new Promise((resolve) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      observer.disconnect()
      win.clearTimeout(timer)
      resolve(value)
    }
    const observer = new win.MutationObserver(() => {
      const result = predicate()
      if (result) finish(result)
    })
    if (doc.body) {
      observer.observe(doc.body, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true,
      })
    }
    const timer = win.setTimeout(() => finish(predicate() || null), timeoutMs)
  })
}

export function isLoggedOutChatgptPage(doc) {
  return Boolean(doc.querySelector('button[data-testid="login-button"]'))
}

export function hasExistingConversationTurns(doc) {
  return Boolean(
    doc.querySelector(
      '[data-message-author-role], article[data-testid^="conversation-turn-"], [data-testid^="conversation-turn-"]',
    ),
  )
}

export function findModelSwitcherTrigger(doc) {
  const directSelectors = [
    'button[data-testid="model-switcher-dropdown-button"]',
    'button[aria-label*="Model selector" i]',
    'button[aria-label*="模型选择"]',
    'button[aria-label*="選擇模型"]',
    'button[style*="--vt-thread-model-switcher"]',
  ]
  for (const selector of directSelectors) {
    const candidates = doc.querySelectorAll(selector)
    for (const candidate of candidates) {
      if (isInteractiveElement(candidate, doc)) return candidate
    }
  }
  const fallbackButtons = doc.querySelectorAll(
    'header button[aria-haspopup="menu"], main button[aria-haspopup="menu"]',
  )
  for (const button of fallbackButtons) {
    if (!isInteractiveElement(button, doc)) continue
    if (button.closest('form')) continue
    const label = extractModelLabelFromTrigger(button.getAttribute('aria-label'), button.textContent)
    if (KNOWN_MODEL_HEADER_RE.test(label)) return button
  }
  return null
}

export function findThinkingEffortTrigger(doc, editor = null) {
  const form = editor?.closest?.('form') || doc.querySelector('main form') || doc.querySelector('form')
  if (!form) return null

  const explicit = form.querySelectorAll(
    'button[data-testid*="thinking" i][aria-haspopup="menu"], ' +
      'button[aria-label*="thinking effort" i][aria-haspopup="menu"], ' +
      'button[aria-label*="思考" i][aria-haspopup="menu"]',
  )
  for (const candidate of explicit) {
    if (isInteractiveElement(candidate, doc)) return candidate
  }

  const pills = form.querySelectorAll('button.__composer-pill[aria-haspopup="menu"]')
  for (const pill of pills) {
    if (!isInteractiveElement(pill, doc)) continue
    const text = `${pill.getAttribute('aria-label') || ''} ${pill.textContent || ''}`.trim()
    if (!text || NON_EFFORT_PILL_RE.test(text)) continue
    if (THINKING_PILL_HINT_RE.test(text)) return pill
  }

  const menuButtons = form.querySelectorAll('button[aria-haspopup="menu"]')
  for (const button of menuButtons) {
    if (!isInteractiveElement(button, doc)) continue
    const text = `${button.getAttribute('aria-label') || ''} ${button.textContent || ''}`.trim()
    if (!text || NON_EFFORT_PILL_RE.test(text)) continue
    const parsed = parseObservedEffort(text)
    if (parsed.effort) return button
  }
  return null
}

export function findOpenNativeMenus(doc) {
  const candidates = doc.querySelectorAll('[data-testid="model-switcher-dropdown"], [role="menu"]')
  const menus = []
  const seen = new Set()
  for (const el of candidates) {
    if (seen.has(el) || isOwnedByExtension(el)) continue
    if (!el.isConnected || el.closest('[hidden], [aria-hidden="true"]')) continue
    if (el.getAttribute('data-state') === 'closed') continue
    const style = doc.defaultView?.getComputedStyle?.(el)
    if (style && (style.display === 'none' || style.visibility === 'hidden')) continue
    seen.add(el)
    menus.push(el)
  }
  return menus
}

export function observePageModelState(doc, editor = null, catalogMeta = null) {
  const loggedOut = isLoggedOutChatgptPage(doc)
  const hasTurns = hasExistingConversationTurns(doc)
  const modelTrigger = findModelSwitcherTrigger(doc)
  const modelLabel = modelTrigger
    ? extractModelLabelFromTrigger(modelTrigger.getAttribute('aria-label'), modelTrigger.textContent)
    : ''
  const effortTrigger = findThinkingEffortTrigger(doc, editor)
  const effortLabel = effortTrigger
    ? String(effortTrigger.textContent || effortTrigger.getAttribute('aria-label') || '')
        .replace(/\s+/g, ' ')
        .trim()
    : ''
  const effortEntries = catalogMeta?.activeEffortEntries || null
  const parsedEffort = effortLabel
    ? parseObservedEffort(effortLabel, effortEntries)
    : { effort: null, ambiguous: false }
  return {
    loggedOut,
    hasTurns,
    modelTrigger,
    modelLabel,
    effortTrigger,
    effortLabel,
    observedEffort: parsedEffort.effort,
    effortAmbiguous: parsedEffort.ambiguous,
    hasOpenNativeMenu: findOpenNativeMenus(doc).length > 0,
  }
}

export function isUserInteractingWithNativePicker(target, doc, editor = null) {
  if (!target || isOwnedByExtension(target)) return false
  const modelTrigger = findModelSwitcherTrigger(doc)
  if (modelTrigger && (target === modelTrigger || modelTrigger.contains(target))) return true
  const effortTrigger = findThinkingEffortTrigger(doc, editor)
  if (effortTrigger && (target === effortTrigger || effortTrigger.contains(target))) return true
  for (const menu of findOpenNativeMenus(doc)) {
    if (target === menu || menu.contains(target)) return true
  }
  return false
}

export function isNewChatNavigationTrigger(target) {
  if (!target?.closest) return false
  const clickable = target.closest(
    'a[href="/"], button[data-testid="create-new-chat-button"], a[data-testid="create-new-chat-button"]',
  )
  return Boolean(clickable && !isOwnedByExtension(clickable))
}

function dispatchPointerActivate(element, win) {
  if (typeof win.PointerEvent === 'function') {
    element.dispatchEvent(
      new win.PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        button: 0,
        pointerType: 'mouse',
      }),
    )
  }
  element.dispatchEvent(
    new win.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }),
  )
  if (typeof win.PointerEvent === 'function') {
    element.dispatchEvent(
      new win.PointerEvent('pointerup', {
        bubbles: true,
        cancelable: true,
        button: 0,
        pointerType: 'mouse',
      }),
    )
  }
  element.dispatchEvent(
    new win.MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }),
  )
  element.click()
}

async function openRadixMenu(trigger, doc, timeoutMs = 550) {
  const win = doc.defaultView
  const before = new Set(findOpenNativeMenus(doc))
  const pickNewMenu = () => {
    const current = findOpenNativeMenus(doc)
    return current.find((menu) => !before.has(menu)) || current[current.length - 1] || null
  }
  dispatchPointerActivate(trigger, win)
  let menu = await waitForCondition(doc, pickNewMenu, Math.min(280, timeoutMs))
  if (!menu && trigger.getAttribute('aria-expanded') !== 'true') {
    trigger.dispatchEvent(
      new win.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }),
    )
    menu = await waitForCondition(doc, pickNewMenu, timeoutMs)
  }
  return menu
}

async function closeRadixMenu(trigger, doc, previousFocus = null) {
  const win = doc.defaultView
  const openMenus = findOpenNativeMenus(doc)
  if (openMenus.length > 0 || trigger?.getAttribute?.('aria-expanded') === 'true') {
    const target = openMenus[openMenus.length - 1] || trigger || doc.body
    target?.dispatchEvent?.(
      new win.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
    )
    await waitForCondition(doc, () => findOpenNativeMenus(doc).length === 0, 220)
    if (findOpenNativeMenus(doc).length > 0 && trigger?.getAttribute?.('aria-expanded') === 'true') {
      dispatchPointerActivate(trigger, win)
      await waitForCondition(doc, () => findOpenNativeMenus(doc).length === 0, 180)
    }
  }
  if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
    try {
      previousFocus.focus({ preventScroll: true })
    } catch {
      /* ignore focus errors */
    }
  }
}

function isDisabledMenuItem(item) {
  return (
    !item ||
    item.disabled === true ||
    item.getAttribute('aria-disabled') === 'true' ||
    item.hasAttribute('data-disabled')
  )
}

function findModelItemInMenu(menu, targetSlug, catalogMeta) {
  if (!menu) return null
  const exactTestId = menu.querySelector(
    `[data-testid="model-switcher-${escapeAttrValue(targetSlug)}"]`,
  )
  if (exactTestId && !isDisabledMenuItem(exactTestId)) return exactTestId

  const items = menu.querySelectorAll('[role="menuitemradio"], [role="menuitem"]')
  for (const item of items) {
    if (isDisabledMenuItem(item)) continue
    if (item.getAttribute('aria-haspopup') === 'menu') continue
    const testId = item.getAttribute('data-testid') || ''
    if (testId === 'model-configure-modal') continue
    const text = String(item.textContent || '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    if (matchesModelLabel(text, targetSlug, catalogMeta) === 'exact') {
      return item
    }
  }
  return null
}

function findSubmenuTriggers(menu) {
  if (!menu) return []
  const items = menu.querySelectorAll('[role="menuitem"][aria-haspopup="menu"], [data-radix-collection-item][aria-haspopup="menu"]')
  const triggers = []
  for (const item of items) {
    if (isDisabledMenuItem(item)) continue
    const text = String(item.textContent || '').replace(/\s+/g, ' ').trim()
    if (SUBMENU_SKIP_RE.test(text)) continue
    triggers.push(item)
  }
  return triggers.slice(0, 4)
}

export async function selectNativeModel(doc, targetSlug, catalogMeta = null, { timeoutMs = 550 } = {}) {
  const trigger = findModelSwitcherTrigger(doc)
  if (!trigger) return { ok: false, reason: 'model_picker_not_found' }
  const win = doc.defaultView
  const previousFocus = doc.activeElement
  const rootMenu = await openRadixMenu(trigger, doc, timeoutMs)
  if (!rootMenu) {
    await closeRadixMenu(trigger, doc, previousFocus)
    return { ok: false, reason: 'model_menu_did_not_open' }
  }

  let matched = findModelItemInMenu(rootMenu, targetSlug, catalogMeta)
  if (!matched) {
    const subTriggers = findSubmenuTriggers(rootMenu)
    for (const subTrigger of subTriggers) {
      const beforeSub = new Set(findOpenNativeMenus(doc))
      if (typeof win.PointerEvent === 'function') {
        subTrigger.dispatchEvent(new win.PointerEvent('pointermove', { bubbles: true }))
        subTrigger.dispatchEvent(new win.PointerEvent('pointerenter', { bubbles: true }))
      }
      dispatchPointerActivate(subTrigger, win)
      const subMenu = await waitForCondition(
        doc,
        () => findOpenNativeMenus(doc).find((menu) => !beforeSub.has(menu)) || null,
        350,
      )
      if (!subMenu) continue
      matched = findModelItemInMenu(subMenu, targetSlug, catalogMeta)
      if (matched) break
    }
  }

  if (!matched) {
    await closeRadixMenu(trigger, doc, previousFocus)
    return { ok: false, reason: 'model_not_in_menu' }
  }

  if (matched.getAttribute('aria-checked') === 'true') {
    await closeRadixMenu(trigger, doc, previousFocus)
    return { ok: true, alreadySelected: true }
  }

  dispatchPointerActivate(matched, win)
  await waitForCondition(
    doc,
    () =>
      findOpenNativeMenus(doc).length === 0 ||
      matchesModelLabel(
        extractModelLabelFromTrigger(trigger.getAttribute('aria-label'), trigger.textContent),
        targetSlug,
        catalogMeta,
      ) === 'exact',
    timeoutMs,
  )
  await closeRadixMenu(trigger, doc, previousFocus)
  return { ok: true, changed: true }
}

function findEffortItemInMenu(menu, targetEffort, targetSlug, catalogEffortEntries) {
  if (!menu) return null
  const items = [...menu.querySelectorAll('[role="menuitemradio"], [role="menuitem"]')].filter(
    (item) => !isDisabledMenuItem(item),
  )
  if (items.length === 0) return null

  for (const item of items) {
    const dataValue =
      item.getAttribute('data-value') ||
      item.getAttribute('value') ||
      item.dataset?.thinkingEffort ||
      ''
    if (dataValue && matchesEffort(dataValue.toLowerCase(), targetEffort, targetSlug)) {
      return item
    }
  }

  const parsedItems = items.map((item) => ({
    item,
    parsed: parseObservedEffort(item.textContent || '', catalogEffortEntries),
  }))

  const directMatch = parsedItems.find(
    ({ parsed }) => parsed.effort && !parsed.ambiguous && matchesEffort(parsed.effort, targetEffort, targetSlug),
  )
  if (directMatch) return directMatch.item

  const looseMatch = parsedItems.find(
    ({ parsed }) => parsed.effort && matchesEffort(parsed.effort, targetEffort, targetSlug),
  )
  if (looseMatch) return looseMatch.item

  // Ordered fallback only when the menu visibly looks like an effort radio group.
  const recognizedCount = parsedItems.filter(({ parsed }) => Boolean(parsed.effort)).length
  if (recognizedCount >= 2) {
    const order =
      items.length === EFFORT_ORDER_4.length
        ? EFFORT_ORDER_4
        : items.length === EFFORT_ORDER_5.length
        ? EFFORT_ORDER_5
        : null
    if (order) {
      const index = order.findIndex((code) => matchesEffort(code, targetEffort, targetSlug))
      if (index >= 0 && items[index]) return items[index]
    }
  }

  return null
}

export async function selectNativeThinkingEffort(
  doc,
  editor,
  targetEffort,
  targetSlug,
  catalogEffortEntries = null,
  { waitTriggerMs = 650, timeoutMs = 550 } = {},
) {
  const trigger = await waitForCondition(
    doc,
    () => findThinkingEffortTrigger(doc, editor),
    waitTriggerMs,
  )
  if (!trigger) return { ok: false, reason: 'effort_picker_not_found' }

  const win = doc.defaultView
  const previousFocus = doc.activeElement
  const menu = await openRadixMenu(trigger, doc, timeoutMs)
  if (!menu) {
    await closeRadixMenu(trigger, doc, previousFocus)
    return { ok: false, reason: 'effort_menu_did_not_open' }
  }

  const matched = findEffortItemInMenu(menu, targetEffort, targetSlug, catalogEffortEntries)
  if (!matched) {
    await closeRadixMenu(trigger, doc, previousFocus)
    return { ok: false, reason: 'effort_not_in_menu' }
  }

  if (matched.getAttribute('aria-checked') === 'true') {
    await closeRadixMenu(trigger, doc, previousFocus)
    return { ok: true, alreadySelected: true }
  }

  dispatchPointerActivate(matched, win)
  await waitForCondition(
    doc,
    () => {
      if (findOpenNativeMenus(doc).length === 0) return true
      const currentText = String(trigger.textContent || '')
      const parsed = parseObservedEffort(currentText, catalogEffortEntries)
      return !parsed.ambiguous && matchesEffort(parsed.effort, targetEffort, targetSlug)
    },
    timeoutMs,
  )
  await sleep(win, 40)
  await closeRadixMenu(trigger, doc, previousFocus)
  return { ok: true, changed: true }
}
