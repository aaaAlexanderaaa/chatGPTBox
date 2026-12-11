// Lightweight zero-Preact Shadow DOM UI for ordinary web pages:
// 1. Selection Micro-Capsule (2-3 context-filtered buttons + mute-site toggle)
// 2. Global Command Bar input shell (mouse-first quick actions + / slash search + Alt+S scope)
// Both run completely inside content-script.js (< 80 KB) without loading shared.js
// until the user actually runs an action or opens a result view.

import {
  computeViewportSafePosition,
  createShadowOverlay,
  isImeComposing,
} from './shadow-host.mjs'

const MICRO_CAPSULE_CSS = `.cb-capsule{display:inline-flex;align-items:center;gap:2px;padding:4px;border-radius:9999px;background:var(--cb-bg);border:1px solid var(--cb-border);box-shadow:var(--cb-shadow-sm);animation:cb-pop 120ms cubic-bezier(.22,1,.36,1) both}.cb-capsule-btn{display:inline-flex;align-items:center;gap:4px;min-height:28px;padding:0 10px;border:none;border-radius:9999px;background:transparent;color:var(--cb-fg);font-size:12px;font-weight:500;line-height:1;cursor:pointer;white-space:nowrap;transition:background-color 120ms ease,color 120ms ease}.cb-capsule-btn:hover{background:var(--cb-bg-subtle)}.cb-capsule-btn.is-primary{color:var(--cb-accent-ink);background:var(--cb-accent-soft)}.cb-capsule-btn.is-primary:hover{background:var(--cb-primary);color:var(--cb-primary-fg)}.cb-capsule-sep{width:1px;height:16px;background:var(--cb-border);margin:0 2px}.cb-capsule-mute{min-width:28px;min-height:28px;padding:0 7px;color:var(--cb-fg-muted);font-size:11px}@keyframes cb-pop{from{opacity:0;transform:translateY(3px) scale(.97)}to{opacity:1;transform:translateY(0) scale(1)}}`

const COMMAND_BAR_CSS = `.cb-backdrop{position:fixed;inset:0;background:rgba(15,23,42,.16);display:flex;align-items:flex-start;justify-content:center;padding-top:min(14vh,110px);padding-inline:12px;pointer-events:auto}.cb-bar{width:min(580px,100%);background:var(--cb-bg);border:1px solid var(--cb-border);border-radius:16px;box-shadow:var(--cb-shadow);overflow:hidden;animation:cb-bar-in 150ms cubic-bezier(.22,1,.36,1) both}.cb-bar-top{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:10px 12px 8px;border-bottom:1px solid var(--cb-border);background:var(--cb-bg-subtle)}.cb-chip{display:inline-flex;align-items:center;gap:5px;min-height:26px;padding:0 10px;border-radius:9999px;border:1px solid var(--cb-border);background:var(--cb-bg);color:var(--cb-fg);font-size:12px;font-weight:500;cursor:pointer}.cb-chip:hover{border-color:var(--cb-border-strong)}.cb-chip.is-active{background:var(--cb-accent-soft);border-color:var(--cb-primary);color:var(--cb-accent-ink)}.cb-bar-tools{margin-left:auto;display:inline-flex;align-items:center;gap:4px}.cb-tool-btn{min-height:26px;padding:0 9px;border-radius:9999px;border:1px solid var(--cb-border);background:var(--cb-bg);color:var(--cb-fg-muted);font-size:11.5px;font-weight:500;cursor:pointer}.cb-tool-btn:hover{color:var(--cb-fg);border-color:var(--cb-border-strong)}.cb-input-row{display:flex;align-items:flex-end;gap:8px;padding:10px 12px}.cb-input{flex:1;min-height:40px;max-height:150px;resize:none;border:none;outline:none;background:transparent;color:var(--cb-fg);font-size:14px;line-height:1.5;padding:4px 2px}.cb-input::placeholder{color:var(--cb-fg-muted)}.cb-send-btn{min-height:34px;padding:0 14px;border:none;border-radius:9999px;background:var(--cb-primary);color:var(--cb-primary-fg);font-size:12.5px;font-weight:600;cursor:pointer;flex-shrink:0}.cb-send-btn:hover{background:var(--cb-primary-hover)}.cb-list{border-top:1px solid var(--cb-border);max-height:220px;overflow-y:auto;padding:6px;display:flex;flex-direction:column;gap:2px}.cb-item{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:32px;padding:6px 10px;border:none;border-radius:10px;background:transparent;color:var(--cb-fg);font-size:12.5px;text-align:left;cursor:pointer}.cb-item:hover,.cb-item.is-selected{background:var(--cb-bg-subtle)}.cb-item.is-selected{color:var(--cb-accent-ink);background:var(--cb-accent-soft)}.cb-item-meta{font-size:11px;color:var(--cb-fg-muted);white-space:nowrap}.cb-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 12px;border-top:1px solid var(--cb-border);background:var(--cb-bg-subtle);font-size:11px;color:var(--cb-fg-muted)}.cb-chip:focus-visible,.cb-tool-btn:focus-visible,.cb-send-btn:focus-visible,.cb-item:focus-visible{outline:2px solid var(--cb-primary);outline-offset:2px}@keyframes cb-bar-in{from{opacity:0;transform:translateY(-6px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}`

function isZhLocale(lang) {
  return typeof lang === 'string' && lang.toLowerCase().startsWith('zh')
}

function looksLikeCode(text) {
  if (!text || text.length < 16) return false
  return /[{};=>()]|\b(?:function|const|let|var|import|export|class|def|return|async|await)\b/.test(
    text,
  )
}

function isCapsuleActionAllowed(actionId, config) {
  if (!config || actionId === '__ask__') return true
  const override = config.browserFunctionOverrides?.[actionId]
  if (override?.enabled === false) return false
  if (Array.isArray(override?.entries) && !override.entries.includes('selection-toolbar')) {
    return false
  }
  return true
}

export function pickMicroCapsuleActions({
  selection = '',
  hasInput = false,
  lang = 'zh',
  config = null,
} = {}) {
  const zh = isZhLocale(lang)
  let base
  if (hasInput) {
    base = [
      { id: 'preset.rewrite', label: zh ? '改写' : 'Rewrite', primary: true },
      { id: '__ask__', label: zh ? '提问' : 'Ask' },
    ]
  } else if (looksLikeCode(selection)) {
    base = [
      { id: 'builtin.code', label: zh ? '解释代码' : 'Explain code', primary: true },
      { id: 'builtin.translate', label: zh ? '翻译' : 'Translate' },
      { id: '__ask__', label: zh ? '提问' : 'Ask' },
    ]
  } else {
    base = [
      { id: 'builtin.explain', label: zh ? '解释' : 'Explain', primary: true },
      { id: 'builtin.translate', label: zh ? '翻译' : 'Translate' },
      { id: 'builtin.summary', label: zh ? '总结' : 'Summary' },
      { id: '__ask__', label: zh ? '提问' : 'Ask' },
    ]
  }
  const filtered = base.filter((action) => isCapsuleActionAllowed(action.id, config))
  if (filtered.length > 0 && !filtered.some((a) => a.primary)) {
    filtered[0] = { ...filtered[0], primary: true }
  }
  return filtered
}

export function mountSelectionMicroCapsule({
  doc = document,
  win = window,
  selection = '',
  context = null,
  config = null,
  anchorRect = null,
  theme = 'light',
  lang = 'zh',
  onAction,
  onAsk,
  onMuteSite,
  onClose,
} = {}) {
  const zh = isZhLocale(lang)
  const overlay = createShadowOverlay({
    doc,
    attr: 'data-chatgptbox-micro-capsule',
    css: MICRO_CAPSULE_CSS,
    theme,
    zIndex: 2147483645,
    onEscape: () => {
      overlay.destroy({ restoreFocus: false })
      onClose?.()
    },
  })

  const bar = doc.createElement('div')
  bar.className = 'cb-capsule'
  bar.setAttribute('role', 'toolbar')
  bar.setAttribute('aria-label', zh ? 'ChatGPTBox 快捷操作' : 'ChatGPTBox quick actions')

  const actions = pickMicroCapsuleActions({
    selection,
    hasInput: Boolean(context?.input),
    lang,
    config,
  })

  const preventBlur = (e) => {
    e.preventDefault()
    e.stopPropagation()
  }

  for (const action of actions) {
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
      if (action.id === '__ask__') onAsk?.()
      else onAction?.(action.id)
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
  muteBtn.textContent = zh ? '静音' : 'Mute'
  muteBtn.title = zh ? '在此网站暂停划词工具栏' : 'Mute selection toolbar on this site'
  muteBtn.setAttribute('aria-label', muteBtn.title)
  muteBtn.addEventListener('mousedown', preventBlur)
  muteBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    overlay.destroy({ restoreFocus: false })
    onMuteSite?.()
  })
  bar.append(muteBtn)

  overlay.mount.append(bar)
  const measured = bar.getBoundingClientRect?.()
  const pos = computeViewportSafePosition(
    anchorRect,
    {
      width: measured?.width || actions.length * 64 + 62,
      height: measured?.height || 38,
    },
    win,
    { preferAbove: true, gap: 8, margin: 10 },
  )
  overlay.setPosition(pos.left, pos.top)

  return overlay
}

const SCOPE_ORDER = ['selection', 'input', 'page', 'url']

export function mountCommandBarShell({
  doc = document,
  context = {},
  theme = 'light',
  lang = 'zh',
  functions = [],
  initialQuery = '',
  defaultTrack = 'fast',
  onSubmit,
  onPickElement,
  onCaptureRegion,
  onOpenSidePanel,
  onClose,
} = {}) {
  const zh = isZhLocale(lang)
  const availableScopes = SCOPE_ORDER.filter((s) => {
    if (s === 'selection') return Boolean(context.selection)
    if (s === 'input') return Boolean(context.input)
    return true
  })
  let activeScope = context.input
    ? 'input'
    : context.selection
    ? 'selection'
    : 'page'
  let activeTrack = defaultTrack === 'deep' ? 'deep' : 'fast'
  let trackManuallyChosen = false
  let selectedIdx = 0

  const scopeLabel = (scope) => {
    if (scope === 'selection') {
      const len = context.selection?.length || 0
      return zh ? `选文 · ${len}字` : `Selection · ${len}c`
    }
    if (scope === 'input') {
      const text = context.input?.selectedText || context.input?.text || ''
      return text
        ? zh
          ? `输入框 · ${text.length}字`
          : `Input · ${text.length}c`
        : zh
        ? '空白输入框（起草）'
        : 'Empty input (Draft)'
    }
    if (scope === 'url') return zh ? '仅链接' : 'Link only'
    return zh ? '本页正文' : 'Page text'
  }

  const closeBar = () => {
    overlay.destroy({ restoreFocus: true })
    onClose?.()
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
  panel.setAttribute('aria-label', zh ? 'ChatGPTBox 命令条' : 'ChatGPTBox command bar')

  const top = doc.createElement('div')
  top.className = 'cb-bar-top'

  const scopeBtn = doc.createElement('button')
  scopeBtn.type = 'button'
  scopeBtn.className = 'cb-chip is-active'
  scopeBtn.title = zh ? '点击或按 Alt+S 切换发送范围' : 'Click or press Alt+S to switch scope'

  const trackBtn = doc.createElement('button')
  trackBtn.type = 'button'
  trackBtn.className = 'cb-chip'
  trackBtn.title = zh ? '点击切换快响 / 深思考引擎' : 'Toggle fast / deep engine track'

  const syncHeaderChips = () => {
    scopeBtn.textContent = scopeLabel(activeScope)
    trackBtn.textContent =
      activeTrack === 'deep' ? (zh ? '深思考引擎' : 'Deep track') : zh ? '快响应引擎' : 'Fast track'
    trackBtn.classList.toggle('is-active', activeTrack === 'deep')
  }

  const cycleScope = () => {
    const idx = availableScopes.indexOf(activeScope)
    activeScope = availableScopes[(idx + 1) % availableScopes.length] || 'page'
    if (!trackManuallyChosen) {
      activeTrack = activeScope === 'page' || activeScope === 'url' ? 'deep' : 'fast'
    }
    syncHeaderChips()
    renderList()
  }

  scopeBtn.addEventListener('click', cycleScope)
  trackBtn.addEventListener('click', () => {
    trackManuallyChosen = true
    activeTrack = activeTrack === 'fast' ? 'deep' : 'fast'
    syncHeaderChips()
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
      handler?.()
    })
    return btn
  }

  tools.append(
    makeToolBtn(zh ? '截图' : 'Screenshot', onCaptureRegion),
    makeToolBtn(zh ? '点选区块' : 'Pick block', onPickElement),
    makeToolBtn(zh ? '侧边栏' : 'Side panel', onOpenSidePanel),
  )

  top.append(scopeBtn, trackBtn, tools)

  const inputRow = doc.createElement('div')
  inputRow.className = 'cb-input-row'

  const textarea = doc.createElement('textarea')
  textarea.className = 'cb-input'
  textarea.rows = 1
  textarea.value = initialQuery || ''
  textarea.placeholder = zh
    ? '直接提问（回车发送），或输入 / 选择常用功能…'
    : 'Ask directly (Enter to send), or type / for saved functions…'
  textarea.setAttribute('aria-label', textarea.placeholder)

  const sendBtn = doc.createElement('button')
  sendBtn.type = 'button'
  sendBtn.className = 'cb-send-btn'
  sendBtn.textContent = zh ? '发送' : 'Run'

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

  const submitQuery = (fnItem = null) => {
    const query = textarea.value.trim()
    if (!fnItem && !query) return
    overlay.destroy({ restoreFocus: false })
    onSubmit?.({
      query: fnItem ? '' : query,
      functionId: fnItem?.id || '',
      scope: fnItem ? fnItem.scope : activeScope,
      output: fnItem
        ? fnItem.output
        : activeScope === 'input'
        ? 'replacement'
        : 'chat',
      intent: activeTrack,
    })
  }

  const renderList = () => {
    const items = getFilteredFunctions()
    listEl.innerHTML = ''
    if (!items.length) {
      listEl.style.display = 'none'
      return
    }
    listEl.style.display = 'flex'
    selectedIdx = Math.min(selectedIdx, items.length - 1)
    items.forEach((fn, idx) => {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `cb-item${idx === selectedIdx ? ' is-selected' : ''}`
      const nameSpan = doc.createElement('span')
      nameSpan.textContent = fn.name || fn.id
      const metaSpan = doc.createElement('span')
      metaSpan.className = 'cb-item-meta'
      metaSpan.textContent =
        fn.output === 'annotations'
          ? zh
            ? '原文标注'
            : 'Annotate'
          : fn.output === 'replacement'
          ? zh
            ? '改写'
            : 'Rewrite'
          : zh
          ? '问答'
          : 'Chat'
      btn.append(nameSpan, metaSpan)
      btn.addEventListener('click', () => submitQuery(fn))
      listEl.append(btn)
    })
  }

  textarea.addEventListener('input', () => {
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, 150)}px`
    selectedIdx = 0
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
    if ((e.metaKey || e.ctrlKey) && e.key === '1') {
      e.preventDefault()
      trackManuallyChosen = true
      activeTrack = 'fast'
      syncHeaderChips()
      return
    }
    if ((e.metaKey || e.ctrlKey) && e.key === '2') {
      e.preventDefault()
      trackManuallyChosen = true
      activeTrack = 'deep'
      syncHeaderChips()
      return
    }
    const items = getFilteredFunctions()
    if (items.length && textarea.value.trim().startsWith('/')) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        selectedIdx = (selectedIdx + 1) % items.length
        renderList()
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        selectedIdx = (selectedIdx - 1 + items.length) % items.length
        renderList()
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (items.length && textarea.value.trim().startsWith('/')) {
        submitQuery(items[selectedIdx])
      } else {
        submitQuery(null)
      }
    }
  })

  sendBtn.addEventListener('click', () => {
    const items = getFilteredFunctions()
    if (items.length && textarea.value.trim().startsWith('/')) {
      submitQuery(items[selectedIdx])
    } else {
      submitQuery(null)
    }
  })

  const footer = doc.createElement('div')
  footer.className = 'cb-footer'
  footer.textContent = zh
    ? 'Alt+S 切范围 · Tab 切控件 · / 选功能 · Enter 发送 · Esc 关闭'
    : 'Alt+S scope · Tab focus · / functions · Enter run · Esc close'

  panel.append(top, inputRow, listEl, footer)
  backdrop.append(panel)
  overlay.mount.append(backdrop)
  syncHeaderChips()
  renderList()

  try {
    textarea.focus({ preventScroll: true })
  } catch {
    // ignore focus failure in jsdom
  }

  return overlay
}
