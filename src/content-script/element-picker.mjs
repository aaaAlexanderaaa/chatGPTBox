// Shadow DOM interactive DOM Element Picker.
// Hover highlights a DOM block, wheel / Up / Down adjusts parent/child depth,
// click extracts clean structured Markdown via Turndown, Esc / right-click cancels.

import { createShadowOverlay } from './shadow-host.mjs'
import { htmlElementToMarkdown } from '../browser-assistant/markdown-extract.mjs'

const PICKER_CSS = `
.cb-picker-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147483645;
  pointer-events: none;
}
.cb-picker-highlight {
  position: fixed;
  pointer-events: none;
  border: 2px solid var(--cb-primary);
  background: rgba(0, 113, 227, 0.1);
  border-radius: 6px;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.45);
  transition: top 0.06s ease, left 0.06s ease, width 0.06s ease, height 0.06s ease;
}
.cb-picker-badge {
  position: fixed;
  pointer-events: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border-radius: 999px;
  background: var(--cb-bg);
  color: var(--cb-fg);
  border: 1px solid var(--cb-border);
  box-shadow: var(--cb-shadow);
  font-size: 12px;
  line-height: 1.3;
  white-space: nowrap;
  max-width: min(92vw, 460px);
  overflow: hidden;
  text-overflow: ellipsis;
}
.cb-picker-tag {
  font-weight: 600;
  color: var(--cb-primary);
}
.cb-picker-hint {
  position: fixed;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 8px 14px;
  border-radius: 999px;
  background: var(--cb-bg);
  color: var(--cb-fg);
  border: 1px solid var(--cb-border);
  box-shadow: var(--cb-shadow);
  font-size: 12px;
}
.cb-picker-cancel {
  appearance: none;
  border: 1px solid var(--cb-border);
  background: var(--cb-bg-subtle);
  color: var(--cb-fg);
  border-radius: 999px;
  padding: 3px 10px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.cb-picker-cancel:hover {
  background: var(--cb-border);
}
`

function describeElement(el) {
  if (!el || el.nodeType !== 1) return ''
  const tag = el.tagName.toLowerCase()
  const id = el.id ? `#${el.id.slice(0, 24)}` : ''
  const cls =
    typeof el.className === 'string' && el.className.trim()
      ? '.' +
        el.className
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((c) => c.slice(0, 20))
          .join('.')
      : ''
  return `${tag}${id}${cls}`
}

function isIgnorableElement(el, hostEl) {
  if (!el || el.nodeType !== 1) return true
  if (el === hostEl || hostEl.contains(el)) return true
  if (el.closest?.('[data-chatgptbox-shadow-host], [data-chatgptbox-assistant]')) return true
  const tag = el.tagName.toUpperCase()
  return tag === 'HTML' || tag === 'BODY'
}

export function startElementPickerOverlay({
  doc = document,
  win = window,
  theme = 'light',
  lang = 'zh',
} = {}) {
  const zh = typeof lang === 'string' && lang.toLowerCase().startsWith('zh')

  return new Promise((resolve) => {
    const shadow = createShadowOverlay({
      doc,
      attr: 'data-chatgptbox-element-picker',
      theme,
      css: PICKER_CSS,
    })
    shadow.host.id = 'chatgptbox-element-picker-host'

    const backdrop = doc.createElement('div')
    backdrop.className = 'cb-picker-backdrop'
    const highlight = doc.createElement('div')
    highlight.className = 'cb-picker-highlight'
    highlight.style.display = 'none'
    const badge = doc.createElement('div')
    badge.className = 'cb-picker-badge'
    badge.style.display = 'none'

    const hint = doc.createElement('div')
    hint.className = 'cb-picker-hint'
    const hintText = doc.createElement('span')
    hintText.textContent = zh
      ? '移动鼠标框选网页区块 · 滚轮或 ↑/↓ 调整层级 · 单击确认 · Esc/右键取消'
      : 'Hover a page block · Scroll or ↑/↓ to expand/shrink · Click to pick · Esc/Right-click to cancel'
    const cancelBtn = doc.createElement('button')
    cancelBtn.type = 'button'
    cancelBtn.className = 'cb-picker-cancel'
    cancelBtn.textContent = zh ? '取消' : 'Cancel'
    hint.append(hintText, cancelBtn)

    backdrop.append(highlight, badge, hint)
    shadow.mount.appendChild(backdrop)

    let currentEl = null
    const childHistory = []
    let settled = false

    const renderSelection = (el) => {
      if (!el || isIgnorableElement(el, shadow.host)) {
        highlight.style.display = 'none'
        badge.style.display = 'none'
        return
      }
      currentEl = el
      const rect = el.getBoundingClientRect()
      const vw = win.innerWidth || 1280
      const vh = win.innerHeight || 800
      const left = Math.max(0, rect.left)
      const top = Math.max(0, rect.top)
      const right = Math.min(vw, rect.right)
      const bottom = Math.min(vh, rect.bottom)
      highlight.style.display = 'block'
      highlight.style.left = `${left}px`
      highlight.style.top = `${top}px`
      highlight.style.width = `${Math.max(0, right - left)}px`
      highlight.style.height = `${Math.max(0, bottom - top)}px`

      const approxChars = (el.textContent || '').trim().length
      badge.innerHTML = ''
      const tagSpan = doc.createElement('span')
      tagSpan.className = 'cb-picker-tag'
      tagSpan.textContent = describeElement(el)
      const countSpan = doc.createElement('span')
      countSpan.textContent = zh ? `约 ${approxChars} 字` : `~${approxChars} chars`
      badge.append(tagSpan, countSpan)
      badge.style.display = 'inline-flex'

      const badgeTop =
        rect.top > 36 ? rect.top - 32 : Math.min(win.innerHeight - 64, rect.bottom + 8)
      const badgeLeft = Math.max(8, Math.min(win.innerWidth - 240, rect.left))
      badge.style.top = `${Math.max(8, badgeTop)}px`
      badge.style.left = `${badgeLeft}px`
    }

    const stepParent = () => {
      if (!currentEl?.parentElement) return
      const parent = currentEl.parentElement
      if (isIgnorableElement(parent, shadow.host)) return
      childHistory.push(currentEl)
      renderSelection(parent)
    }

    const stepChild = () => {
      if (childHistory.length > 0) {
        const prev = childHistory.pop()
        if (prev?.isConnected) {
          renderSelection(prev)
          return
        }
      }
      const firstChild = currentEl?.firstElementChild
      if (firstChild && !isIgnorableElement(firstChild, shadow.host)) {
        renderSelection(firstChild)
      }
    }

    const finish = (result) => {
      if (settled) return
      settled = true
      doc.removeEventListener('mousemove', onMouseMove, true)
      doc.removeEventListener('click', onClick, true)
      doc.removeEventListener('contextmenu', onContextMenu, true)
      doc.removeEventListener('keydown', onKeyDown, true)
      win.removeEventListener('wheel', onWheel, true)
      shadow.destroy({ restoreFocus: false })
      resolve(result)
    }

    const onMouseMove = (e) => {
      if (shadow.containsTarget(e.target)) return
      const target = doc.elementFromPoint(e.clientX, e.clientY)
      if (!target || target === currentEl || isIgnorableElement(target, shadow.host)) return
      childHistory.length = 0
      renderSelection(target)
    }

    const onWheel = (e) => {
      if (!currentEl) return
      e.preventDefault()
      e.stopPropagation()
      if (e.deltaY < 0) stepParent()
      else if (e.deltaY > 0) stepChild()
    }

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        finish({ ok: false, cancelled: true })
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        e.stopPropagation()
        stepParent()
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        e.stopPropagation()
        stepChild()
      } else if (e.key === 'Enter' && currentEl) {
        e.preventDefault()
        e.stopPropagation()
        const markdown = htmlElementToMarkdown(currentEl)
        finish({
          ok: Boolean(markdown),
          markdown,
          tagName: describeElement(currentEl),
          charCount: markdown.length,
          url: win.location?.href || '',
          title: doc.title || '',
        })
      }
    }

    const onClick = (e) => {
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target]
      if (
        path.includes(cancelBtn) ||
        path.includes(hint) ||
        e.target === cancelBtn ||
        cancelBtn.contains(e.target) ||
        shadow.containsTarget(e.target)
      ) {
        e.preventDefault()
        e.stopPropagation()
        finish({ ok: false, cancelled: true })
        return
      }
      e.preventDefault()
      e.stopPropagation()
      const picked = currentEl || (!isIgnorableElement(e.target, shadow.host) ? e.target : null)
      if (!picked) {
        finish({ ok: false, cancelled: true })
        return
      }
      const markdown = htmlElementToMarkdown(picked)
      finish({
        ok: Boolean(markdown),
        markdown,
        tagName: describeElement(picked),
        charCount: markdown.length,
        url: win.location?.href || '',
        title: doc.title || '',
        ...(markdown ? {} : { error: zh ? '该区块没有可提取的文本' : 'No readable text in this block' }),
      })
    }

    const onContextMenu = (e) => {
      e.preventDefault()
      e.stopPropagation()
      finish({ ok: false, cancelled: true })
    }

    cancelBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      finish({ ok: false, cancelled: true })
    })

    doc.addEventListener('mousemove', onMouseMove, true)
    doc.addEventListener('click', onClick, true)
    doc.addEventListener('contextmenu', onContextMenu, true)
    doc.addEventListener('keydown', onKeyDown, true)
    win.addEventListener('wheel', onWheel, { capture: true, passive: false })
  })
}
