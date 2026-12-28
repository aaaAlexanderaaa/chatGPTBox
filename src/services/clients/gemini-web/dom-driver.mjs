// Self-contained page functions serialized into https://gemini.google.com/app via
// chrome.scripting.executeScript. Excluded from Babel helpers in build.mjs.
// Uses ONLY public DOM/ARIA semantics and public window.WIZ_global_data — zero
// Closure/Angular/NgRx obfuscated symbol dependencies.

export async function inspectGeminiPageDom(options = {}) {
  const normalized = (value) =>
    String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
  const visible = (el) => {
    if (!el) return false
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return false
    const st = getComputedStyle(el)
    return st.visibility !== 'hidden' && st.display !== 'none'
  }
  const fail = (code, message, extra = {}) => ({
    ok: false,
    code,
    message,
    dispatched: false,
    ...extra,
  })

  try {
    if (
      location.origin !== 'https://gemini.google.com' ||
      !/^\/app(?:\/[a-zA-Z0-9_-]+)?\/?$/.test(location.pathname) ||
      window.top !== window
    ) {
      return fail('GEMINI_PAGE_REQUIRED', 'Open Gemini in this browser and sign in first.')
    }
    if (document.readyState === 'loading') {
      return fail('GEMINI_EDITOR_UNAVAILABLE', 'Gemini page is still loading. Check its tab.', {
        hydrating: true,
      })
    }

    const findVisibleSignInButton = () =>
      [...document.querySelectorAll('a[href], button')].some((el) => {
        if (!visible(el)) return false
        const href = el.getAttribute('href') || ''
        const text = normalized(el.textContent)
        return (
          href.includes('accounts.google.com/ServiceLogin') || /^(?:Sign in|登录|登入)$/i.test(text)
        )
      })

    const editors = [
      ...document.querySelectorAll(
        'rich-textarea .ql-editor[contenteditable="true"], rich-textarea [contenteditable="true"], div[role="textbox"][contenteditable="true"]',
      ),
    ].filter(visible)
    if (editors.length === 0) {
      if (findVisibleSignInButton()) {
        return fail(
          'GEMINI_SIGN_IN_REQUIRED',
          'Sign in to Gemini in this browser. No login or account switch is automated.',
          { accountBlocked: true },
        )
      }
      return fail('GEMINI_EDITOR_UNAVAILABLE', 'Gemini editor is not ready yet. Check its tab.', {
        hydrating: true,
      })
    }
    if (editors.length > 1) {
      return fail('GEMINI_EDITOR_UNAVAILABLE', 'Gemini has multiple active editors. Check its tab.')
    }
    const editor = editors[0]

    // Account link may sit in the top-right bar or bottom-left sidebar depending on UI rollout.
    // Prefer a SignOutOptions anchor that already carries a hydrated aria-label/title;
    // never hash raw child text (e.g. a "Pro" badge) while the account label is still hydrating.
    const signOutLinks = [...document.querySelectorAll('a[href]')].filter((el) => {
      try {
        const url = new URL(el.href)
        return url.origin === 'https://accounts.google.com' && url.pathname === '/SignOutOptions'
      } catch {
        return false
      }
    })
    const accountEl =
      signOutLinks.find((el) =>
        Boolean((el.getAttribute('aria-label') || el.getAttribute('title') || '').trim()),
      ) ||
      [...document.querySelectorAll('a[aria-label], button[aria-label]')].find((el) =>
        /^(?:Google Account|Google 账号|Google 帳戶):/i.test(el.getAttribute('aria-label') || ''),
      ) ||
      signOutLinks[0] ||
      null

    if (!accountEl) {
      const signInBtn = findVisibleSignInButton()
      return fail(
        'GEMINI_SIGN_IN_REQUIRED',
        'Sign in to Gemini in this browser. No login or account switch is automated.',
        signInBtn ? { accountBlocked: true } : { hydrating: true },
      )
    }

    // Keep raw account label inside the page; return only the salted SHA-256 fingerprint.
    const accountIdentity = (
      accountEl.getAttribute('aria-label') ||
      accountEl.getAttribute('title') ||
      ''
    ).trim()
    if (!accountIdentity) {
      return fail(
        'GEMINI_SIGN_IN_REQUIRED',
        'Google account label is still hydrating. Check Gemini before continuing.',
        { hydrating: true },
      )
    }
    if (
      typeof options.accountSalt !== 'string' ||
      !options.accountSalt ||
      options.accountSalt.length > 128
    ) {
      return fail(
        'GEMINI_ACCOUNT_CHECK_REQUIRED',
        'Check the Gemini page in Settings before using this connection.',
      )
    }
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(options.accountSalt + '\n' + accountIdentity),
    )
    const accountFingerprint = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')

    if (
      options.expectedAccountFingerprint &&
      options.expectedAccountFingerprint !== accountFingerprint
    ) {
      return fail(
        'GEMINI_ACCOUNT_CHANGED',
        'This Gemini account differs from the connection checked in Settings. No account switch is automated.',
        { accountBlocked: true },
      )
    }
    if (options.requireBoundAccount && !options.expectedAccountFingerprint) {
      return fail(
        'GEMINI_ACCOUNT_CHECK_REQUIRED',
        'Check the Gemini page in Settings before using this connection.',
      )
    }

    const challengeVisible = [
      ...document.querySelectorAll(
        'iframe[src*="recaptcha"], iframe[src*="accounts.google.com"], [role="alertdialog"]',
      ),
    ].some(visible)
    if (challengeVisible) {
      return fail(
        'GEMINI_CHECK_REQUIRED',
        'Gemini requires attention on its website. No confirmation or challenge is handled automatically.',
        { accountBlocked: true },
      )
    }
    const errorNotice = [
      ...document.querySelectorAll('.error-message, .response-error, [role="alert"]'),
    ].find((el) => {
      if (!visible(el)) return false
      const text = normalized(el.textContent)
      if (!text) return false
      // Ignore benign live-region status updates that are not errors.
      if (
        el.getAttribute('role') === 'alert' &&
        !/error|limit|quota|something went wrong|try again|unavailable|出错|上限|配额|失败/i.test(
          text,
        )
      ) {
        return false
      }
      return true
    })
    if (errorNotice) {
      return fail(
        'GEMINI_CHECK_REQUIRED',
        'Gemini displays an error or account notice. Check its website before another request.',
        { accountBlocked: true },
      )
    }

    const stopButtons = [
      ...document.querySelectorAll(
        'button[aria-label*="Stop" i], button[aria-label*="停止"], button[aria-label*="Cancel send" i], button[aria-label*="取消发送"]',
      ),
    ].filter(visible)
    const dictating = [...document.querySelectorAll('button[aria-label]')].some(
      (btn) => visible(btn) && /^Stop dictation(?: |$)/i.test(btn.getAttribute('aria-label') || ''),
    )
    const busy = stopButtons.length > 0 || dictating

    const editorText = normalized(
      (editor.innerText || editor.textContent || '').replace(/\u200B/g, ''),
    )
    const hasAttachmentChip = [
      ...document.querySelectorAll(
        'uploader-file-preview, [data-test-id*="file-preview"], .file-preview-card, .upload-card-button',
      ),
    ].some(visible)
    const draft = Boolean(editorText || hasAttachmentChip)

    const modeBtn = [
      ...document.querySelectorAll(
        '[data-test-id="bard-mode-menu-button"], bard-mode-switcher button, button[aria-label*="mode picker" i], button[aria-label*="模式" i]',
      ),
    ].find(visible)
    if (options.requireModePicker === true && !modeBtn) {
      return fail(
        'GEMINI_EDITOR_UNAVAILABLE',
        'Gemini mode picker is not ready yet. Check its tab.',
        { hydrating: true },
      )
    }
    const modeLabel = modeBtn
      ? normalized(modeBtn.innerText || modeBtn.getAttribute('aria-label') || '')
      : ''
    const thinkingHint = /\b(High|Max)\b|高/i.test(modeLabel)
      ? 'high'
      : /\b(Medium|Moderate)\b|中/i.test(modeLabel)
      ? 'medium'
      : /\b(Low|Fast)\b|低/i.test(modeLabel)
      ? 'low'
      : ''

    const pathMatch = location.pathname.match(/^\/app\/([a-zA-Z0-9_-]+)\/?$/)
    const conversationId = pathMatch ? `c_${pathMatch[1]}` : ''
    const userQueryCount = document.querySelectorAll('user-query').length
    const modelResponseCount = document.querySelectorAll('model-response').length
    if (
      typeof options.expectConversationId === 'string' &&
      options.expectConversationId &&
      conversationId === options.expectConversationId &&
      userQueryCount === 0 &&
      modelResponseCount === 0
    ) {
      return fail(
        'GEMINI_EDITOR_UNAVAILABLE',
        'Gemini conversation turns are still loading. Check its tab.',
        { hydrating: true },
      )
    }

    return {
      ok: true,
      ready: !busy && !draft,
      model: modeLabel,
      thinking: thinkingHint,
      busy,
      draft,
      hasAttachmentChip,
      editorText,
      turnCount: Math.max(userQueryCount, modelResponseCount),
      userQueryCount,
      modelResponseCount,
      conversationId,
      url: `${location.origin}${location.pathname}`,
      hash: location.hash || '',
      accountFingerprint,
    }
  } catch (error) {
    return fail(
      'GEMINI_NATIVE_OPERATION_FAILED',
      error?.message || 'Gemini page inspection failed.',
    )
  }
}

export function queryGeminiModeMenuDom(options = {}) {
  const normalized = (value) =>
    String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
  const visible = (el) => {
    if (!el) return false
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return false
    const st = getComputedStyle(el)
    return st.visibility !== 'hidden' && st.display !== 'none'
  }
  const centerOf = (el) => {
    const rect = el.getBoundingClientRect()
    return {
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    }
  }
  const isDisabled = (el) =>
    Boolean(
      el.disabled ||
        el.getAttribute('aria-disabled') === 'true' ||
        el.classList?.contains('mat-mdc-menu-item-disabled'),
    )
  const isChecked = (el) =>
    el.getAttribute('aria-checked') === 'true' ||
    /\bSelected\b|已选/i.test(el.getAttribute('aria-label') || '')

  const isLocked = (el) => {
    const iconText = [...el.querySelectorAll('mat-icon, [fonticon]')]
      .map((icon) => `${icon.textContent || ''} ${icon.getAttribute('fonticon') || ''}`)
      .join(' ')
    return (
      /\block\b|lock_outline/i.test(iconText) ||
      /upgrade|unlock|upsell|locked/i.test(
        `${el.getAttribute('data-test-id') || ''} ${el.className || ''}`,
      )
    )
  }

  const upsellDialog = [
    ...document.querySelectorAll(
      '[role="dialog"], mat-dialog-container, .cdk-overlay-pane dialog, .cdk-overlay-pane [aria-modal="true"]',
    ),
  ].find((el) => {
    if (!visible(el)) return false
    const txt = normalized(el.innerText || el.getAttribute('aria-label') || '')
    return /\b(?:Unlock|Upgrade|Subscribe|Get Ultra|Google AI Ultra)\b|解锁|升级|订阅/i.test(txt)
  })

  const btn = [
    ...document.querySelectorAll(
      '[data-test-id="bard-mode-menu-button"], bard-mode-switcher button, button[aria-label*="mode picker" i], button[aria-label*="模式" i]',
    ),
  ].find(visible)
  if (!btn) return { ok: false, reason: 'mode_button_not_found' }

  const expanded = btn.getAttribute('aria-expanded') === 'true'
  const controlsId = btn.getAttribute('aria-controls') || ''
  const currentLabel = normalized(btn.innerText || btn.getAttribute('aria-label') || '')

  let menuEl = controlsId ? document.getElementById(controlsId) : null
  if (!menuEl || !visible(menuEl)) {
    menuEl =
      [...document.querySelectorAll('.cdk-overlay-pane [role="menu"], [role="menu"]')].find(
        visible,
      ) || null
  }

  const models = []
  const modelEls = []
  let thinkingTrigger = null
  let thinkingTriggerEl = null
  const thinkingOptions = []
  const thinkingOptionEls = []

  if (menuEl && visible(menuEl)) {
    const allItems = [
      ...menuEl.querySelectorAll(
        'gem-menu-item[role="menuitemradio"], gem-menu-item[role="menuitem"], [role="menuitemradio"], [role="menuitem"]',
      ),
    ].filter(visible)
    for (const el of allItems) {
      const label = normalized(el.innerText || el.getAttribute('aria-label') || '')
      if (!label) continue
      const testId = el.getAttribute('data-test-id') || ''
      if (/Thinking level|Thinking effort|思考等级|思考强度/i.test(label)) {
        thinkingTriggerEl = el
        thinkingTrigger = {
          label,
          expanded: el.getAttribute('aria-expanded') === 'true',
          controlsId: el.getAttribute('aria-controls') || '',
          disabled: isDisabled(el),
          point: centerOf(el),
        }
        continue
      }
      modelEls.push(el)
      models.push({
        label,
        testId,
        checked: isChecked(el),
        disabled: isDisabled(el),
        locked: isLocked(el),
        point: centerOf(el),
      })
    }
  }

  let subMenu = null
  if (thinkingTrigger?.controlsId) {
    const candidate = document.getElementById(thinkingTrigger.controlsId)
    if (candidate && visible(candidate)) subMenu = candidate
  }
  if (!subMenu) {
    const allMenus = [
      ...document.querySelectorAll('.cdk-overlay-pane [role="menu"], [role="menu"]'),
    ].filter(visible)
    if (allMenus.length > 1) {
      subMenu = allMenus.find((el) => el !== menuEl) || null
    }
  }
  if (subMenu) {
    const radios = [
      ...subMenu.querySelectorAll(
        'gem-menu-item[role="menuitemradio"], [role="menuitemradio"], [role="menuitem"]',
      ),
    ].filter(visible)
    for (const el of radios) {
      const shortLabel = normalized(el.querySelector('.label')?.innerText || '')
      const fullLabel = normalized(el.innerText || el.getAttribute('aria-label') || '')
      if (!fullLabel) continue
      thinkingOptionEls.push(el)
      thinkingOptions.push({
        shortLabel,
        label: fullLabel,
        checked: isChecked(el),
        disabled: isDisabled(el),
        point: centerOf(el),
      })
    }
  }

  let clicked = false
  const action = options?.action || ''
  if (action === 'open' && !(menuEl && visible(menuEl))) {
    btn.click()
    clicked = true
  } else if (action === 'close') {
    const backdrops = [...document.querySelectorAll('.cdk-overlay-backdrop')].filter(visible)
    if (backdrops.length > 0) {
      backdrops[backdrops.length - 1].click()
      clicked = true
    } else if (menuEl && visible(menuEl)) {
      const target = document.activeElement || menuEl || document.body
      target.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          keyCode: 27,
          which: 27,
          bubbles: true,
          cancelable: true,
        }),
      )
      clicked = true
    }
  } else if (action === 'selectModel' && Array.isArray(options.matchPatterns)) {
    const idx = models.findIndex((item) => {
      if (item.disabled || item.locked) return false
      const lower = item.label.toLowerCase()
      return options.matchPatterns.some((pattern) => lower.includes(String(pattern).toLowerCase()))
    })
    if (idx >= 0 && !models[idx].checked && modelEls[idx]) {
      modelEls[idx].click()
      clicked = true
    }
  } else if (action === 'openThinking' && thinkingTriggerEl && !isDisabled(thinkingTriggerEl)) {
    if (thinkingTriggerEl.getAttribute('aria-expanded') !== 'true') {
      thinkingTriggerEl.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
      thinkingTriggerEl.click()
      clicked = true
    }
  } else if (action === 'selectThinking' && typeof options.effort === 'string') {
    const effort = options.effort
    const idx = thinkingOptions.findIndex((opt) => {
      if (opt.disabled) return false
      const shortText = normalized(opt.shortLabel || '')
      const fullText = normalized(opt.label || '')
      if (effort === 'high') {
        return (
          /^(?:High|Max|高)$/i.test(shortText) || /\b(?:High|Max)\b|高|超级详尽/i.test(fullText)
        )
      }
      if (effort === 'medium') {
        return (
          /^(?:Medium|Moderate|中)$/i.test(shortText) ||
          /\b(?:Medium|Moderate)\b|中|深度适中/i.test(fullText)
        )
      }
      if (effort === 'low') {
        return /^(?:Low|Fast|低)$/i.test(shortText) || /\b(?:Low|Fast)\b|低|快速/i.test(fullText)
      }
      return false
    })
    if (idx >= 0 && !thinkingOptions[idx].checked && thinkingOptionEls[idx]) {
      thinkingOptionEls[idx].click()
      clicked = true
    }
  }

  return {
    ok: true,
    clicked,
    button: {
      label: currentLabel,
      expanded,
      controlsId,
      point: centerOf(btn),
    },
    menuOpen: Boolean(menuEl && visible(menuEl)),
    upsellDialog: upsellDialog
      ? normalized(upsellDialog.innerText || upsellDialog.getAttribute('aria-label') || '').slice(
          0,
          160,
        )
      : '',
    models,
    thinkingTrigger,
    thinkingOptions,
  }
}

export function locateGeminiComposerDom(options = {}) {
  const normalized = (value) =>
    String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
  const visible = (el) => {
    if (!el) return false
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return false
    const st = getComputedStyle(el)
    return st.visibility !== 'hidden' && st.display !== 'none'
  }
  const centerOf = (el) => {
    const rect = el.getBoundingClientRect()
    return {
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    }
  }
  const isDisabled = (el) => Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true')

  const editor = [
    ...document.querySelectorAll(
      'rich-textarea .ql-editor[contenteditable="true"], rich-textarea [contenteditable="true"], div[role="textbox"][contenteditable="true"]',
    ),
  ].find(visible)
  if (!editor)
    return { ok: false, code: 'GEMINI_EDITOR_UNAVAILABLE', message: 'Gemini editor not found.' }

  if (options.focusEditor) {
    editor.scrollIntoView({ block: 'nearest' })
    editor.focus()
  }
  if (typeof options.insertText === 'string' && options.insertText) {
    editor.scrollIntoView({ block: 'nearest' })
    editor.focus()
    try {
      const sel = window.getSelection?.()
      if (sel) {
        const range = document.createRange()
        range.selectNodeContents(editor)
        range.collapse(false)
        sel.removeAllRanges()
        sel.addRange(range)
      }
    } catch {
      // Ignore selection API errors in synthetic environments.
    }
    const inserted =
      typeof document.execCommand === 'function' &&
      document.execCommand('insertText', false, options.insertText)
    const afterExec = normalized(
      (editor.innerText || editor.textContent || '').replace(/\u200B/g, ''),
    )
    if (!inserted || afterExec !== normalized(options.insertText)) {
      editor.textContent = ''
      const lines = options.insertText.replace(/\r\n?/g, '\n').split('\n')
      for (const line of lines) {
        const p = document.createElement('p')
        if (line) p.textContent = line
        else p.appendChild(document.createElement('br'))
        editor.appendChild(p)
      }
      editor.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          inputType: 'insertText',
          data: options.insertText,
        }),
      )
    }
  }

  const editorText = normalized(
    (editor.innerText || editor.textContent || '').replace(/\u200B/g, ''),
  )
  const trackText =
    typeof options.trackDraftText === 'string' && options.trackDraftText
      ? options.trackDraftText
      : typeof options.insertText === 'string' && options.insertText
      ? options.insertText
      : ''
  if (trackText) {
    try {
      const backupSym = Symbol.for('chatgptbox.geminiDraftBackup')
      const backup = document[backupSym]
      if (backup && backup.beforeStorage && typeof window.localStorage !== 'undefined') {
        backup.insertedText = trackText
        const needle = normalized(trackText)
        const snippet = needle.slice(0, 80)
        const jsonSnippet = snippet ? JSON.stringify(snippet).slice(1, -1) : ''
        const proven = new Set(Array.isArray(backup.provenKeys) ? backup.provenKeys : [])
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const key = window.localStorage.key(i)
          if (!key) continue
          const val = window.localStorage.getItem(key)
          if (typeof val !== 'string' || val === backup.beforeStorage[key]) continue
          const normVal = normalized(val)
          if (
            (snippet && normVal.includes(snippet)) ||
            (jsonSnippet && val.includes(jsonSnippet))
          ) {
            proven.add(key)
          }
        }
        backup.provenKeys = [...proven]
      }
    } catch {
      // Ignore storage access errors in restricted environments.
    }
  }
  const sendButton = [
    ...document.querySelectorAll(
      'button.send-button, [data-test-id="send-button-container"] button, button[aria-label*="Send" i], button[aria-label*="发送"]',
    ),
  ].find((el) => visible(el) && !/Stop|停止|Cancel|取消/i.test(el.getAttribute('aria-label') || ''))
  const stopButton = [
    ...document.querySelectorAll(
      'button[aria-label*="Stop" i], button[aria-label*="停止"], button[aria-label*="Cancel send" i], button[aria-label*="取消发送"]',
    ),
  ].find(visible)
  let sendClicked = false
  if (options.clickSend === true && !stopButton && sendButton && !isDisabled(sendButton)) {
    sendButton.click()
    sendClicked = true
  }
  let stopClicked = false
  if (options.clickStop === true && stopButton) {
    stopButton.click()
    stopClicked = true
  }

  const pathMatch = location.pathname.match(/^\/app\/([a-zA-Z0-9_-]+)\/?$/)
  return {
    ok: true,
    sendClicked,
    stopClicked,
    editorPoint: centerOf(editor),
    editorText,
    sendButton: sendButton
      ? {
          disabled: isDisabled(sendButton),
          label: normalized(sendButton.getAttribute('aria-label') || sendButton.innerText || ''),
          point: centerOf(sendButton),
        }
      : null,
    stopButton: stopButton
      ? {
          label: normalized(stopButton.getAttribute('aria-label') || stopButton.innerText || ''),
          point: centerOf(stopButton),
        }
      : null,
    userQueryCount: document.querySelectorAll('user-query').length,
    modelResponseCount: document.querySelectorAll('model-response').length,
    conversationId: pathMatch ? `c_${pathMatch[1]}` : '',
    url: `${location.origin}${location.pathname}`,
  }
}

export function clearGeminiRestoredDraftDom(options = {}) {
  const normalized = (value) =>
    String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
  const visible = (el) => {
    if (!el) return false
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return false
    const st = getComputedStyle(el)
    return st.visibility !== 'hidden' && st.display !== 'none'
  }
  const valueMatchesText = (storedVal, text) => {
    if (typeof storedVal !== 'string' || !storedVal || !text) return false
    const snippet = text.slice(0, 80)
    const jsonSnippet = JSON.stringify(snippet).slice(1, -1)
    return (
      normalized(storedVal).includes(snippet) ||
      storedVal.includes(snippet) ||
      (jsonSnippet && storedVal.includes(jsonSnippet))
    )
  }

  const editors = [
    ...document.querySelectorAll(
      'rich-textarea .ql-editor[contenteditable="true"], rich-textarea [contenteditable="true"], div[role="textbox"][contenteditable="true"]',
    ),
  ].filter(visible)
  if (editors.length !== 1) {
    return {
      ok: false,
      code: 'GEMINI_EDITOR_UNAVAILABLE',
      message: 'Gemini editor is unavailable.',
      dispatched: false,
    }
  }
  const editor = editors[0]

  const stopButtons = [
    ...document.querySelectorAll(
      'button[aria-label*="Stop" i], button[aria-label*="停止"], button[aria-label*="Cancel send" i], button[aria-label*="取消发送"]',
    ),
  ].filter(visible)
  const dictating = [...document.querySelectorAll('button[aria-label]')].some(
    (btn) => visible(btn) && /^Stop dictation(?: |$)/i.test(btn.getAttribute('aria-label') || ''),
  )
  if (stopButtons.length > 0 || dictating) {
    return { ok: false, code: 'GEMINI_PAGE_BUSY', busy: true, dispatched: false }
  }

  const hasAttachmentChip = [
    ...document.querySelectorAll(
      'uploader-file-preview, [data-test-id*="file-preview"], .file-preview-card, .upload-card-button',
    ),
  ].some(visible)
  if (hasAttachmentChip) {
    return { ok: false, code: 'GEMINI_PAGE_BUSY', hasAttachmentChip: true, dispatched: false }
  }

  const beforeText = normalized(
    (editor.innerText || editor.textContent || '').replace(/\u200B/g, ''),
  )
  if (!beforeText) {
    return { ok: true, cleared: false, editorText: '' }
  }

  const backupSym = Symbol.for('chatgptbox.geminiDraftBackup')
  let backup = document[backupSym]
  if (!backup || options.resetBackup === true) {
    const beforeStorage = {}
    const matchedKeys = []
    try {
      if (typeof window.localStorage !== 'undefined') {
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const key = window.localStorage.key(i)
          if (!key) continue
          const val = window.localStorage.getItem(key)
          if (typeof val !== 'string' || val.length > 500000) continue
          beforeStorage[key] = val
          if (valueMatchesText(val, beforeText)) matchedKeys.push(key)
        }
      }
    } catch {
      // Ignore storage access errors in restricted environments.
    }
    backup = {
      beforeText,
      beforeStorage,
      matchedKeys,
      afterClearValues: {},
      provenKeys: [...matchedKeys],
      insertedText: '',
    }
    document[backupSym] = backup
  }

  editor.scrollIntoView({ block: 'nearest' })
  editor.focus()
  try {
    const sel = window.getSelection?.()
    if (sel) {
      const range = document.createRange()
      range.selectNodeContents(editor)
      sel.removeAllRanges()
      sel.addRange(range)
    }
  } catch {
    // Ignore selection API errors in synthetic environments.
  }
  if (typeof document.execCommand === 'function') {
    document.execCommand('delete', false)
  }
  let afterText = normalized((editor.innerText || editor.textContent || '').replace(/\u200B/g, ''))
  if (afterText) {
    editor.textContent = ''
    const p = document.createElement('p')
    p.appendChild(document.createElement('br'))
    editor.appendChild(p)
    editor.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        inputType: 'deleteContentBackward',
        data: null,
      }),
    )
    afterText = normalized((editor.innerText || editor.textContent || '').replace(/\u200B/g, ''))
  }

  try {
    if (backup && typeof window.localStorage !== 'undefined') {
      const proven = new Set(Array.isArray(backup.provenKeys) ? backup.provenKeys : [])
      for (const [key, prevVal] of Object.entries(backup.beforeStorage || {})) {
        const nextVal = window.localStorage.getItem(key)
        if (nextVal !== prevVal) {
          backup.afterClearValues[key] = nextVal
          if (
            backup.matchedKeys.includes(key) ||
            nextVal === null ||
            nextVal === '' ||
            (typeof nextVal === 'string' &&
              !valueMatchesText(nextVal, beforeText) &&
              valueMatchesText(prevVal, beforeText))
          ) {
            if (backup.matchedKeys.includes(key)) proven.add(key)
          }
        }
      }
      backup.provenKeys = [...proven]
    }
  } catch {
    // Ignore storage access errors in restricted environments.
  }

  return {
    ok: true,
    cleared: !afterText,
    editorText: afterText,
  }
}

export function restoreGeminiSavedDraftDom(options = {}) {
  const normalized = (value) =>
    String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
  const visible = (el) => {
    if (!el) return false
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return false
    const st = getComputedStyle(el)
    return st.visibility !== 'hidden' && st.display !== 'none'
  }
  const valueMatchesText = (storedVal, text) => {
    if (typeof storedVal !== 'string' || !storedVal || !text) return false
    const snippet = normalized(text).slice(0, 80)
    if (!snippet) return false
    const jsonSnippet = JSON.stringify(snippet).slice(1, -1)
    return (
      normalized(storedVal).includes(snippet) ||
      storedVal.includes(snippet) ||
      (jsonSnippet && storedVal.includes(jsonSnippet))
    )
  }

  let clearedOwnDraft = false
  if (typeof options.clearMatchingEditorText === 'string' && options.clearMatchingEditorText) {
    const stopVisible = [
      ...document.querySelectorAll(
        'button[aria-label*="Stop" i], button[aria-label*="停止"], button[aria-label*="Cancel send" i], button[aria-label*="取消发送"]',
      ),
    ].some(visible)
    if (!stopVisible) {
      const editor = [
        ...document.querySelectorAll(
          'rich-textarea .ql-editor[contenteditable="true"], rich-textarea [contenteditable="true"], div[role="textbox"][contenteditable="true"]',
        ),
      ].find(visible)
      if (editor) {
        const currentText = normalized(
          (editor.innerText || editor.textContent || '').replace(/\u200B/g, ''),
        )
        if (currentText && currentText === normalized(options.clearMatchingEditorText)) {
          editor.focus()
          try {
            const sel = window.getSelection?.()
            if (sel) {
              const range = document.createRange()
              range.selectNodeContents(editor)
              sel.removeAllRanges()
              sel.addRange(range)
            }
          } catch {
            // Ignore selection API errors in synthetic environments.
          }
          if (typeof document.execCommand === 'function') {
            document.execCommand('delete', false)
          }
          if (normalized((editor.innerText || editor.textContent || '').replace(/\u200B/g, ''))) {
            editor.textContent = ''
            const p = document.createElement('p')
            p.appendChild(document.createElement('br'))
            editor.appendChild(p)
            editor.dispatchEvent(
              new InputEvent('input', {
                bubbles: true,
                inputType: 'deleteContentBackward',
                data: null,
              }),
            )
          }
          clearedOwnDraft = true
        }
      }
    }
  }

  const backupSym = Symbol.for('chatgptbox.geminiDraftBackup')
  const backup = document[backupSym]
  if (!backup) {
    return { ok: true, restoredCount: 0, clearedOwnDraft }
  }
  delete document[backupSym]

  let restoredCount = 0
  try {
    if (typeof window.localStorage !== 'undefined' && backup.beforeStorage) {
      const proven = new Set([
        ...(Array.isArray(backup.matchedKeys) ? backup.matchedKeys : []),
        ...(Array.isArray(backup.provenKeys) ? backup.provenKeys : []),
      ])
      for (const key of proven) {
        if (!Object.prototype.hasOwnProperty.call(backup.beforeStorage, key)) continue
        const beforeVal = backup.beforeStorage[key]
        const currentVal = window.localStorage.getItem(key)
        if (currentVal === beforeVal) continue
        const hasRecordedClearVal = Object.prototype.hasOwnProperty.call(
          backup.afterClearValues || {},
          key,
        )
        const untouchedByNewerUserDraft =
          currentVal === null ||
          currentVal === '' ||
          currentVal === '{}' ||
          currentVal === '[]' ||
          (hasRecordedClearVal && currentVal === backup.afterClearValues[key]) ||
          (backup.insertedText && valueMatchesText(currentVal, backup.insertedText))
        if (!untouchedByNewerUserDraft) continue
        window.localStorage.setItem(key, beforeVal)
        restoredCount += 1
      }
    }
  } catch {
    // Ignore storage access errors in restricted environments.
  }

  return { ok: true, restoredCount, clearedOwnDraft }
}

export function extractGeminiDomResponse(options = {}) {
  const visible = (el) => {
    if (!el) return false
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return false
    const st = getComputedStyle(el)
    return st.visibility !== 'hidden' && st.display !== 'none'
  }

  const skipSelector = [
    'model-thoughts',
    '.thoughts-container',
    '[data-test-id*="thought"]',
    '.thinking-indicator',
    'tool-call',
    'search-chip',
    'button',
    'mat-icon',
    '.response-footer',
    '.action-buttons',
    '.code-block-decoration',
    '.table-footer',
    'svg',
    'style',
    'script',
  ].join(',')

  const renderNode = (node) => {
    if (!node) return ''
    if (node.nodeType === 3) return node.nodeValue || ''
    if (node.nodeType !== 1) return ''
    if (node.matches && node.matches(skipSelector)) return ''
    const tag = node.tagName.toUpperCase()
    if (tag === 'BR') return '\n'
    if (tag === 'HR') return '\n\n---\n\n'
    // Preserve KaTeX LaTeX annotation when present.
    if (
      node.classList?.contains('katex') ||
      node.classList?.contains('math-block') ||
      node.classList?.contains('math-inline')
    ) {
      const tex = node
        .querySelector('annotation[encoding="application/x-tex"]')
        ?.textContent?.trim()
      if (tex) {
        const display =
          node.classList.contains('katex-display') ||
          node.classList.contains('math-block') ||
          node.closest?.('.katex-display, .math-block')
        return display ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex}$`
      }
    }
    if (tag === 'PRE') {
      const codeEl = node.querySelector('code') || node
      const cls = codeEl.getAttribute?.('class') || ''
      const langMatch = cls.match(/(?:^|\s)language-([a-z0-9_+-]{1,32})(?:\s|$)/i)
      const lang = langMatch ? langMatch[1] : ''
      const code = (codeEl.textContent || '').replace(/\r\n?/g, '\n').replace(/\n$/, '')
      return `\n\n\`\`\`${lang}\n${code}\n\`\`\`\n\n`
    }
    if (tag === 'CODE') {
      const txt = node.textContent || ''
      return txt.includes('`') ? `\`\` ${txt} \`\`` : `\`${txt}\``
    }
    if (tag === 'TABLE') {
      const rows = [...node.querySelectorAll('tr')]
      if (!rows.length) return ''
      const matrix = rows.map((tr) =>
        [...tr.children]
          .filter((cell) => cell.tagName === 'TH' || cell.tagName === 'TD')
          .map((cell) =>
            [...cell.childNodes]
              .map(renderNode)
              .join('')
              .replace(/\s+/g, ' ')
              .trim()
              .replace(/\|/g, '\\|'),
          ),
      )
      const cols = Math.max(...matrix.map((r) => r.length), 0)
      if (!cols) return ''
      const pad = (r) => `| ${Array.from({ length: cols }, (_, i) => r[i] || '').join(' | ')} |`
      const sep = `| ${Array.from({ length: cols }, () => '---').join(' | ')} |`
      return `\n\n${[pad(matrix[0]), sep, ...matrix.slice(1).map(pad)].join('\n')}\n\n`
    }
    const children = [...node.childNodes].map(renderNode).join('')
    if (/^H[1-6]$/.test(tag)) {
      const level = Number(tag[1])
      return `\n\n${'#'.repeat(level)} ${children.trim()}\n\n`
    }
    if (tag === 'P') return `\n\n${children.trim()}\n\n`
    if (tag === 'STRONG' || tag === 'B') return children.trim() ? `**${children.trim()}**` : ''
    if (tag === 'EM' || tag === 'I') return children.trim() ? `*${children.trim()}*` : ''
    if (tag === 'A') {
      const href = node.getAttribute('href') || ''
      const label = children.trim()
      return href && label ? `[${label}](${href})` : label
    }
    if (tag === 'BLOCKQUOTE') {
      const lines = children
        .trim()
        .split('\n')
        .map((line) => `> ${line}`)
      return `\n\n${lines.join('\n')}\n\n`
    }
    if (tag === 'UL' || tag === 'OL') {
      const items = [...node.children].filter((c) => c.tagName === 'LI')
      const rendered = items
        .map((li, idx) => {
          const prefix = tag === 'OL' ? `${idx + 1}. ` : '- '
          const body = [...li.childNodes].map(renderNode).join('').trim().replace(/\n/g, '\n  ')
          return `${prefix}${body}`
        })
        .filter(Boolean)
      return rendered.length ? `\n\n${rendered.join('\n')}\n\n` : ''
    }
    if (tag === 'LI') return children
    return children
  }

  const normalized = (value) =>
    String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
  const responses = [...document.querySelectorAll('model-response')]
  const userQueries = [...document.querySelectorAll('user-query')]
  const stopVisible = [
    ...document.querySelectorAll(
      'button[aria-label*="Stop" i], button[aria-label*="停止"], button[aria-label*="Cancel send" i], button[aria-label*="取消发送"], button.send-button.stop, [data-test-id="stop-button"]',
    ),
  ].some(visible)
  const answerNowVisible = [...document.querySelectorAll('button')].some(
    (btn) =>
      visible(btn) &&
      /^(?:Answer now|立即回答|马上回答)$/i.test(
        normalized(btn.innerText || btn.textContent || ''),
      ),
  )
  const challengeVisible = [
    ...document.querySelectorAll(
      'iframe[src*="recaptcha"], iframe[src*="accounts.google.com"], [role="alertdialog"]',
    ),
  ].some(visible)
  const errorNoticeEl = [
    ...document.querySelectorAll('.error-message, .response-error, [role="alert"]'),
  ].find((el) => {
    if (!visible(el)) return false
    const text = normalized(el.textContent)
    if (!text) return false
    if (
      el.getAttribute('role') === 'alert' &&
      !/error|limit|quota|something went wrong|try again|unavailable|出错|上限|配额|失败/i.test(
        text,
      )
    ) {
      return false
    }
    return true
  })
  const errorNotice = errorNoticeEl ? normalized(errorNoticeEl.textContent).slice(0, 240) : ''
  const pathMatch = location.pathname.match(/^\/app\/([a-zA-Z0-9_-]+)\/?$/)
  const conversationId = pathMatch ? `c_${pathMatch[1]}` : ''

  const afterCount = Number(options.afterResponseCount || 0)
  let answer = ''
  if (responses.length > afterCount) {
    const target = responses[responses.length - 1]
    // Only extract rendered answer content; never fall back to raw <model-response> while
    // Gemini is still displaying "Searching the web" or thinking progress text.
    const contentRoot = target.querySelector(
      'message-content .markdown, message-content, .model-response-text',
    )
    if (contentRoot) {
      answer = renderNode(contentRoot)
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    }
  }

  return {
    ok: true,
    generating: stopVisible || answerNowVisible,
    challengeVisible,
    errorNotice,
    userQueryCount: userQueries.length,
    modelResponseCount: responses.length,
    conversationId,
    url: `${location.origin}${location.pathname}`,
    answer,
  }
}

export async function runGeminiSameOriginBatchexecute(options = {}) {
  const normalized = (value) =>
    String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
  const fail = (code, message, extra = {}) => ({
    ok: false,
    code,
    message,
    dispatched: false,
    ...extra,
  })
  try {
    if (
      location.origin !== 'https://gemini.google.com' ||
      !/^\/app(?:\/[a-zA-Z0-9_-]+)?\/?$/.test(location.pathname) ||
      window.top !== window
    ) {
      return fail('GEMINI_PAGE_REQUIRED', 'Open Gemini in this browser and sign in first.')
    }
    if (document.readyState === 'loading') {
      return fail('GEMINI_HISTORY_UNAVAILABLE', 'Gemini page is still loading. Check its tab.', {
        hydrating: true,
        staleSessionCandidate: true,
      })
    }
    const signOutLinks = [...document.querySelectorAll('a[href]')].filter((el) => {
      try {
        const url = new URL(el.href)
        return url.origin === 'https://accounts.google.com' && url.pathname === '/SignOutOptions'
      } catch {
        return false
      }
    })
    const accountEl =
      signOutLinks.find((el) =>
        Boolean((el.getAttribute('aria-label') || el.getAttribute('title') || '').trim()),
      ) ||
      [...document.querySelectorAll('a[aria-label], button[aria-label]')].find((el) =>
        /^(?:Google Account|Google 账号|Google 帳戶):/i.test(el.getAttribute('aria-label') || ''),
      ) ||
      signOutLinks[0] ||
      null
    if (!accountEl) {
      const signInBtn = [...document.querySelectorAll('a[href], button')].some((el) => {
        const rect = el.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) return false
        const st = getComputedStyle(el)
        if (st.visibility === 'hidden' || st.display === 'none') return false
        const href = el.getAttribute('href') || ''
        const text = normalized(el.textContent)
        return (
          href.includes('accounts.google.com/ServiceLogin') || /^(?:Sign in|登录|登入)$/i.test(text)
        )
      })
      return fail(
        'GEMINI_SIGN_IN_REQUIRED',
        'Sign in to Gemini in this browser. No login or account switch is automated.',
        signInBtn
          ? { accountBlocked: true, staleSessionCandidate: true }
          : { hydrating: true, staleSessionCandidate: true },
      )
    }
    const accountIdentity = (
      accountEl.getAttribute('aria-label') ||
      accountEl.getAttribute('title') ||
      ''
    ).trim()
    if (!accountIdentity) {
      return fail(
        'GEMINI_SIGN_IN_REQUIRED',
        'Google account label is still hydrating. Check Gemini before continuing.',
        { hydrating: true, staleSessionCandidate: true },
      )
    }
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode((options.accountSalt || '') + '\n' + accountIdentity),
    )
    const accountFingerprint = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
    if (
      options.expectedAccountFingerprint &&
      options.expectedAccountFingerprint !== accountFingerprint
    ) {
      return fail(
        'GEMINI_ACCOUNT_CHANGED',
        'This Gemini account differs from the connection checked in Settings.',
        { accountBlocked: true },
      )
    }

    const wiz = window.WIZ_global_data
    const at = wiz?.SNlM0e
    const bl = wiz?.cfb2h
    const fSid = wiz?.FdrFJe
    if (!at || !bl) {
      return fail(
        'GEMINI_HISTORY_UNAVAILABLE',
        'Gemini page session parameters are not ready yet.',
        {
          hydrating: true,
          staleSessionCandidate: true,
        },
      )
    }

    const rpcId = String(options.rpcId || '')
    const payloadJson = String(options.payloadJson || '[]')
    const query = new URLSearchParams({
      rpcids: rpcId,
      'source-path': location.pathname,
      bl,
      ...(fSid ? { 'f.sid': String(fSid) } : {}),
      hl: document.documentElement.lang || 'en',
      _reqid: String(Math.floor(Math.random() * 900000) + 100000),
      rt: 'c',
    })
    const fReq = JSON.stringify([[[rpcId, payloadJson, null, 'generic']]])
    const body = new URLSearchParams({ 'f.req': fReq, at })

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    try {
      const response = await fetch(`/_/BardChatUi/data/batchexecute?${query.toString()}`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'X-Same-Domain': '1',
        },
        body: body.toString(),
        signal: controller.signal,
      })
      if (!response.ok) {
        const isAuthError = response.status === 401 || response.status === 403
        const isRateLimit = response.status === 429
        return fail(
          isAuthError
            ? 'GEMINI_SIGN_IN_REQUIRED'
            : isRateLimit
            ? 'GEMINI_RATE_LIMITED'
            : 'GEMINI_HISTORY_UNAVAILABLE',
          `Gemini history request failed (HTTP ${response.status}).`,
          isAuthError
            ? { status: response.status, accountBlocked: true, staleSessionCandidate: true }
            : { status: response.status },
        )
      }
      const raw = await response.text()
      return { ok: true, raw, accountFingerprint }
    } finally {
      clearTimeout(timer)
    }
  } catch (error) {
    return fail(
      'GEMINI_HISTORY_UNAVAILABLE',
      error?.message || 'Gemini history request could not be completed.',
    )
  }
}
