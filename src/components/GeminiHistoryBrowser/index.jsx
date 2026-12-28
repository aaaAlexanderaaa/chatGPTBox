import PropTypes from 'prop-types'
import { useEffect, useRef, useState } from 'preact/hooks'
import Browser from 'webextension-polyfill'
import { useTranslation } from 'react-i18next'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import { listCachedGeminiConversations } from '../../services/clients/gemini-web/history-cache.mjs'
import {
  buildGeminiConversationExportFilename,
  geminiConversationToJson,
  geminiConversationToMarkdown,
  parseGeminiConversationReference,
} from '../../services/clients/gemini-web/history-transfer.mjs'
import { downloadJsonFile, downloadTextFile } from '../../popup/file-transfer.mjs'
import { copyTextWhenReady } from '../../utils/clipboard.mjs'
import '../ChatgptHistoryBrowser/styles.css'

const PAGE_SIZE = 20

function displayTime(value) {
  if (!value) return ''
  const numeric = Number(value)
  const date = new Date(
    Number.isFinite(numeric) ? (numeric < 1e12 ? numeric * 1000 : numeric) : value,
  )
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString()
}

export default function GeminiHistoryBrowser({ refreshKey = 0, onCacheChanged }) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [offset, setOffset] = useState(0)
  const [revision, setRevision] = useState(0)
  const [list, setList] = useState({ items: [], total: 0 })
  const [listBusy, setListBusy] = useState(false)
  const [reference, setReference] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [conversation, setConversation] = useState(null)
  const [messageOffset, setMessageOffset] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const listRequest = useRef(0)

  useEffect(() => {
    const request = ++listRequest.current
    setListBusy(true)
    listCachedGeminiConversations({ query, filter, offset, limit: PAGE_SIZE })
      .then((result) => {
        if (request === listRequest.current) {
          setList(result)
          if (offset >= result.total && offset > 0) setOffset(0)
        }
      })
      .catch((reason) => {
        if (request === listRequest.current) setError(reason?.message || String(reason))
      })
      .finally(() => {
        if (request === listRequest.current) setListBusy(false)
      })
    return () => {
      listRequest.current += 1
    }
  }, [query, filter, offset, revision, refreshKey])

  function showPreview(result) {
    setConversation(result)
    const count = result?.messages?.length || 0
    setMessageOffset(Math.max(0, Math.ceil(count / PAGE_SIZE) - 1) * PAGE_SIZE)
  }

  async function readConversation(id, options = {}) {
    return Browser.runtime.sendMessage({
      type: RuntimeMessage.GeminiWebReadConversationForExport,
      data: { reference: id, ...options },
    })
  }

  async function runAction(value, action, { refresh = false, copy = false } = {}) {
    setError('')
    setNotice('')
    setBusy(true)
    let id
    try {
      id = parseGeminiConversationReference(value)
      setSelectedId(id)
      setReference(value)
      if (!refresh) setConversation(null)
      const prepare = async () => {
        let result =
          action === 'preview' && !refresh ? await readConversation(id, { cachedOnly: true }) : null
        if (!result) result = await readConversation(id, { refresh })
        if (!result) throw new Error('Conversation could not be loaded')
        showPreview(result)
        if (action === 'json') {
          const payload = geminiConversationToJson(result)
          downloadJsonFile(payload, buildGeminiConversationExportFilename(result, 'json'), {
            pretty: false,
          })
        } else if (action === 'markdown') {
          const text = geminiConversationToMarkdown(result)
          if (copy) return text
          downloadTextFile(text, buildGeminiConversationExportFilename(result, 'md'), {
            type: 'text/markdown;charset=utf-8',
          })
        }
      }
      if (copy) {
        await copyTextWhenReady(prepare)
        setNotice(t('Conversation copied'))
      } else {
        await prepare()
        if (action === 'json' || action === 'markdown') setNotice(t('Conversation exported'))
      }
      void onCacheChanged?.()
    } catch (reason) {
      setError(t(reason?.message || String(reason)))
      if (id) {
        const cached = await readConversation(id, { cachedOnly: true }).catch(() => null)
        if (cached) showPreview(cached)
      }
    } finally {
      setBusy(false)
      setRevision((current) => current + 1)
    }
  }

  const messages = conversation?.messages || []
  const selectedReference = reference.trim() || selectedId

  return (
    <div
      className="chatgpt-history-browser gemini-history-browser"
      data-gemini-history-browser="true"
    >
      <p className="history-browser-hint">
        {t(
          'Browse cached Gemini conversations. Preview reads local snapshots first and only fetches from Gemini when missing or refreshed.',
        )}
      </p>
      <div className="history-browser-controls">
        <input
          aria-label={t('Search Gemini conversations')}
          placeholder={t('Search by title or ID')}
          value={query}
          onInput={(event) => {
            setQuery(event.currentTarget.value)
            setOffset(0)
          }}
        />
        <select
          aria-label={t('Gemini conversation filter')}
          value={filter}
          onChange={(event) => {
            setFilter(event.currentTarget.value)
            setOffset(0)
          }}
        >
          <option value="all">{t('All')}</option>
          <option value="pinned">{t('Pinned')}</option>
          <option value="hydrated">{t('Hydrated')}</option>
          <option value="missing">{t('Missing body')}</option>
          <option value="partial">{t('Partial')}</option>
        </select>
        <button type="button" disabled={listBusy} onClick={() => setRevision((v) => v + 1)}>
          {t('Refresh local list')}
        </button>
      </div>
      <div className="history-browser-controls history-browser-direct">
        <input
          aria-label={t('Gemini conversation ID or link')}
          placeholder={t('Paste a Gemini conversation link (gemini.google.com/app/...) or c_ ID')}
          value={reference}
          disabled={busy}
          onInput={(event) => setReference(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !busy && selectedReference) {
              void runAction(selectedReference, 'preview')
            }
          }}
        />
        <button
          type="button"
          disabled={busy || !selectedReference}
          onClick={() => void runAction(selectedReference, 'preview')}
        >
          {t('Preview')}
        </button>
        <button
          type="button"
          disabled={busy || !selectedReference}
          onClick={() => void runAction(selectedReference, 'markdown', { copy: true })}
        >
          {t('Copy Markdown')}
        </button>
        <button
          type="button"
          disabled={busy || !selectedReference}
          onClick={() => void runAction(selectedReference, 'markdown')}
        >
          {t('Download Markdown')}
        </button>
        <button
          type="button"
          disabled={busy || !selectedReference}
          onClick={() => void runAction(selectedReference, 'json')}
        >
          {t('Download JSON')}
        </button>
      </div>
      {busy && <div role="status">{t('Loading selected conversation...')}</div>}
      {error && (
        <div className="history-browser-error" role="alert">
          {error}
        </div>
      )}
      {notice && <div role="status">{notice}</div>}
      <div className="history-browser-grid">
        <div>
          <div
            className="history-browser-list"
            role="region"
            aria-label={t('Gemini conversation list')}
          >
            {!list.items.length && (
              <p className="history-browser-empty">
                {listBusy
                  ? t('Loading...')
                  : t(
                      'No matching local Gemini conversations. Sync the Gemini history list above, or paste a conversation link or c_ ID.',
                    )}
              </p>
            )}
            {list.items.map((item) => {
              const isSelected = item.id === selectedId
              return (
                <div
                  key={item.id}
                  className={`history-browser-row ${isSelected ? 'is-selected' : ''}`}
                >
                  <button
                    type="button"
                    className="history-browser-title"
                    aria-current={isSelected ? 'true' : undefined}
                    disabled={busy}
                    onClick={() => void runAction(item.id, 'preview')}
                  >
                    <strong>{item.title || t('Untitled')}</strong>
                    <small>{displayTime(item.updatedAt)}</small>
                    <small>{item.id}</small>
                  </button>
                  <div className="history-browser-row-actions">
                    <span>
                      {t(
                        !item.hasSnapshot
                          ? 'Missing body'
                          : item.completeness === 'partial'
                          ? 'Partial'
                          : 'Hydrated',
                      )}
                      {item.pinned ? ` · ${t('Pinned')}` : ''}
                    </span>
                    <button
                      type="button"
                      aria-label={`${t('Download JSON')}: ${item.title || item.id}`}
                      disabled={busy}
                      onClick={() => void runAction(item.id, 'json')}
                    >
                      JSON
                    </button>
                    <button
                      type="button"
                      aria-label={`${t('Download Markdown')}: ${item.title || item.id}`}
                      disabled={busy}
                      onClick={() => void runAction(item.id, 'markdown')}
                    >
                      MD
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="history-browser-pagination">
            <button
              type="button"
              disabled={listBusy || offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            >
              {t('Previous')}
            </button>
            <span>
              {list.total
                ? `${offset + 1}–${Math.min(offset + PAGE_SIZE, list.total)} / ${list.total}`
                : '0'}
            </span>
            <button
              type="button"
              disabled={listBusy || offset + PAGE_SIZE >= list.total}
              onClick={() => setOffset(offset + PAGE_SIZE)}
            >
              {t('Next')}
            </button>
          </div>
        </div>
        <div
          className="history-browser-preview"
          role="region"
          aria-label={t('Gemini conversation preview')}
        >
          {!conversation ? (
            <p className="history-browser-empty">
              {t('Select a conversation to preview its messages')}
            </p>
          ) : (
            <>
              <div className="history-browser-preview-header">
                <strong>{conversation.title || selectedId}</strong>
                <small>
                  {t(conversation.completeness === 'partial' ? 'Partial cache' : 'Complete cache')}
                  {conversation.pinned ? ` · ${t('Pinned')}` : ''}
                </small>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(selectedId, 'preview', { refresh: true })}
                >
                  {t('Refresh from Gemini')}
                </button>
              </div>
              {conversation.completeness === 'partial' && (
                <p className="history-browser-hint">
                  {t('Some earlier turns were not loaded for this conversation.')}
                </p>
              )}
              <div className="history-browser-messages">
                {!messages.length && (
                  <p className="history-browser-empty">
                    {t('No visible messages in this conversation')}
                  </p>
                )}
                {messages.slice(messageOffset, messageOffset + PAGE_SIZE).map((message, index) => (
                  <article
                    key={message.id || `${messageOffset}-${index}`}
                    className={`history-browser-message history-browser-message-${message.role}`}
                  >
                    <strong>{message.role === 'user' ? t('User') : t('Gemini')}</strong>
                    <pre>{message.content}</pre>
                  </article>
                ))}
              </div>
              <div className="history-browser-pagination">
                <button
                  type="button"
                  disabled={messageOffset === 0}
                  onClick={() => setMessageOffset(Math.max(0, messageOffset - PAGE_SIZE))}
                >
                  {t('Earlier messages')}
                </button>
                <span>
                  {messages.length
                    ? `${messageOffset + 1}–${Math.min(
                        messageOffset + PAGE_SIZE,
                        messages.length,
                      )} / ${messages.length}`
                    : '0'}
                </span>
                <button
                  type="button"
                  disabled={messageOffset + PAGE_SIZE >= messages.length}
                  onClick={() => setMessageOffset(messageOffset + PAGE_SIZE)}
                >
                  {t('Later messages')}
                </button>
              </div>
              <p className="history-browser-hint">
                {t('Preview shows 20 messages per page. Export includes every loaded message.')}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

GeminiHistoryBrowser.propTypes = {
  refreshKey: PropTypes.number,
  onCacheChanged: PropTypes.func,
}
