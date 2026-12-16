// Driver helpers for ChatGPT's 2026 unified composer model + Power slider picker
// (`button[aria-label="Select ChatGPT model"]` / `[data-composer-navigation-target="reasoning"]`).
// Drives only visible native controls via standard DOM events; never wraps window.fetch.
import {
  matchesEffort,
  matchesModelFamilyLabel,
  matchesModelLabel,
  parseModelIdentity,
  parseObservedEffort,
  parseReasoningEffortAttribute,
} from './model-lock-policy.mjs'

const VERSION_PREFIX_RE = /^(?:(?:chat)?gpt[\s-]*)?(\d+(?:\.\d+)?)(?:\s+|(?=[A-Za-z\u4e00-\u9fff]))(.*)$/i
const SUBMODEL_PREFIX_RE = /^(astra|sol|luna|terra)(?:\s+(work))?(?:(?:\s+|(?=[A-Z\u4e00-\u9fff]))(.*)|$)/i
const INSTANT_LABEL_RE = /\binstant\b|即时|即時/i
const PRO_LABEL_RE = /\bpro\b/i
const OPEN_PLACEHOLDER_RE =
  /^(?:thinking\s+effort|select\s+effort|思考强度|思考強度|推理强度|推理強度|选择强度|選擇強度)$/i
const OLDER_MODELS_RE = /\bolder\s+models?\b|旧模型|舊模型|legacy\s+models?/i

const STOP_RANK = {
  instant: 0,
  min: 1,
  standard: 2,
  extended: 3,
  xhigh: 4,
  max: 5,
  pro: 6,
}

function cleanText(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function formatSubmodelName(name) {
  const lower = String(name || '').toLowerCase()
  return lower ? lower.charAt(0).toUpperCase() + lower.slice(1) : ''
}

// Adjacent spans inside ChatGPT's unified trigger and header (e.g.
// `<span>6.3 Astra</span><span>Light</span>`) have no intervening whitespace in
// raw `textContent`; collect text segments cleanly so boundaries are preserved.
function readSegmentedText(element) {
  if (!element) return ''
  const parts = []
  const walk = (node) => {
    if (!node) return
    if (node.nodeType === 3) {
      const piece = cleanText(node.nodeValue)
      if (piece) parts.push(piece)
      return
    }
    if (node.nodeType !== 1) return
    if (node.getAttribute?.('aria-hidden') === 'true') return
    for (let child = node.firstChild; child; child = child.nextSibling) {
      walk(child)
    }
  }
  walk(element)
  if (parts.length === 0) return cleanText(element.textContent)
  let out = parts[0]
  for (let i = 1; i < parts.length; i += 1) {
    const next = parts[i]
    const joinTight = /[-.]$/.test(out) || /^[.,:]/.test(next)
    out = joinTight ? `${out}${next}` : `${out} ${next}`
  }
  return cleanText(out)
}

function primaryMenuItemLabel(item) {
  if (!item) return ''
  const firstLineSpan = item.querySelector(
    '[data-menu-row-content] span.truncate, [data-menu-row-content] .truncate, span',
  )
  const raw = firstLineSpan ? firstLineSpan.textContent : item.textContent
  return cleanText(raw)
}

export function isUnifiedModelPickerTrigger(element) {
  if (!element) return false
  if (element.getAttribute('data-composer-navigation-target') === 'reasoning') return true
  if (element.hasAttribute('data-selected-reasoning-effort')) return true
  const aria = element.getAttribute('aria-label') || ''
  return /select chatgpt model|选择\s*chatgpt\s*模型|選擇\s*chatgpt\s*模型/i.test(aria)
}

export function findUnifiedModelPickerTrigger(doc, editor, isInteractive) {
  const form =
    editor?.closest?.('form') || doc.querySelector('main form') || doc.querySelector('form')
  const scopes = form ? [form, doc] : [doc]
  const selectors = [
    'button[data-composer-navigation-target="reasoning"][aria-haspopup="menu"]',
    'button[data-selected-reasoning-effort][aria-haspopup="menu"]',
    'button[aria-label*="Select ChatGPT model" i]',
    'button[aria-label*="选择 ChatGPT 模型"]',
    'button[aria-label*="選擇 ChatGPT 模型"]',
  ]
  for (const scope of scopes) {
    for (const selector of selectors) {
      for (const candidate of scope.querySelectorAll(selector)) {
        if (isInteractive(candidate, doc)) return candidate
      }
    }
  }
  return null
}

export function isUnifiedModelPickerMenu(menu) {
  if (!menu) return false
  return Boolean(
    menu.querySelector(
      '[data-model-picker-view], [data-model-picker-list], [data-model-picker-power-slider], [data-reasoning-slider]',
    ),
  )
}

export function classifyUnifiedPickerLabel({
  displayText = '',
  statusText = '',
  attrEffort = '',
  checkedFamilyLabel = '',
  catalogEffortEntries = null,
  preferLiveText = false,
}) {
  const cleanDisplay = cleanText(displayText)
  const cleanStatus = cleanText(statusText)
  const attrParsed = parseReasoningEffortAttribute(attrEffort)

  // Extract optional version and named submodel prefix from button/header text
  // (e.g. "6 Extra High", "6.3 Astra Light", "6.2 Sol Instant", "6Pro").
  let version = ''
  let submodel = ''
  let isWorkVariant = false
  let suffix = cleanDisplay
  if (!OPEN_PLACEHOLDER_RE.test(cleanDisplay)) {
    const versionMatch = cleanDisplay.match(VERSION_PREFIX_RE)
    if (versionMatch) {
      version = versionMatch[1]
      suffix = cleanText(versionMatch[2])
      const subMatch = suffix.match(SUBMODEL_PREFIX_RE)
      if (subMatch) {
        submodel = formatSubmodelName(subMatch[1])
        isWorkVariant = Boolean(subMatch[2])
        suffix = cleanText(subMatch[3] || '')
      }
    }
  } else {
    suffix = ''
  }

  // Determine base model family if checked list item is available (e.g. when open).
  let familyPrefix = version
    ? submodel
      ? `GPT-${version} ${submodel}${isWorkVariant ? ' Work' : ''}`
      : `GPT-${version}`
    : ''
  if (!familyPrefix && checkedFamilyLabel) {
    const cleanChecked = cleanText(checkedFamilyLabel)
    if (/^(?:latest|default)$/i.test(cleanChecked)) {
      familyPrefix = 'Latest'
    } else if (cleanChecked) {
      familyPrefix = cleanChecked
      const checkedSub = cleanChecked.match(/\b(astra|sol|luna|terra)\b/i)?.[1]
      if (checkedSub) submodel = formatSubmodelName(checkedSub)
    }
  }
  if (!familyPrefix) familyPrefix = 'Latest'

  const statusHead = cleanStatus.split(',')[0]?.trim() || ''
  const effortLabel = suffix || statusHead
  const textParsed = parseObservedEffort(effortLabel || cleanStatus, catalogEffortEntries)

  const isPro = PRO_LABEL_RE.test(suffix) || PRO_LABEL_RE.test(cleanStatus)
  const hasInstantText = INSTANT_LABEL_RE.test(suffix) || INSTANT_LABEL_RE.test(cleanStatus)
  const isInstant =
    !isPro &&
    (hasInstantText ||
      (preferLiveText ? !textParsed.effort && attrParsed.isInstant : attrParsed.isInstant))

  if (isPro) {
    // On named merged models (e.g. "6.3 Astra Pro"), Pro is the top reasoning stop
    // rather than the separate legacy "GPT-6 Pro" model lane.
    if (submodel) {
      return {
        modelLabel: familyPrefix,
        effortLabel: 'Pro',
        observedEffort: 'pro',
        effortAmbiguous: false,
        lane: 'pro',
      }
    }
    return {
      modelLabel: familyPrefix === 'Latest' ? 'Latest Pro' : `${familyPrefix} Pro`,
      effortLabel: '',
      observedEffort: 'standard',
      effortAmbiguous: false,
      lane: 'pro',
    }
  }

  if (isInstant) {
    return {
      modelLabel: familyPrefix === 'Latest' ? 'Latest Instant' : `${familyPrefix} Instant`,
      effortLabel: '',
      observedEffort: null,
      effortAmbiguous: false,
      lane: 'instant',
    }
  }

  // Thinking lane (Light / Medium / High / Extra High / Max)
  // While the popover menu is open (`preferLiveText`), live header/status text reflects the
  // current slider stop even if the closed trigger's `data-selected-reasoning-effort` lags behind.
  const observedEffort = preferLiveText
    ? textParsed.effort || attrParsed.effort
    : attrParsed.effort || textParsed.effort
  const effortAmbiguous = preferLiveText
    ? textParsed.effort
      ? textParsed.ambiguous
      : false
    : !attrParsed.effort && textParsed.ambiguous

  const modelLabel =
    familyPrefix === 'Latest'
      ? 'Latest'
      : submodel
      ? familyPrefix
      : observedEffort
      ? `${familyPrefix} Thinking`
      : familyPrefix

  return {
    modelLabel,
    effortLabel,
    observedEffort,
    effortAmbiguous,
    lane: observedEffort ? 'thinking' : 'auto',
  }
}

export function observeUnifiedModelPickerState(trigger, openMenus, catalogEffortEntries = null) {
  const attrEffort = trigger.getAttribute('data-selected-reasoning-effort') || ''
  const isOpen = trigger.getAttribute('aria-expanded') === 'true'
  const rawTriggerText = readSegmentedText(trigger)
  const unifiedMenu = isOpen
    ? openMenus.find((menu) => isUnifiedModelPickerMenu(menu)) || null
    : null

  let displayText = rawTriggerText
  let statusText = ''
  let checkedFamilyLabel = ''
  if (unifiedMenu) {
    const toggleText = readSegmentedText(
      unifiedMenu.querySelector('[data-model-picker-view-toggle]'),
    )
    if (toggleText) displayText = toggleText
    statusText = cleanText(unifiedMenu.querySelector('[role="status"]')?.textContent || '')
    const checkedItem = unifiedMenu.querySelector(
      '[data-model-picker-list] [role="menuitemradio"][aria-checked="true"]',
    )
    if (checkedItem) checkedFamilyLabel = primaryMenuItemLabel(checkedItem)
  } else if (OPEN_PLACEHOLDER_RE.test(rawTriggerText)) {
    displayText = ''
  }

  return classifyUnifiedPickerLabel({
    displayText,
    statusText,
    attrEffort,
    checkedFamilyLabel,
    catalogEffortEntries,
    preferLiveText: Boolean(unifiedMenu),
  })
}

function resolveDesiredStopSpec(targetSlug, targetEffort) {
  const identity = parseModelIdentity(targetSlug)
  const lane = identity?.lane || 'auto'
  if (lane === 'instant') return { lane: 'instant', effort: null, rank: STOP_RANK.instant }
  if (lane === 'pro') return { lane: 'pro', effort: 'standard', rank: STOP_RANK.pro }
  if (targetEffort) {
    return {
      lane: 'thinking',
      effort: targetEffort,
      rank: STOP_RANK[targetEffort] ?? STOP_RANK.standard,
    }
  }
  if (lane === 'thinking' || lane === 'work') {
    // "Model default" on a thinking/Work model requires a thinking stop without forcing a
    // specific effort change if the page is already on another thinking stop.
    return { lane: 'thinking', effort: null, rank: STOP_RANK.standard }
  }
  return null
}

function readCurrentSliderStop(menu, trigger, catalogEffortEntries = null) {
  const slider = menu.querySelector('[role="slider"]')
  const now = Number(slider?.getAttribute('aria-valuenow'))
  const min = Number(slider?.getAttribute('aria-valuemin'))
  const max = Number(slider?.getAttribute('aria-valuemax'))
  const statusText = cleanText(menu.querySelector('[role="status"]')?.textContent || '')
  const headerText = readSegmentedText(menu.querySelector('[data-model-picker-view-toggle]'))
  const attrEffort = trigger.getAttribute('data-selected-reasoning-effort') || ''
  const classified = classifyUnifiedPickerLabel({
    displayText: headerText,
    statusText,
    attrEffort,
    catalogEffortEntries,
    preferLiveText: true,
  })
  const rank =
    classified.lane === 'pro'
      ? STOP_RANK.pro
      : classified.lane === 'instant'
      ? STOP_RANK.instant
      : STOP_RANK[classified.observedEffort] ?? STOP_RANK.standard
  return {
    now: Number.isFinite(now) ? now : null,
    min: Number.isFinite(min) ? min : 0,
    max: Number.isFinite(max) ? max : 0,
    classified,
    rank,
  }
}

function stopMatchesDesired(stop, desired, targetSlug) {
  if (!desired) return true
  if (desired.lane === 'instant') return stop.classified.lane === 'instant'
  if (desired.lane === 'pro') return stop.classified.lane === 'pro'
  if (stop.classified.lane !== 'thinking') return false
  return desired.effort
    ? matchesEffort(stop.classified.observedEffort, desired.effort, targetSlug)
    : true
}

async function waitForUnifiedMenuReady(menu, { doc, sleep, waitForCondition }) {
  const win = doc.defaultView
  const readyHost = menu.querySelector('[data-transitions-ready]')
  if (readyHost) {
    await waitForCondition(
      doc,
      () =>
        menu.querySelector('[data-transitions-ready]')?.getAttribute('data-transitions-ready') ===
        'true',
      320,
    )
    await sleep(win, 80)
  }
}

async function stepPowerSlider(menu, direction, targetDotIndex, { doc, sleep, waitForCondition }) {
  const win = doc.defaultView
  const currentValueNow = () => menu.querySelector('[role="slider"]')?.getAttribute('aria-valuenow')
  const before = currentValueNow()
  const key = direction > 0 ? 'ArrowRight' : 'ArrowLeft'

  // Primary path: focus `[data-reasoning-slider="true"]` (the Power menuitem row) and dispatch
  // ArrowLeft/ArrowRight directly on it (`event.target === event.currentTarget`).
  // ChatGPT's 2026 Power slider row calls BOTH `onSelectPower(next)` and `onCommitPower(next, prev)`
  // when keydown originates on the row itself, whereas dispatching on inner `[role="slider"]` hits
  // the deferred-preview short-circuit for same-model effort steps and synthetic PointerEvents on
  // the track fail Chromium's `hasPointerCapture` check on `pointerup`.
  const sliderRow = menu.querySelector('[data-reasoning-slider="true"]')
  if (sliderRow) {
    try {
      sliderRow.focus({ preventScroll: true })
    } catch {
      /* ignore focus errors */
    }
    if (menu.querySelector('[data-transitions-ready]')) {
      await sleep(win, 50)
    }
    sliderRow.dispatchEvent(
      new win.KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }),
    )
    const movedByRowKey = await waitForCondition(doc, () => currentValueNow() !== before, 180)
    if (movedByRowKey) {
      await sleep(win, 70)
      return true
    }
  }

  // Fallback 1: inner `[role="slider"]` element if a future markup listens only on the thumb.
  const slider = menu.querySelector('[role="slider"]')
  if (slider) {
    try {
      slider.focus({ preventScroll: true })
    } catch {
      /* ignore focus errors */
    }
    slider.dispatchEvent(
      new win.KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }),
    )
    const movedBySliderKey = await waitForCondition(doc, () => currentValueNow() !== before, 180)
    if (movedBySliderKey) {
      await sleep(win, 60)
      return true
    }
  }

  // Fallback 2: click the target stop dot on the slider track if keyboard stepping is unavailable.
  const dots = [...menu.querySelectorAll('[data-model-picker-power-slider] [data-selected]')]
  const track = menu.querySelector('[data-model-picker-power-slider] > span')
  const dot = Number.isInteger(targetDotIndex) ? dots[targetDotIndex] : null
  if (track && dot && typeof win.PointerEvent === 'function') {
    const rect = dot.getBoundingClientRect()
    if (rect.width > 0 || rect.height > 0) {
      const init = {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons: 1,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
        pointerType: 'mouse',
        isPrimary: true,
      }
      track.dispatchEvent(new win.PointerEvent('pointerdown', init))
      track.dispatchEvent(new win.PointerEvent('pointerup', { ...init, buttons: 0 }))
      const movedByPointer = await waitForCondition(doc, () => currentValueNow() !== before, 220)
      if (movedByPointer) {
        await sleep(win, 60)
        return true
      }
    }
  }

  return false
}

export async function driveUnifiedPowerSlider(
  menu,
  trigger,
  targetSlug,
  targetEffort,
  catalogEffortEntries,
  helpers,
) {
  const desired = resolveDesiredStopSpec(targetSlug, targetEffort)
  if (!desired) return { ok: true, alreadySelected: true }

  await waitForUnifiedMenuReady(menu, helpers)

  const slider = menu.querySelector('[role="slider"]')
  if (!slider) return { ok: false, reason: 'effort_picker_not_found' }

  const confirmMenuWithEnter = async (targetMenu) => {
    if (!targetMenu?.isConnected) return
    const win = helpers.doc.defaultView
    const sliderRow = targetMenu.querySelector('[data-reasoning-slider="true"]')
    if (sliderRow) {
      try {
        sliderRow.focus({ preventScroll: true })
      } catch {
        /* ignore focus errors */
      }
      sliderRow.dispatchEvent(
        new win.KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      )
      await helpers.waitForCondition(helpers.doc, () => !targetMenu.isConnected, 240)
    }
    if (targetMenu.isConnected && typeof helpers.dispatchPointerActivate === 'function') {
      helpers.dispatchPointerActivate(trigger, win)
      await helpers.waitForCondition(helpers.doc, () => !targetMenu.isConnected, 200)
    }
    await helpers.sleep(win, 80)
  }

  const closedMatchesDesired = () => {
    const afterClosed = observeUnifiedModelPickerState(trigger, [], catalogEffortEntries)
    if (desired.lane === 'instant') return afterClosed.lane === 'instant'
    if (desired.lane === 'pro') return afterClosed.lane === 'pro'
    return (
      afterClosed.lane === 'thinking' &&
      (!desired.effort || matchesEffort(afterClosed.observedEffort, desired.effort, targetSlug))
    )
  }

  let current = readCurrentSliderStop(menu, trigger, catalogEffortEntries)
  if (stopMatchesDesired(current, desired, targetSlug)) {
    await confirmMenuWithEnter(menu)
    if (!menu.isConnected && !closedMatchesDesired()) {
      return { ok: false, reason: 'effort_not_confirmed' }
    }
    return { ok: true, alreadySelected: true }
  }

  const initialIndex = current.now
  const maxSteps = Math.max(2, current.max - current.min + 2)
  const primaryDir = desired.rank >= current.rank ? 1 : -1

  const scanOnMenu = async (targetMenu, dir, goalSpec) => {
    const limit = Math.max(
      2,
      readCurrentSliderStop(targetMenu, trigger, catalogEffortEntries).max + 2,
    )
    for (let step = 0; step < limit; step += 1) {
      const cur = readCurrentSliderStop(targetMenu, trigger, catalogEffortEntries)
      if (stopMatchesDesired(cur, goalSpec, targetSlug)) return true
      const nextIndex = cur.now === null ? null : cur.now + dir
      if (nextIndex !== null && (nextIndex < cur.min || nextIndex > cur.max)) break
      const moved = await stepPowerSlider(targetMenu, dir, nextIndex, helpers)
      if (!moved) break
      const after = readCurrentSliderStop(targetMenu, trigger, catalogEffortEntries)
      if (stopMatchesDesired(after, goalSpec, targetSlug)) return true
      if (after.now === cur.now) break
      if (dir > 0 && after.rank > goalSpec.rank) break
      if (dir < 0 && after.rank < goalSpec.rank) break
    }
    return false
  }

  if (await scanOnMenu(menu, primaryDir, desired)) {
    // Confirm and close via Enter on the slider menuitem row so ChatGPT closes cleanly
    // through its native confirmation path instead of Escape/blur preview cancellation.
    await confirmMenuWithEnter(menu)

    // ChatGPT's 2026 Power slider can defer same-model thinking-effort changes on keyboard commit
    // and snap back to the prior stop on close, whereas crossing the Instant lane boundary commits
    // immediately. If the closed trigger snapped back within the same thinking lane, detour via Instant.
    if (
      !closedMatchesDesired() &&
      desired.lane === 'thinking' &&
      observeUnifiedModelPickerState(trigger, [], catalogEffortEntries).lane === 'thinking' &&
      typeof helpers.openRadixMenu === 'function'
    ) {
      const instantGoal = { lane: 'instant', effort: null, rank: STOP_RANK.instant }
      const detourMenu1 = await helpers.openRadixMenu(trigger, helpers.doc, 550)
      if (detourMenu1 && isUnifiedModelPickerMenu(detourMenu1)) {
        await waitForUnifiedMenuReady(detourMenu1, helpers)
        const reachedInstant = await scanOnMenu(detourMenu1, -1, instantGoal)
        if (reachedInstant) {
          await confirmMenuWithEnter(detourMenu1)
          const detourMenu2 = await helpers.openRadixMenu(trigger, helpers.doc, 550)
          if (detourMenu2 && isUnifiedModelPickerMenu(detourMenu2)) {
            await waitForUnifiedMenuReady(detourMenu2, helpers)
            const reachedDesired = await scanOnMenu(detourMenu2, 1, desired)
            if (reachedDesired) {
              await confirmMenuWithEnter(detourMenu2)
            }
          }
        }
      }
    }

    if (!closedMatchesDesired()) {
      return { ok: false, reason: 'effort_not_confirmed' }
    }

    return { ok: true, changed: true }
  }

  // Restore original stop if requested lane/effort does not exist on this model's slider.
  if (initialIndex !== null) {
    for (let step = 0; step < maxSteps; step += 1) {
      const cur = readCurrentSliderStop(menu, trigger, catalogEffortEntries)
      if (cur.now === null || cur.now === initialIndex) break
      const dir = initialIndex > cur.now ? 1 : -1
      const moved = await stepPowerSlider(menu, dir, cur.now + dir, helpers)
      if (!moved) break
    }
  }
  return { ok: false, reason: 'effort_not_in_menu' }
}

export async function selectUnifiedModelAndEffort(
  doc,
  trigger,
  rootMenu,
  targetSlug,
  { targetEffort = null, catalogMeta = null, catalogEffortEntries = null, timeoutMs = 550 } = {},
  helpers,
) {
  const { dispatchPointerActivate, isDisabledMenuItem, sleep, waitForCondition } = helpers
  const win = doc.defaultView

  await waitForUnifiedMenuReady(rootMenu, helpers)

  // 1. Switch from "simple" view to "advanced" model list if needed.
  const viewContainer = () => rootMenu.querySelector('[data-model-picker-view]')
  if (viewContainer()?.getAttribute('data-model-picker-view') !== 'advanced') {
    const viewToggle = rootMenu.querySelector(
      '[data-model-picker-view-toggle="true"], [role="menuitem"][aria-label*="Select model" i]',
    )
    if (!viewToggle || isDisabledMenuItem(viewToggle)) {
      return { ok: false, reason: 'model_not_in_menu' }
    }
    dispatchPointerActivate(viewToggle, win)
    await waitForCondition(
      doc,
      () => viewContainer()?.getAttribute('data-model-picker-view') === 'advanced',
      Math.min(400, timeoutMs),
    )
  }

  const findMatchingItemIn = (container) => {
    const candidates = [
      ...container.querySelectorAll('[role="menuitemradio"], [role="menuitem"]'),
    ].filter(
      (item) => !isDisabledMenuItem(item) && !item.hasAttribute('data-model-picker-view-toggle'),
    )
    return (
      candidates.find(
        (item) => matchesModelLabel(primaryMenuItemLabel(item), targetSlug, catalogMeta) === 'exact',
      ) || candidates.find((item) => matchesModelFamilyLabel(primaryMenuItemLabel(item), targetSlug))
    )
  }

  const list = rootMenu.querySelector('[data-model-picker-list="true"]') || rootMenu
  let matched = findMatchingItemIn(list)

  // ChatGPT's merged 2026 picker moves older models (e.g. GPT-6, GPT-6.2 Sol Work)
  // into a nested "Older models" group inside the advanced model list.
  if (!matched) {
    const nestedTriggers = [
      ...list.querySelectorAll('[role="menuitem"], [role="menuitemradio"]'),
    ].filter(
      (item) =>
        !isDisabledMenuItem(item) &&
        !item.hasAttribute('data-model-picker-view-toggle') &&
        (item.getAttribute('aria-haspopup') === 'menu' ||
          OLDER_MODELS_RE.test(primaryMenuItemLabel(item))),
    )
    for (const nestedTrigger of nestedTriggers.slice(0, 2)) {
      const beforeMenus = new Set(doc.querySelectorAll('[role="menu"]'))
      const beforeText = cleanText(list.textContent)
      if (typeof win.PointerEvent === 'function') {
        nestedTrigger.dispatchEvent(new win.PointerEvent('pointermove', { bubbles: true }))
        nestedTrigger.dispatchEvent(new win.PointerEvent('pointerenter', { bubbles: true }))
      }
      dispatchPointerActivate(nestedTrigger, win)
      const nestedContainer = await waitForCondition(
        doc,
        () => {
          const newMenu = [...doc.querySelectorAll('[role="menu"]')].find(
            (m) => !beforeMenus.has(m) && m.getAttribute('data-state') !== 'closed',
          )
          if (newMenu) return newMenu
          const currentList = rootMenu.querySelector('[data-model-picker-list="true"]') || rootMenu
          if (cleanText(currentList.textContent) !== beforeText) return currentList
          return null
        },
        Math.min(400, timeoutMs),
      )
      if (!nestedContainer) continue
      matched = findMatchingItemIn(nestedContainer)
      if (matched) break
    }
  }

  if (!matched) {
    return { ok: false, reason: 'model_not_in_menu' }
  }

  let changed = false
  const settleViewMs = () => (rootMenu.querySelector('[data-transitions-ready]') ? 180 : 40)
  if (matched.getAttribute('aria-checked') !== 'true') {
    dispatchPointerActivate(matched, win)
    changed = true
    await waitForCondition(
      doc,
      () =>
        !rootMenu.isConnected ||
        viewContainer()?.getAttribute('data-model-picker-view') === 'simple',
      timeoutMs,
    )
    await sleep(win, settleViewMs())
  } else if (viewContainer()?.getAttribute('data-model-picker-view') === 'advanced') {
    // Re-click the already-checked item to return cleanly to the "simple" slider view.
    dispatchPointerActivate(matched, win)
    await waitForCondition(
      doc,
      () =>
        !rootMenu.isConnected ||
        viewContainer()?.getAttribute('data-model-picker-view') === 'simple',
      Math.min(400, timeoutMs),
    )
    await sleep(win, settleViewMs())
  }

  // 2. Drive the Power slider inside the same popover to apply lane (Instant/Thinking/Pro) & effort.
  const desired = resolveDesiredStopSpec(targetSlug, targetEffort)
  if (!desired) {
    if (rootMenu.isConnected) {
      const sliderRow = rootMenu.querySelector('[data-reasoning-slider="true"]')
      if (sliderRow) {
        try {
          sliderRow.focus({ preventScroll: true })
        } catch {
          /* ignore focus errors */
        }
        sliderRow.dispatchEvent(
          new win.KeyboardEvent('keydown', {
            key: 'Enter',
            code: 'Enter',
            bubbles: true,
            cancelable: true,
          }),
        )
        await waitForCondition(doc, () => !rootMenu.isConnected, 240)
      }
    }
    return { ok: true, changed, effortApplied: true }
  }

  let activeMenu = rootMenu.isConnected ? rootMenu : null
  if (!activeMenu) {
    activeMenu = await helpers.openRadixMenu(trigger, doc, timeoutMs)
  }
  if (!activeMenu) {
    return {
      ok: false,
      modelSelected: true,
      effortAttempted: true,
      reason: 'effort_menu_did_not_open',
    }
  }

  const sliderResult = await driveUnifiedPowerSlider(
    activeMenu,
    trigger,
    targetSlug,
    targetEffort,
    catalogEffortEntries,
    helpers,
  )
  if (!sliderResult.ok) {
    return { ok: false, modelSelected: true, effortAttempted: true, reason: sliderResult.reason }
  }
  return {
    ok: true,
    changed: changed || Boolean(sliderResult.changed),
    alreadySelected: !changed && Boolean(sliderResult.alreadySelected),
    effortApplied: true,
  }
}
