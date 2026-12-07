import { useEffect, useRef, useState } from 'preact/hooks'
import Browser from 'webextension-polyfill'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import {
  PASTE_REVIEW_PORT,
  PasteReviewAction,
  isPasteJobId,
} from '../../native-chatgpt/review-contract.mjs'
import {
  REDACTION_KINDS,
  redactPaste,
  validateEditedCandidate,
} from '../../native-chatgpt/redaction.mjs'
import { nativeText } from '../../native-chatgpt/strings.mjs'
import { htmlLangForKey } from '../../config/language-preference.mjs'

export function PasteReview() {
  const [data, setData] = useState(null)
  const [selected, setSelected] = useState([])
  const [editedText, setEditedText] = useState(null)
  const [status, setStatus] = useState('Connecting to the original document…')
  const [language, setLanguage] = useState(navigator.language)
  const [busy, setBusy] = useState(false)
  const channel = useRef(null)
  const finished = useRef(false)
  const t = nativeText(language)
  let candidate = '',
    candidateError = ''
  if (data?.complete) {
    const reviewOptions = {
      maxChars: data.maxChars,
      builtins: data.builtins,
    }
    try {
      candidate = redactPaste(data.original, data.matches, selected, reviewOptions)
    } catch (error) {
      candidateError = error.message
    }
    if (!candidateError && editedText !== null && editedText !== candidate) {
      try {
        validateEditedCandidate(editedText, data.original, data.matches, selected, reviewOptions)
      } catch (error) {
        candidateError = error.message
      }
    }
  }
  const effectiveCandidate = editedText !== null ? editedText : candidate
  useEffect(() => {
    document.documentElement.lang = htmlLangForKey(language)
  }, [language])
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const tab = Number(params.get('tab')),
      documentId = params.get('document')
    if (!isPasteJobId(params.get('job')) || !Number.isInteger(tab) || tab < 0 || !documentId) {
      setStatus('This review is no longer available. Close it and paste again.')
      return
    }
    void Browser.storage.local
      .get({ preferredLanguage: 'auto', themeMode: 'auto' })
      .then((config) => {
        if (config.preferredLanguage !== 'auto') setLanguage(config.preferredLanguage)
        document.documentElement.dataset.theme = config.themeMode || 'auto'
      })
    let port = null,
      disposed = false
    const onMessage = (message) => {
      if (message.action === PasteReviewAction.Review) {
        setData(message)
        setSelected(message.matches.map((item) => item.id))
        setEditedText(null)
        setStatus('')
      } else if (message.action === PasteReviewAction.Finished) {
        finished.current = true
        setData(null)
        setSelected([])
        setEditedText(null)
        setStatus(message.message)
        setBusy(false)
      }
    }
    const onDisconnect = () => {
      setData(null)
      setSelected([])
      setEditedText(null)
      if (!finished.current)
        setStatus('This review is no longer available. Close it and paste again.')
      channel.current = null
      setBusy(false)
    }
    void Browser.runtime
      .sendMessage({
        type: RuntimeMessage.AuthenticateNativePasteReview,
        data: { jobId: params.get('job') },
      })
      .then(({ proof }) => {
        if (disposed) return
        port = Browser.tabs.connect(tab, { name: PASTE_REVIEW_PORT, documentId, frameId: 0 })
        channel.current = port
        port.onMessage.addListener(onMessage)
        port.onDisconnect.addListener(onDisconnect)
        port.postMessage({
          action: PasteReviewAction.Authenticate,
          jobId: params.get('job'),
          proof,
        })
      })
      .catch(() => {
        if (!disposed) setStatus('This review is no longer available. Close it and paste again.')
      })
    const close = () => {
      disposed = true
      try {
        port?.disconnect()
      } catch {
        /* already closed */
      }
    }
    window.addEventListener('pagehide', close, { once: true })
    return () => {
      port?.onMessage.removeListener(onMessage)
      port?.onDisconnect.removeListener(onDisconnect)
      window.removeEventListener('pagehide', close)
      close()
      channel.current = null
    }
  }, [])
  const submit = async (original) => {
    if (!channel.current || busy) return
    setBusy(true)
    try {
      const tabId = Number(new URLSearchParams(location.search).get('tab'))
      const target = await Browser.tabs.get(tabId)
      await Browser.tabs.update(tabId, { active: true })
      await Browser.windows.update(target.windowId, { focused: true })
      channel.current.postMessage({
        action: PasteReviewAction.Apply,
        original,
        selected,
        ...(editedText !== null && !original ? { editedText } : {}),
      })
    } catch {
      setData(null)
      setSelected([])
      setEditedText(null)
      setStatus('This review is no longer available. Close it and paste again.')
      setBusy(false)
    }
  }
  const cancel = () => {
    channel.current?.postMessage({ action: PasteReviewAction.Cancel })
    setData(null)
    setSelected([])
    setEditedText(null)
    window.close()
  }
  const openRedactionSettings = () => {
    const url = Browser.runtime.getURL('options.html?tab=privacy')
    void Browser.tabs.create({ url }).catch(() => {
      window.open(url, '_blank', 'noopener,noreferrer')
    })
  }
  return (
    <main className="paste-review">
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
        <div>
          <span>ChatGPTBox</span>
          <h1>{t('Paste review')}</h1>
        </div>
        <button type="button" className="paste-review-btn--ghost" onClick={openRedactionSettings}>
          {t('Manage redaction rules')}
        </button>
      </header>
      {status && <p role="status">{t(status)}</p>}
      {data && (
        <>
          {data.formatted && (
            <p role="alert">
              {t('This paste also contains formatting. Confirm plain-text insertion.')}
            </p>
          )}
          {!data.complete && (
            <p role="alert">
              {Number.isInteger(data.ruleIndex) && (
                <>
                  {t('Rule')} {data.ruleIndex + 1}:{' '}
                </>
              )}
              {t(data.reason)}
            </p>
          )}
          {candidateError && <p role="alert">{t(candidateError)}</p>}
          <div className="paste-review-columns">
            <section>
              <h2>{t('Original text')}</h2>
              <pre>{data.original}</pre>
            </section>
            {data.complete && (
              <section>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h2>{t('Text to insert')}</h2>
                  {editedText !== null && (
                    <button
                      type="button"
                      className="paste-review-btn--ghost"
                      onClick={() => setEditedText(null)}
                    >
                      {t('Reset edits')}
                    </button>
                  )}
                </div>
                <textarea
                  aria-label={t('Text to insert')}
                  value={effectiveCandidate}
                  onInput={(event) => setEditedText(event.currentTarget.value)}
                  disabled={busy}
                />
              </section>
            )}
          </div>
          {data.matches.length > 0 && (
            <fieldset disabled={busy}>
              <legend>{t('Choose which matches to replace.')}</legend>
              {data.matches.map((item) => (
                <label key={item.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(item.id)}
                    onChange={(event) => {
                      setEditedText(null)
                      setSelected(
                        event.currentTarget.checked
                          ? [...selected, item.id]
                          : selected.filter((id) => id !== item.id),
                      )
                    }}
                  />
                  <span>
                    {t(REDACTION_KINDS[item.kind] || item.kind)}:{' '}
                    <code>{data.original.slice(item.start, item.end)}</code>
                    {' → '}
                    <code>{item.replacement || t('(delete)')}</code>
                    {item.ruleIndexes?.length > 0 && (
                      <small>
                        {' '}
                        {t('Rule')}: {item.ruleIndexes.map((index) => index + 1).join(', ')}
                      </small>
                    )}
                    {item.conflict && (
                      <small>
                        {' '}
                        {t('Overlapping rules conflict. The entire range uses one masked alias.')}
                      </small>
                    )}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <div className="paste-review-actions">
            <button
              type="button"
              className="paste-review-btn--primary"
              disabled={busy || !data.complete || !!candidateError}
              onClick={() => submit(false)}
            >
              {t('Insert selected text')}
            </button>
            <button type="button" disabled={busy} onClick={() => submit(true)}>
              {t('Insert original plain text once')}
            </button>
            <button type="button" className="paste-review-btn--ghost" onClick={cancel}>
              {t('Cancel')}
            </button>
          </div>
        </>
      )}
      {!data && (
        <button type="button" onClick={() => window.close()}>
          {t('Close')}
        </button>
      )}
    </main>
  )
}
