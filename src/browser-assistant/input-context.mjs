import { readEditableRange, readEditableText } from '../utils/editable-text.mjs'

export const EDITABLE_SELECTOR =
  '[contenteditable="true" i], [contenteditable="plaintext-only" i], [contenteditable=""]'

export function selectedInputText(target) {
  if (!target || target.type === 'password') return ''
  if (typeof target.selectionStart === 'number')
    return target.value.slice(target.selectionStart, target.selectionEnd)
  return ''
}

export function captureInput(target, doc = document) {
  const element = target?.closest?.(`textarea, input, ${EDITABLE_SELECTOR}`)
  if (!element || element.closest('[data-chatgptbox-assistant], [class*="chatgptbox-"]'))
    return null
  const isField = ['INPUT', 'TEXTAREA'].includes(element.tagName)
  if (
    isField &&
    (element.disabled ||
      element.readOnly ||
      (element.tagName === 'INPUT' &&
        !['text', 'search', 'url', 'tel', 'email', ''].includes(element.type)))
  )
    return null
  const text = readEditableText(element)
  let start = 0,
    end = text.length,
    range = null
  if (isField && element.selectionEnd > element.selectionStart) {
    start = element.selectionStart
    end = element.selectionEnd
  } else if (!isField) {
    const selection = doc.defaultView.getSelection()
    if (
      selection?.rangeCount &&
      !selection.isCollapsed &&
      element.contains(selection.anchorNode) &&
      element.contains(selection.focusNode)
    )
      range = selection.getRangeAt(0).cloneRange()
    else {
      range = doc.createRange()
      range.selectNodeContents(element)
    }
  }
  return {
    element,
    text,
    start,
    end,
    range,
    html: isField ? null : element.innerHTML,
    startNode: range?.startContainer,
    startOffset: range?.startOffset,
    endNode: range?.endContainer,
    endOffset: range?.endOffset,
    selectedText: isField ? text.slice(start, end) : readEditableRange(range),
    url: doc.location.href,
  }
}

export function captureContext({ target, selection, doc = document } = {}) {
  const input = captureInput(target, doc)
  const nativeSelection = doc.defaultView.getSelection()
  const range = nativeSelection?.rangeCount ? nativeSelection.getRangeAt(0).cloneRange() : null
  const selectedText = input
    ? ['INPUT', 'TEXTAREA'].includes(input.element.tagName)
      ? selectedInputText(input.element)
      : input.element.contains(nativeSelection?.anchorNode)
      ? nativeSelection?.toString() || ''
      : ''
    : nativeSelection?.toString() || ''
  return {
    url: doc.location.href,
    title: doc.title,
    document: doc,
    selection: selection ?? selectedText,
    range,
    input,
  }
}
