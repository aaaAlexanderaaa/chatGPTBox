// Lightweight zero-Preact Shadow DOM UI for ordinary web pages:
// 1. Selection Micro-Capsule (2-3 context-filtered buttons + mute-site toggle)
// 2. Global Command Bar input shell (physical context inference + collapsed overrides + / slash search)
// Both run completely inside content-script.js (< 80 KiB) without loading shared.js
// until the user actually runs an action or opens a result view.

import {
  computeViewportSafePosition,
  createShadowOverlay,
  isImeComposing,
} from './shadow-host.mjs'
import {
  inferPhysicalContext,
  resolvePresetLocale,
} from '../browser-assistant/preset-metadata.mjs'

const MICRO_CAPSULE_CSS = `.cb-capsule{display:inline-flex;align-items:center;gap:2px;padding:4px;border-radius:9999px;background:var(--cb-bg);border:1px solid var(--cb-border);box-shadow:var(--cb-shadow-sm);animation:cb-pop 120ms cubic-bezier(.22,1,.36,1) both}.cb-capsule-btn{display:inline-flex;align-items:center;gap:4px;min-height:28px;padding:0 10px;border:none;border-radius:9999px;background:transparent;color:var(--cb-fg);font-size:12px;font-weight:500;line-height:1;cursor:pointer;white-space:nowrap;transition:background-color 120ms ease,color 120ms ease}.cb-capsule-btn:hover{background:var(--cb-bg-subtle)}.cb-capsule-btn.is-primary{color:var(--cb-accent-ink);background:var(--cb-accent-soft)}.cb-capsule-btn.is-primary:hover{background:var(--cb-primary);color:var(--cb-primary-fg)}.cb-capsule-sep{width:1px;height:16px;background:var(--cb-border);margin:0 2px}.cb-capsule-mute{min-width:28px;min-height:28px;padding:0 7px;color:var(--cb-fg-muted);font-size:11px}@keyframes cb-pop{from{opacity:0;transform:translateY(3px) scale(.97)}to{opacity:1;transform:translateY(0) scale(1)}}`

const COMMAND_BAR_CSS = `.cb-backdrop{position:fixed;inset:0;background:rgba(15,23,42,.16);display:flex;align-items:flex-start;justify-content:center;padding-top:min(14vh,110px);padding-inline:12px;pointer-events:auto}.cb-bar{width:min(580px,100%);background:var(--cb-bg);border:1px solid var(--cb-border);border-radius:16px;box-shadow:var(--cb-shadow);overflow:hidden;animation:cb-bar-in 150ms cubic-bezier(.22,1,.36,1) both}.cb-bar-top{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:10px 12px 8px;border-bottom:1px solid var(--cb-border);background:var(--cb-bg-subtle)}.cb-chip{display:inline-flex;align-items:center;gap:5px;min-height:26px;padding:0 10px;border-radius:9999px;border:1px solid var(--cb-border);background:var(--cb-bg);color:var(--cb-fg);font-size:12px;font-weight:500;cursor:pointer}.cb-chip:hover{border-color:var(--cb-border-strong)}.cb-chip.is-active{background:var(--cb-accent-soft);border-color:var(--cb-primary);color:var(--cb-accent-ink)}.cb-bar-tools{margin-left:auto;display:inline-flex;align-items:center;gap:4px}.cb-tool-btn{min-height:26px;padding:0 9px;border-radius:9999px;border:1px solid var(--cb-border);background:var(--cb-bg);color:var(--cb-fg-muted);font-size:11.5px;font-weight:500;cursor:pointer}.cb-tool-btn:hover{color:var(--cb-fg);border-color:var(--cb-border-strong)}.cb-overrides{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:8px 12px;border-bottom:1px solid var(--cb-border);background:var(--cb-bg-subtle)}.cb-overrides[hidden]{display:none}.cb-override-field{display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--cb-fg-muted)}.cb-override-select{min-height:28px;padding:0 8px;border-radius:8px;border:1px solid var(--cb-border);background:var(--cb-bg);color:var(--cb-fg);font-size:12px}.cb-input-row{display:flex;align-items:flex-end;gap:8px;padding:10px 12px}.cb-input{flex:1;min-height:40px;max-height:150px;resize:none;border:none;outline:none;background:transparent;color:var(--cb-fg);font-size:14px;line-height:1.5;padding:4px 2px}.cb-input::placeholder{color:var(--cb-fg-muted)}.cb-send-btn{min-height:34px;padding:0 14px;border:none;border-radius:9999px;background:var(--cb-primary);color:var(--cb-primary-fg);font-size:12.5px;font-weight:600;cursor:pointer;flex-shrink:0}.cb-send-btn:hover{background:var(--cb-primary-hover)}.cb-list{border-top:1px solid var(--cb-border);max-height:220px;overflow-y:auto;padding:6px;display:flex;flex-direction:column;gap:2px}.cb-item{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:32px;padding:6px 10px;border:none;border-radius:10px;background:transparent;color:var(--cb-fg);font-size:12.5px;text-align:left;cursor:pointer}.cb-item:hover,.cb-item.is-selected{background:var(--cb-bg-subtle)}.cb-item.is-selected{color:var(--cb-accent-ink);background:var(--cb-accent-soft)}.cb-item-meta{font-size:11px;color:var(--cb-fg-muted);white-space:nowrap}.cb-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 12px;border-top:1px solid var(--cb-border);background:var(--cb-bg-subtle);font-size:11px;color:var(--cb-fg-muted)}.cb-chip:focus-visible,.cb-tool-btn:focus-visible,.cb-send-btn:focus-visible,.cb-item:focus-visible,.cb-override-select:focus-visible{outline:2px solid var(--cb-primary);outline-offset:2px}@keyframes cb-bar-in{from{opacity:0;transform:translateY(-6px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}`

function pickLocale(lang, en, zhHans, zhHant) {
  const locale = resolvePresetLocale(lang)
  if (locale === 'zh-hant') return zhHant || zhHans
  if (locale === 'zh-hans') return zhHans
  return en
}

function looksLikeCode(text) {
  if (!text || text.length < 16) return false
  return /[{};=>()]|\b(?:function|const|let|var|import|export|class|def|return|async|await)\b/.test(
    text,
  )
}

function isCapsuleActionAllowed(actionId, config) {
  if (!config || actionId === '__ask__') return true
  const override = config.browserFunctionOverrides && config.browserFunctionOverrides[actionId]
  if (override && override.enabled === false) return false
  if (override && Array.isArray(override.entries) && !override.entries.includes('selection-toolbar')) {
    return false
  }
  return true
}

export function pickMicroCapsuleActions(opts) {
  const o = opts || {}
  const selection = o.selection || ''
  const hasInput = Boolean(o.hasInput)
  const lang = o.lang || 'zh'
  const config = o.config || null
  const t = (en, zhHans, zhHant) => pickLocale(lang, en, zhHans, zhHant)
  let base
  if (hasInput) {
    base = [
      { id: 'preset.rewrite', label: t('Rewrite', '改写', '改寫'), primary: true },
      { id: '__ask__', label: t('Ask', '提问', '提問') },
    ]
  } else if (looksLikeCode(selection)) {
    base = [
      { id: 'builtin.code', label: t('Explain code', '解释代码', '解釋程式碼'), primary: true },
      { id: 'builtin.translate', label: t('Translate', '翻译', '翻譯') },
      { id: '__ask__', label: t('Ask', '提问', '提問') },
    ]
  } else {
    base = [
      { id: 'builtin.explain', label: t('Explain', '解释', '解釋'), primary: true },
      { id: 'builtin.translate', label: t('Translate', '翻译', '翻譯') },
      { id: 'builtin.summary', label: t('Summary', '总结', '總結') },
      { id: '__ask__', label: t('Ask', '提问', '提問') },
    ]
  }
  const filtered = base.filter((action) => isCapsuleActionAllowed(action.id, config))
  if (filtered.length > 0 && !filtered.some((a) => a.primary)) {
    filtered[0] = Object.assign({}, filtered[0], { primary: true })
  }
  return filtered
}

export function mountSelectionMicroCapsule(opts) {
  const o = opts || {}
  const doc = o.doc || document
  const win = o.win || window
  const selection = o.selection || ''
  const context = o.context || null
  const config = o.config || null
  const anchorRect = o.anchorRect || null
  const theme = o.theme || 'light'
  const lang = o.lang || 'zh'
  const t = (en, zhHans, zhHant) => pickLocale(lang, en, zhHans, zhHant)

  const overlay = createShadowOverlay({
    doc,
    attr: 'data-chatgptbox-micro-capsule',
    css: MICRO_CAPSULE_CSS,
    theme,
    zIndex: 2147483645,
    onEscape: () => {
      overlay.destroy({ restoreFocus: false })
      if (o.onClose) o.onClose()
    },
  })

  const bar = doc.createElement('div')
  bar.className = 'cb-capsule'
  bar.setAttribute('role', 'toolbar')
  bar.setAttribute(
    'aria-label',
    t('ChatGPTBox quick actions', 'ChatGPTBox 快捷操作', 'ChatGPTBox 快速操作'),
  )

  const actions = pickMicroCapsuleActions({
    selection,
    hasInput: Boolean(context && context.input),
    lang,
    config,
  })

  const preventBlur = (e) => {
    e.preventDefault()
    e.stopPropagation()
  }

  for (let i = 0; i < actions.length; i++) {
    const action = actions[i]
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = `cb-capsule-btn${action.primary ? ' is-primary' : ''}`
    btn.textContent = action.label
    btn.setAttribute('data-action-id', action.id)
    btn.addEventListener('mousedown', preventBlur)
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      overlay.destroy({ restoreFocus: false })
      if (action.id === '__ask__') {
        if (o.onAsk) o.onAsk()
      } else if (o.onAction) {
        o.onAction(action.id)
      }
    })
    bar.append(btn)
  }

  const sep = doc.createElement('span')
  sep.className = 'cb-capsule-sep'
  sep.setAttribute('aria-hidden', 'true')
  bar.append(sep)

  const muteBtn = doc.createElement('button')
  muteBtn.type = 'button'
  muteBtn.className = 'cb-capsule-btn cb-capsule-mute'
  muteBtn.textContent = t('Mute', '静音', '靜音')
  muteBtn.title = t('Mute selection toolbar on this site', '在此网站暂停划词工具栏', '在此網站暫停劃詞工具列')
  muteBtn.setAttribute('aria-label', muteBtn.title)
  muteBtn.addEventListener('mousedown', preventBlur)
  muteBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    overlay.destroy({ restoreFocus: false })
    if (o.onMuteSite) o.onMuteSite()
  })
  bar.append(muteBtn)

  overlay.mount.append(bar)
  const measured = bar.getBoundingClientRect && bar.getBoundingClientRect()
  const pos = computeViewportSafePosition(
    anchorRect,
    {
      width: (measured && measured.width) || actions.length * 64 + 62,
      height: (measured && measured.height) || 38,
    },
    win,
    { preferAbove: true, gap: 8, margin: 10 },
  )
  overlay.setPosition(pos.left, pos.top)

  return overlay
}

const SCOPE_ORDER = ['selection', 'input', 'page', 'url']
const OUTPUT_ORDER = ['chat', 'replacement', 'annotations']
const TRACK_ORDER = ['fast', 'deep']

export function mountCommandBarShell(opts) {
  const o = opts || {}
  const doc = o.doc || document
  const context = o.context || {}
  const theme = o.theme || 'light'
  const lang = o.lang || 'zh'
  const functions = o.functions || []
  const t = (en, zhHans, zhHant) => pickLocale(lang, en, zhHans, zhHant)

  const inferred = inferPhysicalContext(context)
  const availableScopes = SCOPE_ORDER.filter((s) => {
    if (s === 'selection') return Boolean(context.selection)
    if (s === 'input') return Boolean(context.input)
    return true
  })

  let activeScope = inferred.scope
  let activeOutput = inferred.output
  let activeTrack =
    o.defaultTrack === 'deep' || o.defaultTrack === 'fast' ? o.defaultTrack : inferred.track
  let outputManuallyChosen = false
  let trackManuallyChosen = false
  let overridesExpanded = false
  let selectedIdx = (o.initialQuery || '').trim().startsWith('/') ? 0 : -1

  const scopeLabel = (scope) => {
    if (scope === 'selection') {
      const len = (context.selection && context.selection.length) || 0
      return t(`Selection · ${len}c`, `选文 · ${len}字`, `選文 · ${len}字`)
    }
    if (scope === 'input') {
      const text = (context.input && (context.input.selectedText || context.input.text)) || ''
      return text
        ? t(`Input · ${text.length}c`, `输入框 · ${text.length}字`, `輸入框 · ${text.length}字`)
        : t('Empty input (Draft)', '空白输入框（起草）', '空白輸入框（起草）')
    }
    if (scope === 'url') return t('Link only', '仅链接', '僅連結')
    return t('Page text', '本页正文', '本頁正文')
  }

  const outputLabel = (output) => {
    if (output === 'replacement') return t('Rewrite', '改写', '改寫')
    if (output === 'annotations') return t('Annotate', '原文标注', '原文標註')
    return t('Bubble', '气泡回答', '氣泡回答')
  }

  const trackLabel = (track) =>
    track === 'deep' ? t('Deep', '深思考', '深思考') : t('Fast', '快响应', '快響應')

  const isOutputAllowedForScope = (output, scope) => {
    if (output === 'replacement') return scope === 'input'
    if (output === 'annotations') return scope === 'page' || scope === 'selection'
    return true
  }

  const reconcileModeForScope = () => {
    if (!outputManuallyChosen || !isOutputAllowedForScope(activeOutput, activeScope)) {
      activeOutput = activeScope === 'input' ? 'replacement' : 'chat'
    }
    if (!trackManuallyChosen) {
      activeTrack = activeScope === 'page' || activeScope === 'url' ? 'deep' : 'fast'
    }
  }

  const closeBar = () => {
    overlay.destroy({ restoreFocus: true })
    if (o.onClose) o.onClose()
  }

  const overlay = createShadowOverlay({
    doc,
    attr: 'data-chatgptbox-command-bar',
    css: COMMAND_BAR_CSS,
    theme,
    zIndex: 2147483646,
    onEscape: closeBar,
  })

  const backdrop = doc.createElement('div')
  backdrop.className = 'cb-backdrop'
  backdrop.addEventListener('mousedown', (e) => {
    if (e.target === backdrop) closeBar()
  })

  const panel = doc.createElement('div')
  panel.className = 'cb-bar'
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-modal', 'false')
  panel.setAttribute('aria-label', t('ChatGPTBox command bar', 'ChatGPTBox 命令条', 'ChatGPTBox 命令列'))

  const top = doc.createElement('div')
  top.className = 'cb-bar-top'

  const scopeBtn = doc.createElement('button')
  scopeBtn.type = 'button'
  scopeBtn.className = 'cb-chip is-active'
  scopeBtn.title = t(
    'Click or press Alt+S to switch scope',
    '点击或按 Alt+S 切换发送范围',
    '點擊或按 Alt+S 切換發送範圍',
  )

  const optionsToggleBtn = doc.createElement('button')
  optionsToggleBtn.type = 'button'
  optionsToggleBtn.className = 'cb-chip'
  optionsToggleBtn.setAttribute('data-cb-options-toggle', '')
  optionsToggleBtn.setAttribute('aria-expanded', 'false')
  optionsToggleBtn.title = t(
    'Scope, output, and engine track overrides',
    '展开范围、输出与引擎档位覆盖',
    '展開範圍、輸出與引擎檔位覆寫',
  )

  const overridesPanel = doc.createElement('div')
  overridesPanel.className = 'cb-overrides'
  overridesPanel.setAttribute('data-cb-overrides-panel', '')
  overridesPanel.hidden = true

  const makeSelectField = (labelText, name, onChange) => {
    const label = doc.createElement('label')
    label.className = 'cb-override-field'
    const span = doc.createElement('span')
    span.textContent = labelText
    const select = doc.createElement('select')
    select.className = 'cb-override-select'
    select.setAttribute('data-cb-override', name)
    select.addEventListener('change', () => onChange(select.value))
    label.append(span, select)
    return { label, select }
  }

  const scopeField = makeSelectField(t('Scope', '范围', '範圍'), 'scope', (val) => {
    activeScope = val
    reconcileModeForScope()
    syncControls()
    renderList()
  })
  const outputField = makeSelectField(t('Output', '输出', '輸出'), 'output', (val) => {
    outputManuallyChosen = true
    activeOutput = val
    syncControls()
  })
  const trackField = makeSelectField(t('Engine', '引擎', '引擎'), 'track', (val) => {
    trackManuallyChosen = true
    activeTrack = val === 'deep' ? 'deep' : 'fast'
    syncControls()
  })

  overridesPanel.append(scopeField.label, outputField.label, trackField.label)

  const fillSelect = (select, items) => {
    select.innerHTML = ''
    for (let i = 0; i < items.length; i++) {
      const opt = doc.createElement('option')
      opt.value = items[i].value
      opt.textContent = items[i].label
      opt.disabled = Boolean(items[i].disabled)
      opt.selected = Boolean(items[i].selected)
      select.append(opt)
    }
  }

  const syncControls = () => {
    scopeBtn.textContent = scopeLabel(activeScope)
    const parts = activeOutput !== 'chat' ? [outputLabel(activeOutput), trackLabel(activeTrack)] : [trackLabel(activeTrack)]
    optionsToggleBtn.textContent = `${parts.join(' · ')} ${overridesExpanded ? '▴' : '▾'}`
    optionsToggleBtn.setAttribute('aria-expanded', String(overridesExpanded))
    overridesPanel.hidden = !overridesExpanded

    fillSelect(
      scopeField.select,
      availableScopes.map((s) => ({ value: s, label: scopeLabel(s), selected: s === activeScope })),
    )
    fillSelect(
      outputField.select,
      OUTPUT_ORDER.map((out) => ({
        value: out,
        label: outputLabel(out),
        disabled: !isOutputAllowedForScope(out, activeScope),
        selected: out === activeOutput,
      })),
    )
    fillSelect(
      trackField.select,
      TRACK_ORDER.map((tr) => ({
        value: tr,
        label:
          tr === 'deep'
            ? t('Deep (⌘2)', '深思考 (⌘2)', '深思考 (⌘2)')
            : t('Fast (⌘1)', '快响应 (⌘1)', '快響應 (⌘1)'),
        selected: tr === activeTrack,
      })),
    )
  }

  const cycleScope = () => {
    const idx = availableScopes.indexOf(activeScope)
    activeScope = availableScopes[(idx + 1) % availableScopes.length] || 'page'
    reconcileModeForScope()
    syncControls()
    renderList()
  }

  scopeBtn.addEventListener('click', cycleScope)
  optionsToggleBtn.addEventListener('click', () => {
    overridesExpanded = !overridesExpanded
    syncControls()
  })

  const tools = doc.createElement('div')
  tools.className = 'cb-bar-tools'

  const makeToolBtn = (label, handler) => {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'cb-tool-btn'
    btn.textContent = label
    btn.addEventListener('click', () => {
      overlay.destroy({ restoreFocus: false })
      if (handler) handler()
    })
    return btn
  }

  tools.append(
    makeToolBtn(t('Screenshot', '截图', '截圖'), o.onCaptureRegion),
    makeToolBtn(t('Pick block', '点选区块', '點選區塊'), o.onPickElement),
    makeToolBtn(t('Side panel', '侧边栏', '側邊欄'), o.onOpenSidePanel),
  )

  top.append(scopeBtn, optionsToggleBtn, tools)

  const inputRow = doc.createElement('div')
  inputRow.className = 'cb-input-row'

  const textarea = doc.createElement('textarea')
  textarea.className = 'cb-input'
  textarea.rows = 1
  textarea.value = o.initialQuery || ''
  textarea.placeholder = t(
    'Ask directly (Enter to send), or type / for saved functions…',
    '直接提问（回车发送），或输入 / 选择常用功能…',
    '直接提問（Enter 發送），或輸入 / 選擇常用功能…',
  )
  textarea.setAttribute('aria-label', textarea.placeholder)

  const sendBtn = doc.createElement('button')
  sendBtn.type = 'button'
  sendBtn.className = 'cb-send-btn'
  sendBtn.textContent = t('Run', '发送', '發送')

  inputRow.append(textarea, sendBtn)

  const listEl = doc.createElement('div')
  listEl.className = 'cb-list'

  const getFilteredFunctions = () => {
    const raw = textarea.value.trim()
    const isSlash = raw.startsWith('/')
    const needle = (isSlash ? raw.slice(1) : raw).toLowerCase()
    const eligible = functions.filter((fn) => {
      if (fn.scope === 'selection' && !context.selection && !fn.selectionOrPage) return false
      if (fn.scope === 'input' && !context.input) return false
      return true
    })
    if (!raw) return eligible.slice(0, 6)
    if (!isSlash) return []
    if (!needle) return eligible.slice(0, 8)
    return eligible
      .filter(
        (fn) =>
          (fn.name || '').toLowerCase().includes(needle) ||
          (fn.prompt || '').toLowerCase().includes(needle),
      )
      .slice(0, 8)
  }

  const submitQuery = (fnItem) => {
    const query = textarea.value.trim()
    if (!fnItem && !query) return
    overlay.destroy({ restoreFocus: false })
    if (o.onSubmit) {
      o.onSubmit({
        query: fnItem ? '' : query,
        functionId: (fnItem && fnItem.id) || '',
        scope: fnItem ? fnItem.scope : activeScope,
        output: fnItem ? fnItem.output : activeOutput,
        intent: activeTrack,
      })
    }
  }

  const renderList = () => {
    const items = getFilteredFunctions()
    listEl.innerHTML = ''
    if (!items.length) {
      listEl.style.display = 'none'
      selectedIdx = -1
      return
    }
    listEl.style.display = 'flex'
    if (selectedIdx >= items.length) {
      selectedIdx = items.length - 1
    }
    for (let idx = 0; idx < items.length; idx++) {
      const fn = items[idx]
      const btn = doc.createElement('button')
      btn.type = 'button'
      const isSelected = selectedIdx >= 0 && idx === selectedIdx
      btn.className = `cb-item${isSelected ? ' is-selected' : ''}`
      const nameSpan = doc.createElement('span')
      nameSpan.textContent = fn.name || fn.id
      const metaSpan = doc.createElement('span')
      metaSpan.className = 'cb-item-meta'
      metaSpan.textContent =
        fn.output === 'annotations'
          ? t('Annotate', '原文标注', '原文標註')
          : fn.output === 'replacement'
          ? t('Rewrite', '改写', '改寫')
          : t('Chat', '问答', '問答')
      btn.append(nameSpan, metaSpan)
      btn.addEventListener('click', () => submitQuery(fn))
      listEl.append(btn)
    }
  }

  textarea.addEventListener('input', () => {
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, 150)}px`
    selectedIdx = textarea.value.trim().startsWith('/') ? 0 : -1
    renderList()
  })

  panel.addEventListener('keydown', (e) => {
    if (isImeComposing(e)) return
    if (
      e.altKey &&
      !e.shiftKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      (e.code === 'KeyS' || String(e.key || '').toLowerCase() === 's')
    ) {
      e.preventDefault()
      cycleScope()
    }
  })

  textarea.addEventListener('keydown', (e) => {
    if (isImeComposing(e)) return
    if ((e.metaKey || e.ctrlKey) && (e.key === '1' || e.key === '2')) {
      e.preventDefault()
      trackManuallyChosen = true
      activeTrack = e.key === '2' ? 'deep' : 'fast'
      syncControls()
      return
    }
    const items = getFilteredFunctions()
    const raw = textarea.value.trim()
    const listNavigable = items.length > 0 && (!raw || raw.startsWith('/'))
    if (listNavigable && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      if (selectedIdx < 0) {
        selectedIdx = e.key === 'ArrowDown' ? 0 : items.length - 1
      } else {
        selectedIdx = (selectedIdx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      }
      renderList()
      return
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submitQuery(listNavigable && selectedIdx >= 0 ? items[selectedIdx] : null)
    }
  })

  sendBtn.addEventListener('click', () => {
    const items = getFilteredFunctions()
    const raw = textarea.value.trim()
    const listNavigable = items.length > 0 && (!raw || raw.startsWith('/'))
    submitQuery(listNavigable && selectedIdx >= 0 ? items[selectedIdx] : null)
  })

  const footer = doc.createElement('div')
  footer.className = 'cb-footer'
  footer.textContent = t(
    'Alt+S scope · Tab focus · / functions · Enter run · Esc close',
    'Alt+S 切范围 · Tab 切控件 · / 选功能 · Enter 发送 · Esc 关闭',
    'Alt+S 切範圍 · Tab 切控制項 · / 選功能 · Enter 發送 · Esc 關閉',
  )

  panel.append(top, overridesPanel, inputRow, listEl, footer)
  backdrop.append(panel)
  overlay.mount.append(backdrop)
  syncControls()
  renderList()

  try {
    textarea.focus({ preventScroll: true })
  } catch {
    // ignore focus failure in jsdom
  }

  return overlay
}
