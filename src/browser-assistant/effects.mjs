import { annotationLocation, rangeForAnnotation } from './context.mjs'
import { readEditableRange, readEditableText } from '../utils/editable-text.mjs'
import { computeViewportSafePosition, createShadowOverlay } from '../content-script/shadow-host.mjs'

const MARGINALIA_CSS = `
.cb-marginalia-card {
  width: min(320px, calc(100vw - 24px));
  background: var(--cb-bg);
  color: var(--cb-fg);
  border: 1px solid var(--cb-border);
  border-radius: 12px;
  box-shadow: var(--cb-shadow);
  padding: 10px 12px;
  font-size: 13px;
  line-height: 1.5;
}
.cb-marginalia-quote {
  margin: 0 0 6px;
  padding-left: 8px;
  border-left: 3px solid var(--cb-warn);
  color: var(--cb-fg-muted);
  font-size: 12px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.cb-marginalia-reason {
  margin: 0 0 8px;
  color: var(--cb-fg);
}
.cb-marginalia-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}
.cb-marginalia-btn {
  appearance: none;
  border: 1px solid var(--cb-border);
  background: var(--cb-bg-subtle);
  color: var(--cb-fg);
  border-radius: 7px;
  padding: 3px 8px;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.cb-marginalia-btn:hover {
  background: var(--cb-border);
}
`

function hitTestRange(range, x, y) {
  if (!range || typeof range.getClientRects !== 'function') return null
  const rects = range.getClientRects()
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]
    if (
      r.width > 0 &&
      r.height > 0 &&
      x >= r.left - 2 &&
      x <= r.right + 2 &&
      y >= r.top - 2 &&
      y <= r.bottom + 2
    ) {
      return r
    }
  }
  return null
}

export function showAnnotations(
  snapshot,
  annotations,
  id,
  { theme = 'light', lang = 'zh', onClear } = {},
) {
  const doc = snapshot.document
  const win = doc.defaultView
  if (!win.Highlight || !win.CSS?.highlights)
    throw new Error(
      'This browser does not support page highlights. Use “View source” to select a passage.',
    )
  const items = annotations.map((item) => ({
    annotation: item,
    range: rangeForAnnotation(snapshot, item),
  }))
  const ranges = items.map((entry) => entry.range)
  const name = `chatgptbox-${id.replace(/[^a-z0-9-]/gi, '')}`
  const style = doc.createElement('style')
  style.textContent = `::highlight(${name}) { background-color: #fde68a; color: #292524; }`
  doc.head.append(style)
  win.CSS.highlights.set(name, new win.Highlight(...ranges))

  const zh = String(lang || '').toLowerCase().startsWith('zh')
  let popover = null
  let activeIndex = -1
  let pinned = false
  let rafId = null
  let hideTimer = null
  let hoveringPopover = false

  const clearHideTimer = () => {
    if (hideTimer) {
      win.clearTimeout(hideTimer)
      hideTimer = null
    }
  }

  const hidePopover = () => {
    clearHideTimer()
    hoveringPopover = false
    activeIndex = -1
    pinned = false
    if (popover) {
      popover.destroy({ restoreFocus: false })
      popover = null
    }
  }

  const scheduleHidePopover = () => {
    if (hideTimer || pinned || hoveringPopover) return
    hideTimer = win.setTimeout(() => {
      hideTimer = null
      if (!pinned && !hoveringPopover) hidePopover()
    }, 180)
  }

  let disposed = false
  const cleanup = () => {
    if (disposed) return
    disposed = true
    clearHideTimer()
    if (rafId && typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(rafId)
    hidePopover()
    doc.removeEventListener('mousemove', onMouseMove, true)
    doc.removeEventListener('click', onDocClick, true)
    win.CSS.highlights.delete(name)
    style.remove()
  }

  const showPopoverFor = (index, rect, pin = false) => {
    if (disposed) return
    clearHideTimer()
    if (popover && activeIndex === index && (!pin || pinned)) return
    hidePopover()
    activeIndex = index
    pinned = pin
    const entry = items[index]
    const overlay = createShadowOverlay({
      doc,
      attr: 'data-chatgptbox-marginalia',
      theme,
      css: MARGINALIA_CSS,
      onEscape: hidePopover,
    })
    const card = doc.createElement('div')
    card.className = 'cb-marginalia-card'
    card.setAttribute('role', 'tooltip')
    card.addEventListener('mouseenter', () => {
      hoveringPopover = true
      clearHideTimer()
    })
    card.addEventListener('mouseleave', () => {
      hoveringPopover = false
      scheduleHidePopover()
    })

    const quote = doc.createElement('blockquote')
    quote.className = 'cb-marginalia-quote'
    quote.textContent = entry.annotation.quote
    const reason = doc.createElement('p')
    reason.className = 'cb-marginalia-reason'
    reason.textContent = entry.annotation.reason

    const actions = doc.createElement('div')
    actions.className = 'cb-marginalia-actions'
    const closeBtn = doc.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'cb-marginalia-btn'
    closeBtn.textContent = zh ? '关闭' : 'Close'
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      hidePopover()
    })
    const clearBtn = doc.createElement('button')
    clearBtn.type = 'button'
    clearBtn.className = 'cb-marginalia-btn'
    clearBtn.textContent = zh ? '清除全部高亮' : 'Clear highlights'
    clearBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      cleanup()
      onClear?.()
    })
    actions.append(closeBtn, clearBtn)
    card.append(quote, reason, actions)
    overlay.mount.appendChild(card)

    const measured = card.getBoundingClientRect?.()
    const pos = computeViewportSafePosition(
      rect,
      { width: measured?.width || 320, height: measured?.height || 140 },
      win,
      { preferAbove: false, gap: 8, margin: 12 },
    )
    overlay.setPosition(pos.left, pos.top)
    popover = overlay
  }

  const findHit = (x, y) => {
    for (let i = 0; i < items.length; i++) {
      const rect = hitTestRange(items[i].range, x, y)
      if (rect) return { index: i, rect }
    }
    return null
  }

  const onMouseMove = (e) => {
    if (pinned || disposed) return
    if (popover?.containsTarget(e.target)) {
      hoveringPopover = true
      clearHideTimer()
      return
    }
    if (rafId) return
    const x = e.clientX
    const y = e.clientY
    const runCheck = () => {
      rafId = null
      if (disposed || pinned) return
      const hit = findHit(x, y)
      if (hit) showPopoverFor(hit.index, hit.rect, false)
      else if (popover) scheduleHidePopover()
    }
    if (typeof win.requestAnimationFrame === 'function') {
      rafId = win.requestAnimationFrame(runCheck)
    } else {
      runCheck()
    }
  }

  const onDocClick = (e) => {
    if (disposed) return
    if (popover?.containsTarget(e.target)) return
    const hit = findHit(e.clientX, e.clientY)
    if (hit) {
      showPopoverFor(hit.index, hit.rect, true)
    } else if (pinned) {
      hidePopover()
    }
  }

  doc.addEventListener('mousemove', onMouseMove, true)
  doc.addEventListener('click', onDocClick, true)

  return cleanup
}

export function revealAnnotation(snapshot, annotation) {
  const location = annotationLocation(snapshot, annotation)
  if (location.startSeconds !== undefined) {
    const video = snapshot.document.querySelector('video')
    if (!video?.isConnected) throw new Error('The video player is unavailable')
    video.currentTime = location.startSeconds
    video.scrollIntoView({ block: 'center', behavior: 'smooth' })
    return
  }
  const { range } = location
  const selection = snapshot.document.defaultView.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
  range.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

export function applyInputReplacement(input, replacement) {
  const { element, text, url, range } = input
  const doc = element.ownerDocument
  const isField = ['INPUT', 'TEXTAREA'].includes(element.tagName)
  const value = () => readEditableText(element)
  const richSnapshotIsCurrent = () =>
    isField ||
    (input.startNode?.isConnected &&
      input.endNode?.isConnected &&
      range?.startContainer === input.startNode &&
      range.startOffset === input.startOffset &&
      range.endContainer === input.endNode &&
      range.endOffset === input.endOffset)
  if (
    !element.isConnected ||
    doc.location.href !== url ||
    value() !== text ||
    !richSnapshotIsCurrent() ||
    element.disabled ||
    element.readOnly
  )
    throw new Error('The input changed. Run the rewrite again before applying it.')
  if (typeof replacement !== 'string' || !replacement.trim())
    throw new Error('The replacement is empty')
  const expected = isField ? text.slice(0, input.start) + replacement + text.slice(input.end) : null
  if (isField) {
    const probe = element.cloneNode(false)
    probe.value = expected
    if (probe.value !== expected)
      throw new Error('This input cannot preserve the replacement. Copy the result instead.')
  }
  if (
    !isField &&
    Array.from(element.querySelectorAll('img, video, audio, [contenteditable="false"]')).some(
      (node) => range?.intersectsNode(node),
    )
  ) {
    throw new Error('This selection contains non-text content. Copy the result instead.')
  }
  const win = doc.defaultView
  const before = new win.InputEvent('beforeinput', {
    bubbles: true,
    cancelable: true,
    inputType: 'insertReplacementText',
    data: replacement,
  })
  if (!element.dispatchEvent(before))
    throw new Error('This editor did not allow the replacement. Copy the result instead.')
  if (!element.isConnected || value() !== text || !richSnapshotIsCurrent())
    throw new Error('The input changed. Run the rewrite again before applying it.')
  let undo
  let dispose = () => {}
  if (isField) {
    const write = (next) => {
      const proto =
        element.tagName === 'TEXTAREA'
          ? win.HTMLTextAreaElement.prototype
          : win.HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, next)
    }
    write(expected)
    if (typeof element.selectionStart === 'number')
      element.setSelectionRange(input.start, input.start + replacement.length)
    undo = () => write(text)
  } else {
    if (!range || !element.contains(range.commonAncestorContainer))
      throw new Error('The selected input is no longer available')
    if (typeof doc.execCommand !== 'function')
      throw new Error('This editor did not allow the replacement. Copy the result instead.')
    const prefix = doc.createRange(),
      suffix = doc.createRange()
    prefix.selectNodeContents(element)
    prefix.setEnd(range.startContainer, range.startOffset)
    suffix.selectNodeContents(element)
    suffix.setStart(range.endContainer, range.endOffset)
    const beforeText = readEditableRange(prefix),
      afterText = readEditableRange(suffix)
    if (beforeText + readEditableRange(range) + afterText !== text)
      throw new Error('This editor did not allow the replacement. Copy the result instead.')
    element.focus({ preventScroll: true })
    if (
      !element.isConnected ||
      value() !== text ||
      !richSnapshotIsCurrent() ||
      (doc.activeElement !== element && !element.contains(doc.activeElement))
    )
      throw new Error('The input changed. Run the rewrite again before applying it.')
    const selection = win.getSelection()
    selection.removeAllRanges()
    selection.addRange(range.cloneRange())
    if (
      !doc.execCommand('insertText', false, replacement) ||
      value() !== beforeText + replacement + afterText
    )
      throw new Error('The editor did not confirm insertion. Check the draft before retrying.')
    let invalid = false,
      used = false
    const invalidate = () => {
      invalid = true
    }
    doc.addEventListener('beforeinput', invalidate, true)
    doc.addEventListener('input', invalidate, true)
    doc.addEventListener('compositionstart', invalidate, true)
    dispose = () => {
      doc.removeEventListener('beforeinput', invalidate, true)
      doc.removeEventListener('input', invalidate, true)
      doc.removeEventListener('compositionstart', invalidate, true)
    }
    undo = () => {
      if (invalid || used) throw new Error('The input changed. Undo is no longer available.')
      element.focus({ preventScroll: true })
      if (
        invalid ||
        value() !== applied ||
        doc.location.href !== url ||
        element.disabled ||
        element.readOnly ||
        (doc.activeElement !== element && !element.contains(doc.activeElement))
      )
        throw new Error('The input changed. Undo is no longer available.')
      used = true
      dispose()
      if (!doc.execCommand('undo') || value() !== text)
        throw new Error('The input changed. Undo is no longer available.')
    }
  }
  const notify = () => {
    element.dispatchEvent(
      new win.InputEvent('input', {
        bubbles: true,
        inputType: 'insertReplacementText',
        data: replacement,
      }),
    )
    element.dispatchEvent(new win.Event('change', { bubbles: true }))
  }
  if (isField) notify()
  if (isField && value() !== expected)
    throw new Error('The editor did not confirm insertion. Check the draft before retrying.')
  const applied = value()
  const restore = () => {
    if (
      !element.isConnected ||
      doc.location.href !== url ||
      value() !== applied ||
      element.disabled ||
      element.readOnly
    )
      throw new Error('The input changed. Undo is no longer available.')
    undo()
    if (isField) notify()
  }
  restore.dispose = dispose
  return restore
}
