// Click always sends/stops. Bare Enter sends by default ('enter'); when
// shortcut === 'mod+enter', Cmd/Ctrl+Enter sends and bare Enter inserts a newline.
// keyCode 229 is the Windows IME composition sentinel; macOS uses isComposing.
export function shouldHandleInputAction(event, shortcut = 'enter') {
  if (event.type === 'click') return true

  const isEnter = event.key === 'Enter' || event.keyCode === 13
  if (!isEnter) return false
  if (event.keyCode === 229) return false
  if (event.isComposing || event.nativeEvent?.isComposing) return false

  if (shortcut === 'mod+enter') {
    return Boolean(event.metaKey || event.ctrlKey)
  }

  if (event.shiftKey) return false
  return true
}
