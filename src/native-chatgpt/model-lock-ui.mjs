// Complexity-style inline Model Lock pill and floating popover for chatgpt.com.
// Pure DOM construction (no innerHTML with dynamic text) with full keyboard & WCAG 2.2 AA support.
import { normalizeNativeModelLockSlug } from '../config/native-chatgpt.mjs'
import {
  formatThinkingEffortLabel,
  formatThinkingEffortShortLabel,
  listSelectableChatgptModels,
  resolveEffectiveModelLock,
} from './model-lock-policy.mjs'

const SVG_NS = 'http://www.w3.org/2000/svg'
const CUSTOM_OPTION_VALUE = '__custom__'

function createLockSvg(doc, locked) {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.6')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'cgptbox-nd-icon')

  const body = doc.createElementNS(SVG_NS, 'rect')
  body.setAttribute('x', '3')
  body.setAttribute('y', '7')
  body.setAttribute('width', '10')
  body.setAttribute('height', '7')
  body.setAttribute('rx', '2')
  svg.append(body)

  const shackle = doc.createElementNS(SVG_NS, 'path')
  shackle.setAttribute('d', locked ? 'M5.5 7V5a2.5 2.5 0 0 1 5 0v2' : 'M5.5 7V5a2.5 2.5 0 0 1 4.6-1.35')
  svg.append(shackle)
  return svg
}

function statusTone(state) {
  if (!state.enabled) return 'off'
  if (state.status === 'unavailable' || state.status === 'mismatch') return 'warning'
  if (state.status === 'manual-override') return 'manual-override'
  if (state.status === 'applying' || state.status === 'checking') return state.status
  if (state.status === 'idle-existing') return 'idle-existing'
  return 'locked'
}

export function createNativeModelLockUi({
  doc = document,
  dock,
  t = (s) => s,
  onUpdateConfig,
  onApplyNow,
  onOpenSettings,
}) {
  const win = doc.defaultView
  const slot = doc.createElement('div')
  slot.className = 'cgptbox-nd-slot'
  slot.setAttribute('data-chatgptbox-model-lock', '')

  const trigger = doc.createElement('button')
  trigger.type = 'button'
  trigger.className = 'cgptbox-nd-pill'
  trigger.setAttribute('data-chatgptbox-model-lock-trigger', '')
  trigger.setAttribute('aria-haspopup', 'dialog')
  trigger.setAttribute('aria-expanded', 'false')

  let iconEl = createLockSvg(doc, true)
  const dotEl = doc.createElement('span')
  dotEl.className = 'cgptbox-nd-dot'
  dotEl.setAttribute('aria-hidden', 'true')
  const pillLabel = doc.createElement('span')
  pillLabel.className = 'cgptbox-nd-pill-label'
  trigger.append(iconEl, dotEl, pillLabel)

  const quickRelock = doc.createElement('button')
  quickRelock.type = 'button'
  quickRelock.className = 'cgptbox-nd-chip'
  quickRelock.setAttribute('data-chatgptbox-model-lock-relock', '')
  quickRelock.hidden = true

  slot.append(trigger, quickRelock)

  const popover = doc.createElement('div')
  popover.className = 'cgptbox-nd-popover'
  popover.setAttribute('data-chatgptbox-model-lock-popover', '')
  popover.setAttribute('role', 'dialog')
  popover.setAttribute('aria-modal', 'false')
  popover.hidden = true

  // Header
  const head = doc.createElement('div')
  head.className = 'cgptbox-nd-popover-head'
  const titleEl = doc.createElement('h3')
  titleEl.className = 'cgptbox-nd-popover-title'
  const titleId = `cgptbox-ml-title-${Math.random().toString(36).slice(2, 8)}`
  titleEl.id = titleId
  popover.setAttribute('aria-labelledby', titleId)

  const switchBtn = doc.createElement('button')
  switchBtn.type = 'button'
  switchBtn.className = 'cgptbox-nd-switch'
  switchBtn.setAttribute('role', 'switch')
  switchBtn.setAttribute('aria-checked', 'false')
  const switchThumb = doc.createElement('span')
  switchThumb.className = 'cgptbox-nd-switch-thumb'
  switchBtn.append(switchThumb)
  head.append(titleEl, switchBtn)

  // Live status box
  const statusBox = doc.createElement('div')
  statusBox.className = 'cgptbox-nd-status-box'
  const targetRow = doc.createElement('div')
  targetRow.className = 'cgptbox-nd-kv'
  const targetKey = doc.createElement('span')
  targetKey.className = 'cgptbox-nd-kv-label'
  const targetVal = doc.createElement('span')
  targetVal.className = 'cgptbox-nd-kv-value'
  targetRow.append(targetKey, targetVal)

  const pageRow = doc.createElement('div')
  pageRow.className = 'cgptbox-nd-kv'
  const pageKey = doc.createElement('span')
  pageKey.className = 'cgptbox-nd-kv-label'
  const pageVal = doc.createElement('span')
  pageVal.className = 'cgptbox-nd-kv-value'
  pageRow.append(pageKey, pageVal)

  const statusNote = doc.createElement('p')
  statusNote.className = 'cgptbox-nd-status-note'
  statusNote.setAttribute('role', 'status')
  statusBox.append(targetRow, pageRow, statusNote)

  // Source section
  const section = doc.createElement('div')
  section.className = 'cgptbox-nd-section'

  const segmented = doc.createElement('div')
  segmented.className = 'cgptbox-nd-segmented'
  segmented.setAttribute('role', 'group')

  const followBtn = doc.createElement('button')
  followBtn.type = 'button'
  followBtn.className = 'cgptbox-nd-seg-btn'
  followBtn.setAttribute('data-source', 'follow')

  const customBtn = doc.createElement('button')
  customBtn.type = 'button'
  customBtn.className = 'cgptbox-nd-seg-btn'
  customBtn.setAttribute('data-source', 'custom')
  segmented.append(followBtn, customBtn)

  const followHint = doc.createElement('p')
  followHint.className = 'cgptbox-nd-hint'

  const customFields = doc.createElement('div')
  customFields.className = 'cgptbox-nd-section'

  const modelField = doc.createElement('div')
  modelField.className = 'cgptbox-nd-field'
  const modelLabel = doc.createElement('label')
  const modelSelectId = `cgptbox-ml-model-${Math.random().toString(36).slice(2, 8)}`
  modelLabel.htmlFor = modelSelectId
  const modelSelect = doc.createElement('select')
  modelSelect.id = modelSelectId
  modelField.append(modelLabel, modelSelect)

  const customSlugWrap = doc.createElement('div')
  customSlugWrap.className = 'cgptbox-nd-field'
  customSlugWrap.hidden = true
  const customSlugLabel = doc.createElement('label')
  const customSlugInputId = `cgptbox-ml-slug-${Math.random().toString(36).slice(2, 8)}`
  customSlugLabel.htmlFor = customSlugInputId
  const customSlugRow = doc.createElement('div')
  customSlugRow.style.display = 'flex'
  customSlugRow.style.gap = '6px'
  const customSlugInput = doc.createElement('input')
  customSlugInput.id = customSlugInputId
  customSlugInput.type = 'text'
  customSlugInput.placeholder = 'gpt-6-thinking'
  const customSlugSave = doc.createElement('button')
  customSlugSave.type = 'button'
  customSlugSave.className = 'cgptbox-nd-btn cgptbox-nd-btn--primary'
  customSlugRow.append(customSlugInput, customSlugSave)
  customSlugWrap.append(customSlugLabel, customSlugRow)

  const effortField = doc.createElement('div')
  effortField.className = 'cgptbox-nd-field'
  const effortLabel = doc.createElement('label')
  const effortSelectId = `cgptbox-ml-effort-${Math.random().toString(36).slice(2, 8)}`
  effortLabel.htmlFor = effortSelectId
  const effortSelect = doc.createElement('select')
  effortSelect.id = effortSelectId
  const effortHint = doc.createElement('p')
  effortHint.className = 'cgptbox-nd-hint'
  effortField.append(effortLabel, effortSelect, effortHint)

  customFields.append(modelField, customSlugWrap, effortField)
  section.append(segmented, followHint, customFields)

  // Footer
  const footer = doc.createElement('div')
  footer.className = 'cgptbox-nd-actions'
  const settingsBtn = doc.createElement('button')
  settingsBtn.type = 'button'
  settingsBtn.className = 'cgptbox-nd-btn'
  const applyBtn = doc.createElement('button')
  applyBtn.type = 'button'
  applyBtn.className = 'cgptbox-nd-btn cgptbox-nd-btn--primary'
  footer.append(settingsBtn, applyBtn)

  popover.append(head, statusBox, section, footer)

  let latestConfig = {}
  let latestState = { enabled: false, status: 'disabled' }
  let open = false
  let customSlugMode = false
  let composing = false
  let disposed = false
  let lastIconLocked = true

  const unregisterSlot = dock.registerSlot({ id: 'model-lock', order: 10, element: slot })

  const positionPopover = () => {
    if (!open || popover.hidden || !trigger.isConnected) return
    popover.dataset.theme = dock.getTheme()
    const rect = trigger.getBoundingClientRect()
    const vw = win.innerWidth || 1024
    const vh = win.innerHeight || 768
    const margin = 12
    const popWidth = Math.min(312, vw - margin * 2)
    const popHeight = popover.offsetHeight || 280
    let left = rect.left
    if (left + popWidth > vw - margin) left = vw - popWidth - margin
    if (left < margin) left = margin
    let top = rect.top - popHeight - 8
    if (top < margin) {
      top = Math.min(vh - popHeight - margin, rect.bottom + 8)
    }
    if (top < margin) top = margin
    popover.style.left = `${Math.round(left)}px`
    popover.style.top = `${Math.round(top)}px`
  }

  const closePopover = (restoreFocus = false) => {
    if (!open) return
    open = false
    popover.hidden = true
    popover.remove()
    trigger.setAttribute('aria-expanded', 'false')
    if (restoreFocus && trigger.isConnected) {
      try {
        trigger.focus({ preventScroll: true })
      } catch {
        /* ignore focus errors */
      }
    }
  }

  const openPopover = () => {
    if (disposed || open) return
    open = true
    popover.dataset.theme = dock.getTheme()
    renderPopover()
    popover.hidden = false
    if (!popover.isConnected && doc.body) doc.body.append(popover)
    trigger.setAttribute('aria-expanded', 'true')
    positionPopover()
    try {
      switchBtn.focus({ preventScroll: true })
    } catch {
      /* ignore focus errors */
    }
  }

  const computeRenderModel = () => {
    const resolved = resolveEffectiveModelLock(latestConfig)
    const tone = statusTone({ enabled: resolved.enabled, status: latestState.status })
    const effortShort = resolved.effectiveEffort
      ? formatThinkingEffortShortLabel(
          resolved.configuredEffort === 'xhigh' ? 'xhigh' : resolved.effectiveEffort,
          t,
        )
      : ''
    const targetSummary = effortShort
      ? `${resolved.modelLabel} · ${effortShort}`
      : resolved.modelLabel
    return { resolved, tone, targetSummary }
  }

  const renderTrigger = ({ resolved, tone, targetSummary }) => {
    const nextIconLocked = resolved.enabled && latestState.status !== 'manual-override'
    if (nextIconLocked !== lastIconLocked) {
      const nextIcon = createLockSvg(doc, nextIconLocked)
      iconEl.replaceWith(nextIcon)
      iconEl = nextIcon
      lastIconLocked = nextIconLocked
    }

    if (trigger.dataset.status !== tone) trigger.dataset.status = tone
    if (dotEl.dataset.status !== tone) dotEl.dataset.status = tone

    let nextPillText
    if (!resolved.enabled) {
      nextPillText = t('Model lock off')
    } else if (latestState.status === 'applying' || latestState.status === 'checking') {
      nextPillText = `${t('Locking')}: ${targetSummary}`
    } else if (latestState.status === 'manual-override') {
      nextPillText = `${t('Manual')}: ${latestState.observedModel || t('Other')}`
    } else if (latestState.status === 'idle-existing') {
      nextPillText = `${t('New chat')}: ${targetSummary}`
    } else if (latestState.status === 'unavailable' || latestState.status === 'mismatch') {
      nextPillText = `${t('Lock check failed')}: ${targetSummary}`
    } else {
      nextPillText = targetSummary
    }
    if (pillLabel.textContent !== nextPillText) pillLabel.textContent = nextPillText

    const nextAriaLabel = `${t('Default model lock')}: ${nextPillText}`
    if (trigger.getAttribute('aria-label') !== nextAriaLabel) {
      trigger.setAttribute('aria-label', nextAriaLabel)
    }

    const showQuickRelock =
      resolved.enabled &&
      latestState.isNewChat &&
      (latestState.status === 'manual-override' ||
        latestState.status === 'unavailable' ||
        latestState.status === 'mismatch')
    if (quickRelock.hidden !== !showQuickRelock) quickRelock.hidden = !showQuickRelock
    const nextRelockText = latestState.status === 'manual-override' ? t('Re-lock') : t('Retry')
    if (quickRelock.textContent !== nextRelockText) quickRelock.textContent = nextRelockText
  }

  const renderPopover = (model = computeRenderModel()) => {
    const { resolved, tone, targetSummary } = model

    // Popover copy & controls
    const setText = (el, next) => {
      if (el.textContent !== next) el.textContent = next
    }
    setText(titleEl, t('Default model lock'))
    switchBtn.setAttribute('aria-checked', String(resolved.enabled))
    switchBtn.setAttribute('aria-label', t('Lock default model on chatgpt.com'))

    if (statusBox.dataset.status !== tone) statusBox.dataset.status = tone
    setText(targetKey, t('Locked target'))
    setText(targetVal, targetSummary)
    setText(pageKey, t('Current page'))
    const pageModel = latestState.observedModel || t('Not detected yet')
    const pageEffort = latestState.observedEffortLabel || ''
    setText(pageVal, pageEffort ? `${pageModel} · ${pageEffort}` : pageModel)

    let nextStatusNote
    if (!resolved.enabled) {
      nextStatusNote = t('Turn on to keep new chats on your chosen model and effort.')
    } else if (latestState.status === 'locked') {
      nextStatusNote = t('Active on new chats. Current page matches your locked model.')
    } else if (latestState.message) {
      nextStatusNote = t(latestState.message)
    } else if (latestState.status === 'idle-existing') {
      nextStatusNote = t(
        'Existing conversation stays untouched. Lock applies automatically on your next new chat.',
      )
    } else if (latestState.status === 'manual-override') {
      nextStatusNote = t(
        'Paused for this draft after your manual switch. Next new chat will lock again.',
      )
    } else if (latestState.status === 'applying' || latestState.status === 'checking') {
      nextStatusNote = t('Syncing ChatGPT model and thinking effort…')
    } else {
      nextStatusNote = t(
        'Could not confirm the locked model on this page. Try Retry or update the target.',
      )
    }
    setText(statusNote, nextStatusNote)

    followBtn.textContent = t('Follow ChatGPTBox')
    customBtn.textContent = t('Custom for site')
    followBtn.setAttribute('aria-pressed', String(resolved.source === 'follow'))
    customBtn.setAttribute('aria-pressed', String(resolved.source === 'custom'))

    followHint.hidden = resolved.source !== 'follow'
    followHint.textContent = resolved.effortClamped
      ? t('Uses your ChatGPTBox default ({{model}} · {{effort}}, applied as {{wire}} on Chat).', {
          model: resolved.modelSlug,
          effort: resolved.configuredEffort,
          wire: resolved.effectiveEffort,
        })
      : t('Uses your ChatGPTBox default ({{model}}).', {
          model: resolved.effectiveEffort
            ? `${resolved.modelSlug} · ${resolved.effectiveEffort}`
            : resolved.modelSlug,
        })

    customFields.hidden = resolved.source !== 'custom'

    // Populate model options without losing current focus/edit if unchanged
    modelLabel.textContent = t('Locked model')
    const selectable = listSelectableChatgptModels(latestConfig)
    const optionValues = [...selectable.map((m) => m.slug), CUSTOM_OPTION_VALUE]
    const existingValues = [...modelSelect.options].map((opt) => opt.value)
    if (
      optionValues.length !== existingValues.length ||
      optionValues.some((val, idx) => val !== existingValues[idx])
    ) {
      modelSelect.replaceChildren()
      for (const item of selectable) {
        const opt = doc.createElement('option')
        opt.value = item.slug
        opt.textContent = `${item.label} (${item.slug})`
        modelSelect.append(opt)
      }
      const otherOpt = doc.createElement('option')
      otherOpt.value = CUSTOM_OPTION_VALUE
      otherOpt.textContent = t('Other model slug…')
      modelSelect.append(otherOpt)
    }
    modelSelect.value = customSlugMode ? CUSTOM_OPTION_VALUE : resolved.modelSlug
    customSlugWrap.hidden = !customSlugMode
    customSlugLabel.textContent = t('Model slug')
    customSlugSave.textContent = t('Save')

    effortLabel.textContent = t('Thinking effort')
    const effortValues = ['', ...(resolved.supportsThinkingEffort ? ['min', 'standard', 'extended', 'xhigh', 'max'] : [])]
    const existingEfforts = [...effortSelect.options].map((opt) => opt.value)
    if (
      effortValues.length !== existingEfforts.length ||
      effortValues.some((val, idx) => val !== existingEfforts[idx])
    ) {
      effortSelect.replaceChildren()
      for (const code of effortValues) {
        const opt = doc.createElement('option')
        opt.value = code
        opt.textContent = formatThinkingEffortLabel(code, t)
        effortSelect.append(opt)
      }
    }
    effortSelect.disabled = !resolved.supportsThinkingEffort
    effortSelect.value = resolved.supportsThinkingEffort ? resolved.configuredEffort || '' : ''
    if (!resolved.supportsThinkingEffort) {
      effortHint.textContent = t('This model does not use a thinking effort selector.')
    } else if (resolved.effortClamped) {
      effortHint.textContent = t('Chat thinking models apply xhigh as max (Extra High).')
    } else {
      effortHint.textContent = ''
    }
    effortHint.hidden = !effortHint.textContent

    settingsBtn.textContent = t('Site settings')
    applyBtn.textContent = t('Apply now')
    applyBtn.hidden = !resolved.enabled || !latestState.isNewChat

    if (open) positionPopover()
  }

  const renderState = () => {
    const model = computeRenderModel()
    renderTrigger(model)
    if (open) renderPopover(model)
  }

  // Event listeners
  trigger.addEventListener('click', (event) => {
    event.stopPropagation()
    if (open) closePopover(false)
    else openPopover()
  })

  quickRelock.addEventListener('click', (event) => {
    event.stopPropagation()
    void onApplyNow?.({ force: true })
  })

  switchBtn.addEventListener('click', () => {
    const resolved = resolveEffectiveModelLock(latestConfig)
    void onUpdateConfig?.({ chatgptNativeModelLockEnabled: !resolved.enabled }, { fromPopover: true })
  })

  followBtn.addEventListener('click', () => {
    customSlugMode = false
    void onUpdateConfig?.({ chatgptNativeModelLockSource: 'follow' }, { fromPopover: true })
  })

  customBtn.addEventListener('click', () => {
    const resolved = resolveEffectiveModelLock(latestConfig)
    void onUpdateConfig?.(
      {
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: resolved.modelSlug,
        chatgptNativeModelLockEffort: resolved.configuredEffort || '',
      },
      { fromPopover: true },
    )
  })

  modelSelect.addEventListener('change', () => {
    const value = modelSelect.value
    if (value === CUSTOM_OPTION_VALUE) {
      customSlugMode = true
      const resolved = resolveEffectiveModelLock(latestConfig)
      customSlugInput.value = resolved.modelSlug
      renderState()
      customSlugInput.focus()
      return
    }
    customSlugMode = false
    void onUpdateConfig?.(
      {
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: value,
      },
      { fromPopover: true },
    )
  })

  const saveCustomSlug = () => {
    const slug = normalizeNativeModelLockSlug(customSlugInput.value)
    if (!slug) {
      customSlugInput.focus()
      return
    }
    customSlugMode = false
    void onUpdateConfig?.(
      {
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockSlug: slug,
      },
      { fromPopover: true },
    )
  }

  customSlugSave.addEventListener('click', saveCustomSlug)
  customSlugInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !composing && !event.isComposing) {
      event.preventDefault()
      saveCustomSlug()
    }
  })

  effortSelect.addEventListener('change', () => {
    void onUpdateConfig?.(
      {
        chatgptNativeModelLockSource: 'custom',
        chatgptNativeModelLockEffort: effortSelect.value,
      },
      { fromPopover: true },
    )
  })

  applyBtn.addEventListener('click', () => {
    closePopover(false)
    void onApplyNow?.({ force: true })
  })

  settingsBtn.addEventListener('click', () => {
    closePopover(false)
    void onOpenSettings?.()
  })

  const onDocPointerDown = (event) => {
    if (!open) return
    if (popover.contains(event.target) || trigger.contains(event.target)) return
    closePopover(false)
  }

  const onDocKeyDown = (event) => {
    if (!open || composing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closePopover(true)
    }
  }

  const onComposition = (event) => {
    composing = event.type === 'compositionstart'
  }

  const onViewportChange = () => {
    if (open) positionPopover()
  }

  doc.addEventListener('pointerdown', onDocPointerDown, true)
  doc.addEventListener('keydown', onDocKeyDown, true)
  popover.addEventListener('compositionstart', onComposition, true)
  popover.addEventListener('compositionend', onComposition, true)
  win.addEventListener('resize', onViewportChange)
  win.addEventListener('scroll', onViewportChange, true)

  return {
    update({ config, state, translator }) {
      if (disposed) return
      if (translator) t = translator
      if (config) latestConfig = config
      if (state) latestState = state
      renderState()
    },
    isPopoverOpen() {
      return open
    },
    closePopover() {
      closePopover(false)
    },
    dispose() {
      if (disposed) return
      disposed = true
      closePopover(false)
      doc.removeEventListener('pointerdown', onDocPointerDown, true)
      doc.removeEventListener('keydown', onDocKeyDown, true)
      popover.removeEventListener('compositionstart', onComposition, true)
      popover.removeEventListener('compositionend', onComposition, true)
      win.removeEventListener('resize', onViewportChange)
      win.removeEventListener('scroll', onViewportChange, true)
      unregisterSlot()
      slot.remove()
      popover.remove()
    },
  }
}
