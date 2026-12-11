// Shadow DOM Region Screenshot Capture + Pre-Send Black-Box Masking Editor.
// Lets the user drag a screen rectangle, crops by devicePixelRatio, optionally
// draws black masking boxes over sensitive areas, and returns a normalized image attachment.

import Browser from 'webextension-polyfill'
import { RuntimeMessage } from '../protocol/messages.mjs'
import { MAX_IMAGE_ATTACHMENT_BYTES } from '../services/apis/shared.mjs'
import { createShadowOverlay } from './shadow-host.mjs'

const CAPTURE_CSS = `
.cb-cap-overlay {
  position: fixed;
  inset: 0;
  z-index: 2147483646;
  background: rgba(15, 23, 42, 0.28);
  cursor: crosshair;
  user-select: none;
  pointer-events: auto;
}
.cb-cap-selection {
  position: fixed;
  border: 2px solid #ffffff;
  box-shadow: 0 0 0 1px var(--cb-primary), 0 0 0 9999px rgba(15, 23, 42, 0.35);
  background: transparent;
  pointer-events: none;
}
.cb-cap-tip {
  position: fixed;
  top: 18px;
  left: 50%;
  transform: translateX(-50%);
  padding: 7px 14px;
  border-radius: 999px;
  background: var(--cb-bg);
  color: var(--cb-fg);
  border: 1px solid var(--cb-border);
  box-shadow: var(--cb-shadow);
  font-size: 12px;
  pointer-events: none;
}
.cb-mask-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147483646;
  background: rgba(15, 23, 42, 0.56);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  pointer-events: auto;
}
.cb-mask-dialog {
  max-width: min(92vw, 760px);
  max-height: 90vh;
  display: flex;
  flex-direction: column;
  background: var(--cb-bg);
  color: var(--cb-fg);
  border: 1px solid var(--cb-border);
  border-radius: 14px;
  box-shadow: var(--cb-shadow);
  overflow: hidden;
}
.cb-mask-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--cb-border);
  font-size: 13px;
}
.cb-mask-stage {
  position: relative;
  padding: 12px;
  overflow: auto;
  display: flex;
  justify-content: center;
  background: var(--cb-bg-subtle);
}
.cb-mask-canvas {
  max-width: 100%;
  max-height: 62vh;
  border-radius: 6px;
  border: 1px solid var(--cb-border);
  cursor: crosshair;
  display: block;
}
.cb-mask-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid var(--cb-border);
  flex-wrap: wrap;
}
.cb-mask-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.cb-mask-btn {
  appearance: none;
  border: 1px solid var(--cb-border);
  background: var(--cb-bg);
  color: var(--cb-fg);
  border-radius: 8px;
  padding: 6px 12px;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.cb-mask-btn:hover {
  background: var(--cb-bg-subtle);
}
.cb-mask-btn.is-primary {
  background: var(--cb-primary);
  border-color: var(--cb-primary);
  color: var(--cb-primary-fg);
}
.cb-mask-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
`

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Failed to load captured screenshot'))
    img.src = dataUrl
  })
}

export function cropDataUrlToRect(fullDataUrl, rect, dpr = 1, doc = document) {
  return loadImage(fullDataUrl).then((img) => {
    const scaleX = img.naturalWidth / Math.max(1, (doc.defaultView?.innerWidth || img.naturalWidth / dpr))
    const scaleY = img.naturalHeight / Math.max(1, (doc.defaultView?.innerHeight || img.naturalHeight / dpr))
    const sx = Math.max(0, Math.round(rect.left * scaleX))
    const sy = Math.max(0, Math.round(rect.top * scaleY))
    const sw = Math.max(1, Math.min(img.naturalWidth - sx, Math.round(rect.width * scaleX)))
    const sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.round(rect.height * scaleY)))

    const canvas = doc.createElement('canvas')
    canvas.width = sw
    canvas.height = sh
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh)
    return { canvas, width: sw, height: sh }
  })
}

function base64DecodedSize(base64) {
  const clean = String(base64 || '').replace(/\s+/g, '')
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding)
}

function encodeCanvasAttachment(canvas) {
  let mimeType = 'image/png'
  let dataUrl = canvas.toDataURL('image/png')
  let base64 = dataUrl.split(',')[1] || ''
  let sizeBytes = base64DecodedSize(base64)
  // Compress large captures to JPEG to stay comfortably within API & ChatGPT 8 MB limits
  if (sizeBytes > 3 * 1024 * 1024) {
    mimeType = 'image/jpeg'
    for (const quality of [0.88, 0.72, 0.55]) {
      dataUrl = canvas.toDataURL('image/jpeg', quality)
      base64 = dataUrl.split(',')[1] || ''
      sizeBytes = base64DecodedSize(base64)
      if (sizeBytes <= MAX_IMAGE_ATTACHMENT_BYTES) break
    }
  }
  return {
    type: 'image',
    name: `screenshot-${Date.now()}.${mimeType === 'image/png' ? 'png' : 'jpg'}`,
    mimeType,
    dataUrl,
    base64,
    sizeBytes,
    width: canvas.width,
    height: canvas.height,
  }
}

function openMaskingEditor({ croppedCanvas, doc, theme, lang }) {
  const zh = typeof lang === 'string' && lang.toLowerCase().startsWith('zh')
  return new Promise((resolve) => {
    const shadow = createShadowOverlay({
      doc,
      attr: 'data-chatgptbox-mask-editor',
      theme,
      css: CAPTURE_CSS,
    })
    const backdrop = doc.createElement('div')
    backdrop.className = 'cb-mask-backdrop'
    const dialog = doc.createElement('div')
    dialog.className = 'cb-mask-dialog'
    dialog.tabIndex = -1
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-label', zh ? '截图发送前打码' : 'Mask screenshot before sending')

    const header = doc.createElement('div')
    header.className = 'cb-mask-header'
    const title = doc.createElement('strong')
    title.textContent = zh
      ? '在图片上拖拽涂黑敏感区域（可选），然后确认发送'
      : 'Drag to black out sensitive areas (optional), then confirm'
    const dims = doc.createElement('span')
    dims.style.color = 'var(--cb-fg-muted)'
    dims.textContent = `${croppedCanvas.width} × ${croppedCanvas.height}`
    header.append(title, dims)

    const stage = doc.createElement('div')
    stage.className = 'cb-mask-stage'
    const canvas = doc.createElement('canvas')
    canvas.className = 'cb-mask-canvas'
    canvas.width = croppedCanvas.width
    canvas.height = croppedCanvas.height
    const ctx = canvas.getContext('2d')
    stage.appendChild(canvas)

    const masks = []
    let dragStart = null
    let previewRect = null

    const redraw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(croppedCanvas, 0, 0)
      ctx.fillStyle = '#09090b'
      for (const box of masks) {
        ctx.fillRect(box.x, box.y, box.w, box.h)
      }
      if (previewRect) {
        ctx.fillStyle = 'rgba(9, 9, 11, 0.72)'
        ctx.fillRect(previewRect.x, previewRect.y, previewRect.w, previewRect.h)
      }
      undoBtn.disabled = masks.length === 0
      clearBtn.disabled = masks.length === 0
    }

    const toCanvasCoords = (e) => {
      const bounds = canvas.getBoundingClientRect()
      const sx = canvas.width / Math.max(1, bounds.width)
      const sy = canvas.height / Math.max(1, bounds.height)
      return {
        x: Math.max(0, Math.min(canvas.width, (e.clientX - bounds.left) * sx)),
        y: Math.max(0, Math.min(canvas.height, (e.clientY - bounds.top) * sy)),
      }
    }

    canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return
      dragStart = toCanvasCoords(e)
      previewRect = null
    })
    canvas.addEventListener('mousemove', (e) => {
      if (!dragStart) return
      const cur = toCanvasCoords(e)
      previewRect = {
        x: Math.min(dragStart.x, cur.x),
        y: Math.min(dragStart.y, cur.y),
        w: Math.abs(cur.x - dragStart.x),
        h: Math.abs(cur.y - dragStart.y),
      }
      redraw()
    })
    const commitDrag = () => {
      if (dragStart && previewRect && previewRect.w >= 4 && previewRect.h >= 4) {
        masks.push(previewRect)
      }
      dragStart = null
      previewRect = null
      redraw()
    }
    canvas.addEventListener('mouseup', commitDrag)
    canvas.addEventListener('mouseleave', commitDrag)

    const footer = doc.createElement('div')
    footer.className = 'cb-mask-footer'
    const leftGroup = doc.createElement('div')
    leftGroup.className = 'cb-mask-group'
    const undoBtn = doc.createElement('button')
    undoBtn.type = 'button'
    undoBtn.className = 'cb-mask-btn'
    undoBtn.textContent = zh ? '撤销涂黑' : 'Undo mask'
    const clearBtn = doc.createElement('button')
    clearBtn.type = 'button'
    clearBtn.className = 'cb-mask-btn'
    clearBtn.textContent = zh ? '清除全部' : 'Clear masks'
    leftGroup.append(undoBtn, clearBtn)

    const rightGroup = doc.createElement('div')
    rightGroup.className = 'cb-mask-group'
    const cancelBtn = doc.createElement('button')
    cancelBtn.type = 'button'
    cancelBtn.className = 'cb-mask-btn'
    cancelBtn.textContent = zh ? '取消' : 'Cancel'
    const confirmBtn = doc.createElement('button')
    confirmBtn.type = 'button'
    confirmBtn.className = 'cb-mask-btn is-primary'
    confirmBtn.textContent = zh ? '确认提问' : 'Confirm & Ask'
    rightGroup.append(cancelBtn, confirmBtn)

    const promptBar = doc.createElement('div')
    promptBar.style.padding = '8px 16px'
    promptBar.style.borderTop = '1px solid var(--cb-border)'
    promptBar.style.background = 'var(--cb-bg)'
    const promptInput = doc.createElement('input')
    promptInput.type = 'text'
    promptInput.placeholder = zh
      ? '补充提问（可选，留空则默认分析截图内容）…'
      : 'Optional question about this screenshot (leave blank to analyze)…'
    promptInput.style.width = '100%'
    promptInput.style.padding = '6px 10px'
    promptInput.style.border = '1px solid var(--cb-border)'
    promptInput.style.borderRadius = '8px'
    promptInput.style.background = 'var(--cb-bg-subtle)'
    promptInput.style.color = 'var(--cb-fg)'
    promptInput.style.fontSize = '13px'
    promptBar.appendChild(promptInput)

    footer.append(leftGroup, rightGroup)
    dialog.append(header, stage, promptBar, footer)
    backdrop.appendChild(dialog)
    shadow.mount.appendChild(backdrop)

    const close = (result) => {
      doc.removeEventListener('keydown', onKeyDown, true)
      shadow.destroy({ restoreFocus: false })
      resolve(result)
    }

    const submitCapture = () => {
      const attachment = encodeCanvasAttachment(canvas)
      if (attachment.sizeBytes > MAX_IMAGE_ATTACHMENT_BYTES) {
        close({
          ok: false,
          error: zh
            ? '截图超过 8 MB 限制，请框选更小区域后重试。'
            : 'Screenshot exceeds the 8 MB limit. Select a smaller area.',
        })
        return
      }
      close({
        ok: true,
        attachment,
        prompt: promptInput.value.trim(),
        maskCount: masks.length,
      })
    }

    const onKeyDown = (e) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close({ ok: false, cancelled: true })
      } else if (
        e.key === 'Enter' &&
        (e.metaKey || e.ctrlKey || e.target === promptInput || e.composedPath?.().includes(promptInput))
      ) {
        e.preventDefault()
        e.stopPropagation()
        submitCapture()
      }
    }

    undoBtn.addEventListener('click', () => {
      masks.pop()
      redraw()
    })
    clearBtn.addEventListener('click', () => {
      masks.length = 0
      redraw()
    })
    cancelBtn.addEventListener('click', () => close({ ok: false, cancelled: true }))
    confirmBtn.addEventListener('click', submitCapture)

    doc.addEventListener('keydown', onKeyDown, true)
    redraw()
    try {
      promptInput.focus({ preventScroll: true })
    } catch {
      dialog.focus?.({ preventScroll: true })
    }
  })
}

export async function startRegionCaptureOverlay({
  doc = document,
  win = window,
  theme = 'light',
  lang = 'zh',
  captureVisibleTab = () =>
    Browser.runtime.sendMessage({ type: RuntimeMessage.CaptureVisibleRegion, data: {} }),
} = {}) {
  const zh = typeof lang === 'string' && lang.toLowerCase().startsWith('zh')

  const rect = await new Promise((resolve) => {
    const shadow = createShadowOverlay({
      doc,
      attr: 'data-chatgptbox-region-capture',
      theme,
      css: CAPTURE_CSS,
    })
    const overlay = doc.createElement('div')
    overlay.className = 'cb-cap-overlay'
    const selectionBox = doc.createElement('div')
    selectionBox.className = 'cb-cap-selection'
    selectionBox.style.display = 'none'
    const tip = doc.createElement('div')
    tip.className = 'cb-cap-tip'
    tip.textContent = zh
      ? '拖拽框选截图区域 · 松开后可涂黑打码 · Esc / 右键取消'
      : 'Drag to select screenshot area · Mask before sending · Esc / Right-click to cancel'
    overlay.append(selectionBox, tip)
    shadow.mount.appendChild(overlay)

    let startX = 0
    let startY = 0
    let dragging = false
    let latestRect = null

    const finish = (value) => {
      doc.removeEventListener('keydown', onKeyDown, true)
      win.removeEventListener('mouseup', onMouseUp, true)
      shadow.destroy({ restoreFocus: false })
      resolve(value)
    }

    const onMouseUp = () => {
      if (!dragging) return
      dragging = false
      if (!latestRect || latestRect.width < 16 || latestRect.height < 16) {
        finish(null)
        return
      }
      finish(latestRect)
    }

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        finish(null)
      }
    }

    overlay.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      finish(null)
    })
    overlay.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      dragging = true
      startX = e.clientX
      startY = e.clientY
      latestRect = { left: startX, top: startY, width: 0, height: 0 }
      selectionBox.style.display = 'block'
      selectionBox.style.left = `${startX}px`
      selectionBox.style.top = `${startY}px`
      selectionBox.style.width = '0px'
      selectionBox.style.height = '0px'
    })
    overlay.addEventListener('mousemove', (e) => {
      if (!dragging) return
      const left = Math.min(startX, e.clientX)
      const top = Math.min(startY, e.clientY)
      const width = Math.abs(e.clientX - startX)
      const height = Math.abs(e.clientY - startY)
      latestRect = { left, top, width, height }
      selectionBox.style.left = `${left}px`
      selectionBox.style.top = `${top}px`
      selectionBox.style.width = `${width}px`
      selectionBox.style.height = `${height}px`
    })
    win.addEventListener('mouseup', onMouseUp, true)
    doc.addEventListener('keydown', onKeyDown, true)
  })

  if (!rect) return { ok: false, cancelled: true }

  // Wait two frames so the selection overlay is completely gone before capture
  await new Promise((r) => win.requestAnimationFrame(() => win.requestAnimationFrame(r)))

  const captureResp = await captureVisibleTab()
  if (!captureResp?.ok || !captureResp.dataUrl) {
    return {
      ok: false,
      error: captureResp?.error || (zh ? '无法截取当前页面画面' : 'Could not capture visible tab'),
    }
  }

  const { canvas } = await cropDataUrlToRect(
    captureResp.dataUrl,
    rect,
    win.devicePixelRatio || 1,
    doc,
  )
  return openMaskingEditor({ croppedCanvas: canvas, doc, theme, lang })
}
