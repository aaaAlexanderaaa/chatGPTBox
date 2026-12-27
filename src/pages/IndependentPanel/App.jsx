import {
  createSession,
  resetSessions,
  getSessions,
  updateSession,
  getSession,
  deleteSession,
} from '../../services/local-session.mjs'
import { useEffect, useMemo, useRef, useState } from 'react'
import '../../styles/globals.css'
import './styles-new.css'
import { useConfig } from '../../hooks/use-config.mjs'
import { setUserConfig } from '../../config/storage.mjs'
import { useTranslation } from 'react-i18next'
import ConfirmButton from '../../components/ConfirmButton'
import ConversationCard from '../../components/ConversationCard'
import DeleteButton from '../../components/DeleteButton'
import { openUrl } from '../../utils/index.mjs'
import Browser from 'webextension-polyfill'
import FileSaver from 'file-saver'
import { cn } from '../../utils/cn.mjs'
import { useWindowTheme } from '../../hooks/use-window-theme.mjs'
import { applyChatGptBoxAppearance, applyDocumentAppearance } from '../../utils/appearance.mjs'
import {
  PanelLeftClose,
  PanelLeft,
  Plus,
  Download,
  Trash2,
  Settings,
  MessageSquare,
  Search,
  X,
  Copy,
  Check,
} from 'lucide-react'
import { ThemeSwitcher } from '../../components/ThemeSwitcher.jsx'
import { PageContextBar } from './PageContextBar.jsx'
import { evaluateOutboundRedaction } from '../../services/outbound-redaction.mjs'
import { createEphemeralRestoreMap } from '../../redaction/ephemeral-restore.mjs'
import { extractPdfFromBytes } from '../../services/pdf-reader.mjs'
import {
  formatQuestionWithUntrustedContext,
  stripUntrustedContextForDisplay,
} from '../../services/untrusted-context.mjs'
import { getSelectionString } from '../../config/engine-selection.mjs'
import { copyTextWhenReady } from '../../utils/clipboard.mjs'
import PropTypes from 'prop-types'

function App({ embedded = false, showSettingsButton = true, onOpenSettings } = {}) {
  const { t } = useTranslation()
  const [isNarrow, setIsNarrow] = useState(window.innerWidth < 760)
  const [collapsed, setCollapsed] = useState(isNarrow)
  const config = useConfig(null, false)
  const windowTheme = useWindowTheme()
  const resolvedTheme = config.themeMode === 'auto' ? windowTheme : config.themeMode
  const [sessions, setSessions] = useState([])
  const [sessionSearch, setSessionSearch] = useState('')
  const [debouncedSessionSearch, setDebouncedSessionSearch] = useState('')
  const [sessionId, setSessionId] = useState(null)
  const [currentSession, setCurrentSession] = useState(null)
  const [sessionReloadNonce, setSessionReloadNonce] = useState(0)
  const [sessionSaveError, setSessionSaveError] = useState(null)
  const [activeTab, setActiveTab] = useState(null)
  const [panelWindowId, setPanelWindowId] = useState(null)
  const [attachedContext, setAttachedContext] = useState(null)
  const [pendingRedaction, setPendingRedaction] = useState(null)
  const [restoreDisplayEnabled, setRestoreDisplayEnabled] = useState(false)
  const [restoreCount, setRestoreCount] = useState(0)
  const [copiedSessionMd, setCopiedSessionMd] = useState(false)
  const [pdfDropHint, setPdfDropHint] = useState('')
  const ephemeralRestoreRef = useRef(createEphemeralRestoreMap())
  const redactionCountersRef = useRef({})
  const redactionResolverRef = useRef(null)
  const lastPersistedSession = useRef(null)
  const sessionIdRef = useRef(sessionId)
  sessionIdRef.current = sessionId
  const currentStop = useRef(null)
  const draftFlushRef = useRef(null)
  const rootRef = useRef(null)
  const chatRootRef = useRef(null)
  const handleSessionSaveError = (error, session) =>
    setSessionSaveError({ sessionId: session.sessionId, message: error.message })

  useEffect(() => {
    const el = rootRef.current
    if (el && typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect?.width ?? el.clientWidth
        if (width > 0) setIsNarrow(width < 760)
      })
      observer.observe(el)
      return () => observer.disconnect()
    }
    const onResize = () => setIsNarrow(window.innerWidth < 760)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    if (isNarrow) setCollapsed(true)
    else setCollapsed(!!config.independentPanelSidebarCollapsed)
  }, [isNarrow, config.independentPanelSidebarCollapsed])

  const setSessionIdSafe = async (sessionId) => {
    try {
      await draftFlushRef.current?.()
    } catch (error) {
      setSessionSaveError({ sessionId: currentSession?.sessionId, message: error.message })
      return false
    }
    const { session, currentSessions } = await getSession(sessionId)
    const nextId = session ? sessionId : currentSessions[0]?.sessionId
    if (!nextId || nextId === currentSession?.sessionId) return true
    if (currentStop.current) {
      try {
        currentStop.current()
      } catch (e) {
        /* empty */
      }
      currentStop.current = null
    }
    setSessionId(nextId)
  }

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme
    applyDocumentAppearance(document.documentElement, config, resolvedTheme)
  }, [
    resolvedTheme,
    config.accentColorLight,
    config.accentStrengthLight,
    config.accentColorDark,
    config.accentStrengthDark,
  ])

  useEffect(() => {
    if (chatRootRef.current) applyChatGptBoxAppearance(chatRootRef.current, config, resolvedTheme)
  }, [
    resolvedTheme,
    currentSession?.sessionId,
    sessionReloadNonce,
    config.accentColorLight,
    config.accentStrengthLight,
    config.accentColorDark,
    config.accentStrengthDark,
    config.codeThemeLight,
    config.codeThemeDark,
  ])

  useEffect(() => {
    // eslint-disable-next-line
    ;(async () => {
      const params = new URLSearchParams(window.location.search)
      const urlFrom = params.get('from')
      const requestedSessionId = params.get('sessionId')
      const sessions = await getSessions()
      if (requestedSessionId && sessions.some((s) => s.sessionId === requestedSessionId)) {
        setSessions(sessions)
        await setSessionIdSafe(requestedSessionId)
      } else if (
        urlFrom !== 'store' &&
        sessions[0].conversationRecords &&
        sessions[0].conversationRecords.length > 0
      ) {
        await createNewChat()
      } else {
        setSessions(sessions)
        await setSessionIdSafe(sessions[0].sessionId)
      }
    })()
  }, [])

  // Track active browser tab strictly scoped to this Side Panel's own window
  useEffect(() => {
    if (embedded || !Browser.tabs?.query) return undefined
    let disposed = false
    let ownWindowId = null
    const ensureOwnWindowId = async () => {
      if (ownWindowId != null) return ownWindowId
      try {
        const win = await Browser.windows?.getCurrent?.()
        if (!disposed && Number.isInteger(win?.id)) {
          ownWindowId = win.id
          setPanelWindowId(win.id)
        }
      } catch {
        // ignore if windows API unavailable
      }
      return ownWindowId
    }
    const syncActiveTab = async () => {
      try {
        const windowId = await ensureOwnWindowId()
        const query =
          windowId != null
            ? { active: true, windowId }
            : { active: true, currentWindow: true }
        const [tab] = await Browser.tabs.query(query)
        if (!disposed && tab) {
          if (ownWindowId == null && Number.isInteger(tab.windowId)) {
            ownWindowId = tab.windowId
            setPanelWindowId(tab.windowId)
          }
          setActiveTab({ id: tab.id, windowId: tab.windowId, title: tab.title || '', url: tab.url || '' })
        }
      } catch {
        // ignore
      }
    }
    void syncActiveTab()
    const onActivated = (activeInfo) => {
      if (
        ownWindowId != null &&
        Number.isInteger(activeInfo?.windowId) &&
        activeInfo.windowId !== ownWindowId
      ) {
        return
      }
      void syncActiveTab()
    }
    const onUpdated = (_tabId, info, tab) => {
      if (!tab?.active || !(info?.url || info?.title || info?.status === 'complete')) return
      if (ownWindowId == null) {
        void syncActiveTab()
        return
      }
      if (tab.windowId !== ownWindowId) return
      setActiveTab({ id: tab.id, windowId: tab.windowId, title: tab.title || '', url: tab.url || '' })
    }
    Browser.tabs.onActivated?.addListener?.(onActivated)
    Browser.tabs.onUpdated?.addListener?.(onUpdated)
    return () => {
      disposed = true
      Browser.tabs.onActivated?.removeListener?.(onActivated)
      Browser.tabs.onUpdated?.removeListener?.(onUpdated)
    }
  }, [embedded])

  // Clear volatile in-memory placeholder map, counters, and pending prompts on session switch/unmount
  useEffect(() => {
    ephemeralRestoreRef.current.clear()
    redactionCountersRef.current = {}
    if (redactionResolverRef.current) {
      redactionResolverRef.current('cancel')
      redactionResolverRef.current = null
    }
    setPendingRedaction(null)
    setRestoreCount(0)
    setRestoreDisplayEnabled(false)
    return () => {
      ephemeralRestoreRef.current.clear()
      redactionCountersRef.current = {}
      if (redactionResolverRef.current) {
        redactionResolverRef.current('cancel')
        redactionResolverRef.current = null
      }
    }
  }, [sessionId])

  // Switch live to handed-off sessions when Side Panel is already open
  useEffect(() => {
    if (embedded) return undefined
    const storageEvents = Browser.storage?.onChanged || Browser.storage?.local?.onChanged
    if (!storageEvents?.addListener) return undefined
    const onStorage = (changes, area) => {
      if (area && area !== 'local') return
      const next = changes?.pendingSidePanelSession?.newValue
      if (next?.sessionId && next.sessionId !== sessionId) {
        void getSessions()
          .then((list) => {
            setSessions(list)
            return setSessionIdSafe(next.sessionId)
          })
          .catch(() => {})
      }
    }
    storageEvents.addListener(onStorage)
    return () => storageEvents.removeListener(onStorage)
  }, [embedded, sessionId])

  useEffect(() => {
    if ('sessions' in config && config['sessions']) setSessions(config['sessions'])
  }, [config])

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSessionSearch(sessionSearch.trim().toLowerCase())
    }, 200)
    return () => clearTimeout(timer)
  }, [sessionSearch])

  useEffect(() => {
    // eslint-disable-next-line
    ;(async () => {
      if (sessions.length > 0 && sessionId) {
        setCurrentSession((await getSession(sessionId)).session)
      }
    })()
  }, [sessionId])

  const filteredSessions = useMemo(() => {
    if (!debouncedSessionSearch) return sessions
    return sessions.filter((session) => {
      const name = (session.sessionName || '').toLowerCase()
      const aiName = (session.aiName || '').toLowerCase()
      return name.includes(debouncedSessionSearch) || aiName.includes(debouncedSessionSearch)
    })
  }, [debouncedSessionSearch, sessions])

  const toggleSidebar = () => {
    const nextCollapsed = !collapsed
    setCollapsed(nextCollapsed)
    if (!isNarrow) setUserConfig({ independentPanelSidebarCollapsed: nextCollapsed })
  }

  const createNewChat = async () => {
    const { session, currentSessions } = await createSession()
    setSessions(currentSessions)
    await setSessionIdSafe(session.sessionId)
    if (isNarrow) setCollapsed(true)
  }

  const exportConversations = async () => {
    const sessions = await getSessions()
    const blob = new Blob([JSON.stringify(sessions, null, 2)], { type: 'text/json;charset=utf-8' })
    FileSaver.saveAs(blob, 'conversations.json')
  }

  const clearConversations = async () => {
    const sessions = await resetSessions()
    setSessions(sessions)
    await setSessionIdSafe(sessions[0].sessionId)
  }

  const copyConversationAsMarkdown = () => {
    const records = currentSession?.conversationRecords || []
    if (records.length === 0) return
    const lines = []
    if (currentSession?.sourceUrl) {
      lines.push(`> Source: [${currentSession.sourceTitle || currentSession.sourceUrl}](${currentSession.sourceUrl})`, '')
    }
    for (const rec of records) {
      // Export always uses the stored, redacted conversation records (display restore is view-only).
      lines.push(`### User\n\n${rec.question || ''}\n`, `### Assistant\n\n${rec.answer || ''}\n`)
    }
    void copyTextWhenReady(() => lines.join('\n').trim())
      .then(() => {
        setCopiedSessionMd(true)
        setTimeout(() => setCopiedSessionMd(false), 1800)
      })
      .catch(() => {})
  }

  const handleResolveRedaction = (choice) => {
    const resolver = redactionResolverRef.current
    redactionResolverRef.current = null
    setPendingRedaction(null)
    resolver?.(choice)
  }

  const handleBeforeSend = async ({ question, attachments = [], session, isRetry = false }) => {
    const includeContext = !isRetry && Boolean(attachedContext?.markdown)
    const rawCombined = includeContext
      ? formatQuestionWithUntrustedContext(question, attachedContext)
      : question
    const engineSelection = getSelectionString(session)
    const sourceUrl = (includeContext ? attachedContext?.sourceUrl : '') || activeTab?.url || ''
    const sourceTitle = (includeContext ? attachedContext?.sourceTitle : '') || activeTab?.title || ''
    const hostname = (() => {
      try {
        return sourceUrl ? new URL(sourceUrl).hostname : ''
      } catch {
        return ''
      }
    })()
    const check = evaluateOutboundRedaction(rawCombined, {
      config,
      hostname,
      engineSelection,
      conversationRecords: session?.conversationRecords,
      isRetry,
      counters: redactionCountersRef.current,
    })

    const recordReversible = (entries = []) => {
      let added = 0
      for (const entry of entries) {
        if (ephemeralRestoreRef.current.record(entry.placeholder, entry.original, entry.kind)) {
          added += 1
        }
      }
      if (added > 0) setRestoreCount(ephemeralRestoreRef.current.size())
    }

    let finalQuestion = rawCombined
    let displayQuestion = question
    let nextEngine = engineSelection
    let outboundConversationRecords = null
    if (check.action === 'allow') {
      finalQuestion = check.text ?? rawCombined
    } else if (check.action === 'redacted') {
      finalQuestion = check.redactedText
      displayQuestion = includeContext
        ? stripUntrustedContextForDisplay(check.redactedText, question)
        : check.redactedText
      outboundConversationRecords = check.redactedConversationRecords || null
      recordReversible(check.reversibleEntries)
    } else if (check.action === 'switch_local' && check.localFallbackEngine) {
      finalQuestion = rawCombined
      nextEngine = check.localFallbackEngine
      outboundConversationRecords = null
    } else {
      const choice = await new Promise((resolve) => {
        redactionResolverRef.current = resolve
        setPendingRedaction({ check })
      })
      if (choice === 'cancel' || !choice) return { cancel: true }
      if (choice === 'redacted' && (check.redactedText || check.redactedConversationRecords)) {
        finalQuestion = check.redactedText ?? rawCombined
        displayQuestion = includeContext
          ? stripUntrustedContextForDisplay(finalQuestion, question)
          : finalQuestion
        outboundConversationRecords = check.redactedConversationRecords || null
        recordReversible(check.reversibleEntries)
      } else if (choice === 'local' && check.localFallbackEngine) {
        finalQuestion = rawCombined
        nextEngine = check.localFallbackEngine
        outboundConversationRecords = null
      } else if (choice === 'original' && check.action !== 'block' && !check.hasSecrets) {
        finalQuestion = rawCombined
        outboundConversationRecords = null
      } else {
        return { cancel: true }
      }
    }

    if (includeContext && attachedContext) setAttachedContext(null)

    return {
      question: finalQuestion,
      displayQuestion,
      attachments,
      engineSelection: nextEngine,
      outboundConversationRecords,
      sourceUrl,
      sourceTitle,
    }
  }

  const handlePanelDrop = async (e) => {
    if (embedded) return
    const files = Array.from(e.dataTransfer?.files || [])
    const pdfFile = files.find(
      (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || ''),
    )
    if (!pdfFile) return
    e.preventDefault()
    setPdfDropHint('')
    try {
      const buffer = await pdfFile.arrayBuffer()
      const pdf = await extractPdfFromBytes(buffer, { title: pdfFile.name })
      if (!pdf.ok) {
        setPdfDropHint(pdf.message)
        return
      }
      setAttachedContext({
        kind: 'pdf',
        label: `${pdfFile.name} (${pdf.includedPages}/${pdf.totalPages}p)`,
        markdown: pdf.markdown,
        sourceUrl: activeTab?.url || '',
        sourceTitle: pdfFile.name,
        charCount: pdf.charCount,
        truncated: pdf.truncated,
      })
    } catch (error) {
      setPdfDropHint(error?.message || t('Could not parse dropped PDF file'))
    }
  }

  const reopenSavedConversation = async () => {
    try {
      await draftFlushRef.current?.()
      const saved = await getSession(currentSession.sessionId)
      const next = saved.session || saved.currentSessions[0]
      currentStop.current = null
      setSessions(saved.currentSessions)
      setCurrentSession(next)
      setSessionId(next.sessionId)
      lastPersistedSession.current = next
      setSessionSaveError(null)
      setSessionReloadNonce((n) => n + 1)
    } catch (error) {
      setSessionSaveError({ sessionId: currentSession.sessionId, message: error.message })
    }
  }

  const handleTaskSessionSynced = async (syncedSessionId) => {
    try {
      const saved = await getSession(syncedSessionId)
      if (saved?.currentSessions) setSessions(saved.currentSessions)
      if (syncedSessionId === sessionIdRef.current && saved?.session) {
        lastPersistedSession.current = saved.session
        setCurrentSession(saved.session)
        setSessionReloadNonce((n) => n + 1)
      }
    } catch {
      // ignore reload errors
    }
  }

  return (
    <div
      ref={rootRef}
      onDragOver={(e) => {
        if (!embedded && e.dataTransfer?.types?.includes('Files')) e.preventDefault()
      }}
      onDrop={(e) => void handlePanelDrop(e)}
      className={cn(
        embedded ? 'h-full' : 'h-screen',
        'flex bg-background text-foreground overflow-hidden',
      )}
    >
      {/* Sidebar Backdrop (narrow screen) */}
      {isNarrow && !collapsed && (
        <button
          type="button"
          aria-label={t('Close sidebar')}
          className="fixed inset-0 z-40 bg-black/40"
          onClick={() => setCollapsed(true)}
        />
      )}

      {/* Sidebar */}
      <div
        className={cn(
          'flex flex-col border-r border-border bg-card overflow-hidden transition-all duration-300',
          isNarrow ? 'fixed left-0 top-0 bottom-0 z-50 w-60 min-w-[240px] shadow-xl' : 'relative',
          isNarrow
            ? collapsed
              ? '-translate-x-full pointer-events-none'
              : 'translate-x-0'
            : collapsed
            ? 'w-0 min-w-0 opacity-0'
            : 'w-60 min-w-[240px]',
        )}
      >
        {/* Sidebar Header */}
        <div className="p-4 border-b border-border">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-foreground">{t('Chats')}</h2>
            <button
              type="button"
              aria-label={t('Collapse sidebar')}
              title={t('Collapse sidebar')}
              onClick={toggleSidebar}
              className="p-1.5 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={createNewChat}
            className="w-full flex items-center justify-center gap-2 py-2.5 bg-primary text-primary-foreground rounded-lg font-medium text-sm hover:opacity-90 transition-opacity"
          >
            <Plus className="w-4 h-4" />
            {t('New Chat')}
          </button>

          <div className="relative mt-3">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <input
              type="text"
              value={sessionSearch}
              onInput={(e) => setSessionSearch(e.target.value)}
              placeholder={t('Search chats…')}
              className="w-full pl-9 pr-9 py-2 text-sm bg-secondary rounded-lg outline-none focus:ring-2 focus:ring-primary/20 text-foreground placeholder:text-muted-foreground"
            />
            {!!sessionSearch.trim() && (
              <button
                type="button"
                onClick={() => setSessionSearch('')}
                aria-label={t('Clear search')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Session List */}
        <div className="flex-1 overflow-y-auto p-2 scrollbar-thin">
          {filteredSessions.length === 0 ? (
            <div className="p-4 text-sm text-muted-foreground">{t('No matching chats')}</div>
          ) : (
            filteredSessions.map((session) => (
              <div
                key={session.sessionId}
                className={cn(
                  'group flex items-center gap-1 rounded-lg transition-all mb-1 pr-1.5',
                  sessionId === session.sessionId
                    ? 'bg-primary/10 border border-primary/20'
                    : 'hover:bg-secondary border border-transparent',
                )}
              >
                <button
                  type="button"
                  aria-current={sessionId === session.sessionId ? 'true' : undefined}
                  className="flex flex-1 min-w-0 items-center gap-3 p-3 text-left bg-transparent border-0 cursor-pointer"
                  onClick={async () => {
                    await setSessionIdSafe(session.sessionId)
                    if (isNarrow) setCollapsed(true)
                  }}
                >
                  <div
                    className={cn(
                      'w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0',
                      sessionId === session.sessionId ? 'bg-primary/20' : 'bg-secondary',
                    )}
                  >
                    <MessageSquare
                      className={cn(
                        'w-4 h-4',
                        sessionId === session.sessionId ? 'text-primary' : 'text-muted-foreground',
                      )}
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">
                      {session.sessionName || t('New Chat')}
                    </p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {session.conversationRecords?.length || 0} {t('messages')}
                    </p>
                  </div>
                </button>
                <DeleteButton
                  size={14}
                  text={t('Delete')}
                  className={cn(
                    isNarrow
                      ? 'opacity-100'
                      : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100',
                    'transition-opacity shrink-0',
                  )}
                  onConfirm={() =>
                    deleteSession(session.sessionId).then((sessions) => {
                      setSessions(sessions)
                      setSessionIdSafe(sessions[0].sessionId)
                    })
                  }
                />
              </div>
            ))
          )}
        </div>

        {/* Sidebar Footer */}
        <div className="p-4 border-t border-border space-y-2">
          <button
            type="button"
            onClick={exportConversations}
            className="w-full flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground hover:text-foreground hover:bg-secondary rounded-lg transition-colors"
          >
            <Download className="w-4 h-4" />
            {t('Export All')}
          </button>
          <ConfirmButton
            text={t('Clear All')}
            onConfirm={clearConversations}
            className="w-full flex items-center gap-2 px-3 py-2 text-sm text-destructive hover:bg-destructive/10 rounded-lg transition-colors"
            icon={<Trash2 className="w-4 h-4" />}
          />
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-card/50">
          <div className="flex items-center gap-3">
            {collapsed && (
              <button
                type="button"
                aria-label={t('Open sidebar')}
                title={t('Open sidebar')}
                onClick={toggleSidebar}
                className="p-2 rounded-lg hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
              >
                <PanelLeft className="w-5 h-5" />
              </button>
            )}
            <h1 className="text-base font-semibold text-foreground truncate max-w-[40vw]">
              {currentSession?.sessionName || t('ChatGPTBox')}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            {currentSession?.conversationRecords?.length > 0 && (
              <button
                type="button"
                onClick={copyConversationAsMarkdown}
                title={t('Copy conversation as Markdown')}
                aria-label={t('Copy conversation as Markdown')}
                className="p-2 rounded-lg hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
              >
                {copiedSessionMd ? (
                  <Check className="w-4 h-4" style={{ color: 'var(--status-ok, #18794e)' }} />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>
            )}
            <div className="panel-header-theme">
              <ThemeSwitcher
                value={config.themeMode}
                onChange={(value) => setUserConfig({ themeMode: value })}
                showLabels={false}
                size="sm"
              />
            </div>
            {showSettingsButton && (
              <button
                type="button"
                aria-label={t('Settings')}
                onClick={() => {
                  if (onOpenSettings) onOpenSettings()
                  else openUrl(Browser.runtime.getURL('options.html?settings_only=true'))
                }}
                title={t('Settings')}
                className="p-2 rounded-lg hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
              >
                <Settings className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {/* Page-Aware Context, Multi-Tab, URL History & Async Task Inbox */}
        {!embedded && (
          <PageContextBar
            activeTab={activeTab}
            panelWindowId={panelWindowId}
            attachedContext={attachedContext}
            session={currentSession}
            config={config}
            onAttachContext={(ctx) => {
              setPdfDropHint('')
              setAttachedContext(ctx)
            }}
            onClearContext={() => setAttachedContext(null)}
            onSelectSession={(id) => void setSessionIdSafe(id)}
            onTaskSessionSynced={(id) => void handleTaskSessionSynced(id)}
            pendingRedaction={pendingRedaction}
            onResolveRedaction={handleResolveRedaction}
            restoreCount={restoreCount}
            restoreDisplayEnabled={restoreDisplayEnabled}
            onToggleRestoreDisplay={() => setRestoreDisplayEnabled((prev) => !prev)}
          />
        )}
        {pdfDropHint && (
          <div
            role="alert"
            className="px-3 py-1.5 text-xs text-destructive bg-destructive/10 shrink-0 flex items-center justify-between gap-2"
          >
            <span className="min-w-0">{pdfDropHint}</span>
            <button
              type="button"
              aria-label={t('Close')}
              onClick={() => setPdfDropHint('')}
              className="p-0.5 rounded hover:bg-destructive/20 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Chat Content */}
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
          {currentSession?.handedOffTaskId && (
            <div
              role="status"
              className="px-3 py-1.5 text-xs bg-secondary/70 text-muted-foreground border-b border-border shrink-0"
            >
              {t(
                'Background task is still running. This conversation will update automatically when it finishes.',
              )}
            </div>
          )}
          {sessionSaveError && sessionSaveError.sessionId === currentSession?.sessionId && (
            <div role="alert" className="p-3 shrink-0">
              <p>{t(sessionSaveError.message)}</p>
              <button
                type="button"
                className="px-3 py-2 rounded-lg bg-secondary text-secondary-foreground"
                onClick={reopenSavedConversation}
              >
                {t('Reopen saved conversation')}
              </button>
            </div>
          )}
          {currentSession && currentSession.conversationRecords && (
            <div className="flex-1 min-h-0 overflow-hidden">
              <div ref={chatRootRef} className="chatgptbox-container h-full">
                <ConversationCard
                  key={`${currentSession.sessionId}:${sessionReloadNonce}`}
                  session={currentSession}
                  persistedSession={true}
                  disconnectOnUnmount={true}
                  draftFlushRef={draftFlushRef}
                  readOnly={sessionSaveError?.sessionId === currentSession.sessionId}
                  notClampSize={true}
                  pageMode={true}
                  autoFocus={true}
                  enableImagePaste={true}
                  beforeSend={!embedded ? handleBeforeSend : undefined}
                  transformDisplayAnswer={
                    restoreDisplayEnabled
                      ? (text) => ephemeralRestoreRef.current.restoreDisplayText(text)
                      : undefined
                  }
                  draftKey={`independent-draft-${currentSession.sessionId}`}
                  onSaveError={handleSessionSaveError}
                  onUpdate={(_port, session, _items, stop) => {
                    currentStop.current = stop
                    if (lastPersistedSession.current !== session) {
                      lastPersistedSession.current = session
                      updateSession(session)
                        .then((saved) => {
                          setSessions(saved)
                          setSessionSaveError((previous) =>
                            previous?.sessionId === session.sessionId ? null : previous,
                          )
                        })
                        .catch((error) => handleSessionSaveError(error, session))
                      setCurrentSession(session)
                    }
                  }}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default App

App.propTypes = {
  embedded: PropTypes.bool,
  showSettingsButton: PropTypes.bool,
  onOpenSettings: PropTypes.func,
}
