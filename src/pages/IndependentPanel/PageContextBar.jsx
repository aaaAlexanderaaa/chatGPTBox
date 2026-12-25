// Page-aware toolbar strip for Chrome Side Panel / IndependentPanel.
// Provides:
// - Toggleable active-tab context attachment (HTML Markdown / PDF / YouTube / GitHub)
// - Explicit 2-5 multi-tab checkbox picker
// - Local PDF file drop/upload fallback when file:// fetch is blocked
// - Deterministic URL-matched history switcher
// - Background async task inbox (running + completed unread tasks with handoff)
// - Extension-only volatile ephemeral local restore toggle & outbound redaction prompt

import { useEffect, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import Browser from 'webextension-polyfill'
import { useTranslation } from 'react-i18next'
import {
  AlertCircle,
  BookmarkPlus,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  History,
  Layers,
  Loader2,
  Send,
  Share2,
  ShieldAlert,
  Square,
  Upload,
  X,
} from 'lucide-react'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import {
  cancelAssistantTask,
  listAssistantTasks,
  markAssistantTaskRead,
  queryUrlSessions,
  requestAssistantTaskHandoff,
  subscribeAssistantTasks,
} from '../../services/assistant-tasks.mjs'
import { extractPdfFromBytes, extractPdfFromUrl, isPdfUrl } from '../../services/pdf-reader.mjs'
import { MAX_MULTI_TAB_SELECTION, assembleMultiTabMarkdown } from '../../services/tab-context.mjs'
import {
  buildDraftsCallbackUrl,
  buildDraftsReadingCard,
  buildResearchContextPacket,
  buildSourceCandidateEntry,
  canonicalizeUrl,
  isHttpUrl,
  postJsonToConfiguredEndpoint,
  sanitizeOptionalHttpUrl,
} from '../../browser-assistant/personal-exits.mjs'
import { downloadTextFile } from '../../popup/file-transfer.mjs'
import { copyTextWhenReady } from '../../utils/clipboard.mjs'
import { cn } from '../../utils/cn.mjs'

const TASK_STATUS_LABELS = {
  queued: 'Queued',
  preparing: 'Preparing',
  submitted: 'Submitted',
  thinking: 'Thinking',
  streaming: 'Generating',
  completed: 'Completed',
  stopped: 'Stopped',
  incomplete: 'Incomplete',
  failed: 'Failed',
}

export function PageContextBar({
  activeTab,
  panelWindowId = null,
  attachedContext,
  session = null,
  config = null,
  onAttachContext,
  onClearContext,
  onSelectSession,
  onTaskSessionSynced,
  pendingRedaction,
  onResolveRedaction,
  restoreCount = 0,
  restoreDisplayEnabled = false,
  onToggleRestoreDisplay,
}) {
  const { t } = useTranslation()
  const [loadingContext, setLoadingContext] = useState(false)
  const [contextError, setContextError] = useState('')
  const [tabsOpen, setTabsOpen] = useState(false)
  const [openTabs, setOpenTabs] = useState([])
  const [checkedTabIds, setCheckedTabIds] = useState([])
  const [urlSessions, setUrlSessions] = useState([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [exitsOpen, setExitsOpen] = useState(false)
  const [exitToast, setExitToast] = useState(null)
  const [exitBusy, setExitBusy] = useState('')
  const [candidateNote, setCandidateNote] = useState('')
  const [candidateTags, setCandidateTags] = useState('')
  const [tasks, setTasks] = useState([])
  const [showAllTasks, setShowAllTasks] = useState(false)
  const fileInputRef = useRef(null)
  const exitsToggleRef = useRef(null)
  const onTaskSessionSyncedRef = useRef(onTaskSessionSynced)
  onTaskSessionSyncedRef.current = onTaskSessionSynced

  // Track background assistant tasks
  useEffect(() => {
    let active = true
    void listAssistantTasks()
      .then((list) => {
        if (active && Array.isArray(list)) setTasks(list)
      })
      .catch(() => {})
    const unsub = subscribeAssistantTasks((event) => {
      if (!active) return
      if (event.type === 'tasks_snapshot' && Array.isArray(event.tasks)) {
        setTasks(event.tasks)
      } else if (event.type === 'task_update' && event.task?.taskId) {
        setTasks((prev) => {
          const rest = prev.filter((item) => item.taskId !== event.task.taskId)
          return [event.task, ...rest].slice(0, 40)
        })
      } else if (event.type === 'task_packet' && event.taskId) {
        setTasks((prev) =>
          prev.map((item) =>
            item.taskId === event.taskId
              ? { ...item, status: event.status || item.status }
              : item,
          ),
        )
      } else if (event.type === 'task_session_synced' && event.sessionId) {
        onTaskSessionSyncedRef.current?.(event.sessionId, event.task || null)
      }
    })
    return () => {
      active = false
      unsub()
    }
  }, [])

  // Reset source candidate note/tags whenever the active tab URL changes
  useEffect(() => {
    setCandidateNote('')
    setCandidateTags('')
  }, [activeTab?.url])

  // Close the Export / Send popover on Escape
  useEffect(() => {
    if (!exitsOpen) return undefined
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      setExitsOpen(false)
      exitsToggleRef.current?.focus?.()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [exitsOpen])

  // Query URL-matched history whenever active tab URL changes
  useEffect(() => {
    let cancelled = false
    if (!activeTab?.url || !/^https?:\/\//i.test(activeTab.url)) {
      setUrlSessions([])
      return undefined
    }
    void queryUrlSessions(activeTab.url)
      .then((matches) => {
        if (!cancelled) setUrlSessions(Array.isArray(matches) ? matches : [])
      })
      .catch(() => {
        if (!cancelled) setUrlSessions([])
      })
    return () => {
      cancelled = true
    }
  }, [activeTab?.url])

  const loadSingleActiveTab = async () => {
    if (!activeTab?.id) return
    setLoadingContext(true)
    setContextError('')
    try {
      if (isPdfUrl(activeTab.url)) {
        const pdf = await extractPdfFromUrl(activeTab.url, { title: activeTab.title || '' })
        if (!pdf.ok) {
          setContextError(pdf.message)
          return
        }
        onAttachContext({
          kind: 'pdf',
          label: `${activeTab.title || 'PDF'} (${pdf.includedPages}/${pdf.totalPages}p)`,
          markdown: pdf.markdown,
          sourceUrl: activeTab.url,
          sourceTitle: activeTab.title || '',
          charCount: pdf.charCount,
          truncated: pdf.truncated,
        })
        return
      }
      const res = await Browser.runtime.sendMessage({
        type: RuntimeMessage.ExtractTabsContext,
        data: { tabIds: [activeTab.id], maxTotalChars: 30000 },
      })
      const first = res?.tabs?.[0]
      if (!first?.ok) {
        setContextError(first?.error || t('Could not read current page'))
        return
      }
      if (first.needsPdfExtraction) {
        const pdfUrl = first.pdfUrl || first.url || activeTab.url
        const pdf = await extractPdfFromUrl(pdfUrl, {
          title: first.title || activeTab.title || '',
        })
        if (!pdf.ok) {
          setContextError(pdf.message)
          return
        }
        onAttachContext({
          kind: 'pdf',
          label: `${first.title || 'PDF'} (${pdf.includedPages}/${pdf.totalPages}p)`,
          markdown: pdf.markdown,
          sourceUrl: first.url || activeTab.url,
          sourceTitle: first.title || activeTab.title || '',
          charCount: pdf.charCount,
          truncated: pdf.truncated,
        })
        return
      }
      onAttachContext({
        kind: first.kind || 'markdown',
        label: first.title || activeTab.title || activeTab.url,
        markdown: first.markdown,
        sourceUrl: first.url || activeTab.url,
        sourceTitle: first.title || activeTab.title || '',
        charCount: first.charCount || first.markdown.length,
        truncated: Boolean(first.truncated),
      })
    } catch (error) {
      setContextError(error?.message || t('Could not read current page'))
    } finally {
      setLoadingContext(false)
    }
  }

  const openMultiTabPicker = async () => {
    setTabsOpen((prev) => !prev)
    setHistoryOpen(false)
    setExitsOpen(false)
    if (tabsOpen) return
    try {
      const list = await Browser.runtime.sendMessage({
        type: RuntimeMessage.ListOpenTabs,
        data: Number.isInteger(panelWindowId) ? { windowId: panelWindowId } : {},
      })
      const tabs = Array.isArray(list) ? list : []
      setOpenTabs(tabs)
      const liveIds = new Set(tabs.filter((tab) => tab.readable).map((tab) => tab.id))
      setCheckedTabIds((prev) => {
        const kept = prev.filter((id) => liveIds.has(id))
        if (kept.length > 0) return kept
        return activeTab?.id && liveIds.has(activeTab.id) ? [activeTab.id] : []
      })
    } catch (error) {
      setContextError(error?.message || t('Could not list open tabs'))
    }
  }

  const applyMultiTabSelection = async () => {
    if (checkedTabIds.length === 0) return
    setLoadingContext(true)
    setContextError('')
    setTabsOpen(false)
    try {
      const res = await Browser.runtime.sendMessage({
        type: RuntimeMessage.ExtractTabsContext,
        data: { tabIds: checkedTabIds.slice(0, MAX_MULTI_TAB_SELECTION), maxTotalChars: 36000 },
      })
      const rawTabs = Array.isArray(res?.tabs) ? res.tabs : []
      const hydrated = await Promise.all(
        rawTabs.map(async (item) => {
          if (item.ok && item.needsPdfExtraction && (item.pdfUrl || item.url)) {
            const pdf = await extractPdfFromUrl(item.pdfUrl || item.url, {
              title: item.title,
              maxChars: Math.floor(36000 / Math.max(1, rawTabs.length)),
            })
            if (pdf.ok) {
              return {
                ...item,
                needsPdfExtraction: false,
                markdown: pdf.markdown,
                charCount: pdf.charCount,
                truncated: pdf.truncated,
              }
            }
            return { ...item, ok: false, error: pdf.message }
          }
          return item
        }),
      )
      const combined = assembleMultiTabMarkdown(hydrated, { maxTotalChars: 36000 })
      if (!combined.markdown) {
        setContextError(t('None of the selected tabs could be read.'))
        return
      }
      onAttachContext({
        kind: 'multi-tab',
        label: t('{{count}} tabs attached', { count: combined.includedCount }),
        markdown: combined.markdown,
        sourceUrl: activeTab?.url || '',
        sourceTitle: activeTab?.title || '',
        charCount: combined.totalChars,
        skipped: combined.skipped,
      })
    } catch (error) {
      setContextError(error?.message || t('Could not extract selected tabs'))
    } finally {
      setLoadingContext(false)
    }
  }

  const handleLocalPdfFile = async (file) => {
    if (!file) return
    setLoadingContext(true)
    setContextError('')
    try {
      const buffer = await file.arrayBuffer()
      const pdf = await extractPdfFromBytes(buffer, { title: file.name })
      if (!pdf.ok) {
        setContextError(pdf.message)
        return
      }
      onAttachContext({
        kind: 'pdf',
        label: `${file.name} (${pdf.includedPages}/${pdf.totalPages}p)`,
        markdown: pdf.markdown,
        sourceUrl: activeTab?.url || '',
        sourceTitle: file.name,
        charCount: pdf.charCount,
        truncated: pdf.truncated,
      })
    } catch (error) {
      setContextError(error?.message || t('Could not parse PDF file'))
    } finally {
      setLoadingContext(false)
    }
  }

  const runningOrUnreadTasks = tasks.filter(
    (task) =>
      ['queued', 'preparing', 'submitted', 'thinking', 'streaming'].includes(task.status) ||
      task.unread === true,
  )

  const handleOpenTask = async (task) => {
    try {
      await markAssistantTaskRead(task.taskId)
      const handed = await requestAssistantTaskHandoff(task.taskId, { openSidePanel: false })
      if (handed?.sessionId) onSelectSession?.(handed.sessionId)
    } catch {
      // ignore
    }
  }

  const visibleTasks = showAllTasks ? runningOrUnreadTasks : runningOrUnreadTasks.slice(0, 3)
  const pillIsPdf = attachedContext
    ? attachedContext.kind === 'pdf'
    : isPdfUrl(activeTab?.url)
  const pillIsMultiTab = attachedContext?.kind === 'multi-tab'
  const outboundWebhookUrl = sanitizeOptionalHttpUrl(config?.outboundWebhookUrl)
  const sourceInboxWebhookUrl = sanitizeOptionalHttpUrl(config?.sourceInboxWebhookUrl)

  const currentSourceUrl = attachedContext?.sourceUrl || session?.sourceUrl || activeTab?.url || ''
  const currentSourceTitle =
    attachedContext?.sourceTitle || session?.sourceTitle || activeTab?.title || session?.sessionName || ''
  const hasValidCandidateUrl = isHttpUrl(currentSourceUrl)
  const hasExportableContent = Boolean(
    currentSourceUrl || attachedContext?.markdown || session?.conversationRecords?.length > 0,
  )

  const openExitEndpointsSettings = () => {
    const url = Browser.runtime.getURL(
      'options.html?tab=data&settings_only=true#personal-exit-endpoints',
    )
    if (typeof Browser.tabs?.create === 'function') {
      void Browser.tabs.create({ url }).catch(() => {
        window.open?.(url, '_blank', 'noopener')
      })
    } else {
      window.open?.(url, '_blank', 'noopener')
    }
  }

  const showExitFeedback = (kind, message) => {
    setExitToast({ kind, message })
  }

  const handleCopyResearchPacket = async () => {
    if (!hasExportableContent) {
      showExitFeedback('error', t('No active page URL or conversation to export.'))
      return
    }
    try {
      const markdown = buildResearchContextPacket({ session, attachedContext, activeTab })
      await copyTextWhenReady(() => markdown)
      showExitFeedback('ok', t('Research packet copied to clipboard.'))
    } catch (error) {
      showExitFeedback('error', t(error?.message || 'Could not copy to clipboard. Please try again.'))
    }
  }

  const handleDownloadResearchPacket = () => {
    if (!hasExportableContent) {
      showExitFeedback('error', t('No active page URL or conversation to export.'))
      return
    }
    try {
      const markdown = buildResearchContextPacket({ session, attachedContext, activeTab })
      const slug =
        String(currentSourceTitle || 'research-packet')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40) || 'research-packet'
      const stamp = new Date().toISOString().slice(0, 10)
      downloadTextFile(markdown, `${slug}-${stamp}.md`, { type: 'text/markdown;charset=utf-8' })
      showExitFeedback('ok', t('Research packet downloaded.'))
    } catch (error) {
      showExitFeedback('error', error?.message || t('Could not download file.'))
    }
  }

  const handleOpenDraftsCard = async () => {
    if (!hasExportableContent) {
      showExitFeedback('error', t('No active page URL or conversation to export.'))
      return
    }
    const markdown = buildDraftsReadingCard({ session, attachedContext, activeTab })
    const { url, exceedsSafeUrlLength } = buildDraftsCallbackUrl(markdown, {
      tags: ['reading-card'],
    })
    if (exceedsSafeUrlLength) {
      try {
        await copyTextWhenReady(() => markdown)
        showExitFeedback(
          'warn',
          t('Reading card is too long for a drafts:// link — copied to clipboard instead.'),
        )
      } catch (error) {
        showExitFeedback(
          'error',
          t(error?.message || 'Could not copy to clipboard. Please try again.'),
        )
      }
      return
    }
    try {
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.rel = 'noopener'
      anchor.click()
      showExitFeedback('ok', t('Opening reading card in Drafts…'))
    } catch {
      try {
        await copyTextWhenReady(() => markdown)
        showExitFeedback('ok', t('Reading card copied to clipboard.'))
      } catch (error) {
        showExitFeedback(
          'error',
          t(error?.message || 'Could not copy to clipboard. Please try again.'),
        )
      }
    }
  }

  const handleCopyReadingCard = async () => {
    if (!hasExportableContent) {
      showExitFeedback('error', t('No active page URL or conversation to export.'))
      return
    }
    try {
      const markdown = buildDraftsReadingCard({ session, attachedContext, activeTab })
      await copyTextWhenReady(() => markdown)
      showExitFeedback('ok', t('Reading card copied to clipboard.'))
    } catch (error) {
      showExitFeedback('error', t(error?.message || 'Could not copy to clipboard. Please try again.'))
    }
  }

  const handleSendReadingCardWebhook = async () => {
    if (!outboundWebhookUrl) return
    if (!hasExportableContent) {
      showExitFeedback('error', t('No active page URL or conversation to export.'))
      return
    }
    setExitBusy('reading-card')
    try {
      const now = new Date().toISOString()
      const markdown = buildDraftsReadingCard({ session, attachedContext, activeTab, now })
      const res = await postJsonToConfiguredEndpoint(outboundWebhookUrl, {
        type: 'reading_card',
        title: currentSourceTitle || 'Reading Card',
        url: canonicalizeUrl(currentSourceUrl),
        captured_at: now,
        tags: ['reading-card'],
        markdown,
      })
      if (res.ok) {
        showExitFeedback('ok', t('Sent reading card to webhook.'))
      } else {
        showExitFeedback('error', t(res.error || 'Webhook request failed.'))
      }
    } finally {
      setExitBusy('')
    }
  }

  const buildCurrentCandidate = () =>
    buildSourceCandidateEntry({
      url: currentSourceUrl,
      title: currentSourceTitle,
      note: candidateNote,
      tags: candidateTags,
    })

  const handleCopySourceCandidate = async () => {
    if (!hasValidCandidateUrl) {
      showExitFeedback('error', t('Open an http(s) webpage to capture a source candidate.'))
      return
    }
    try {
      const entry = buildCurrentCandidate()
      await copyTextWhenReady(() => entry.toml)
      setCandidateNote('')
      setCandidateTags('')
      showExitFeedback('ok', t('Source candidate TOML copied to clipboard.'))
    } catch (error) {
      showExitFeedback('error', t(error?.message || 'Could not copy to clipboard. Please try again.'))
    }
  }

  const handleSendSourceCandidate = async () => {
    if (!sourceInboxWebhookUrl) return
    if (!hasValidCandidateUrl) {
      showExitFeedback('error', t('Open an http(s) webpage to capture a source candidate.'))
      return
    }
    setExitBusy('source-candidate')
    try {
      const entry = buildCurrentCandidate()
      const res = await postJsonToConfiguredEndpoint(sourceInboxWebhookUrl, {
        type: 'source_candidate',
        ...entry.json,
        toml: entry.toml,
      })
      if (res.ok) {
        setCandidateNote('')
        setCandidateTags('')
        showExitFeedback('ok', t('Sent source candidate to inbox.'))
      } else {
        showExitFeedback('error', t(res.error || 'Webhook request failed.'))
      }
    } finally {
      setExitBusy('')
    }
  }

  return (
    <div className="border-b border-border bg-card/40 px-3 py-2 space-y-2 shrink-0 text-xs">
      {/* Main context pills row */}
      <div className="flex items-center flex-wrap gap-1.5">
        <button
          type="button"
          disabled={!activeTab?.id || loadingContext}
          onClick={() => (attachedContext ? onClearContext() : void loadSingleActiveTab())}
          className={cn(
            'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border transition-colors max-w-[220px]',
            attachedContext
              ? 'bg-primary/15 border-primary/40 text-primary font-medium'
              : 'bg-secondary/70 border-border text-foreground hover:bg-secondary',
          )}
          title={activeTab?.url || t('Attach current page context')}
        >
          {loadingContext ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : pillIsMultiTab ? (
            <Layers className="w-3.5 h-3.5 shrink-0" />
          ) : pillIsPdf ? (
            <FileText className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Globe className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="truncate">
            {attachedContext
              ? `${attachedContext.label} (${attachedContext.charCount})`
              : isPdfUrl(activeTab?.url)
              ? t('Attach PDF')
              : t('Attach page')}
          </span>
          {attachedContext && <X className="w-3 h-3 shrink-0" />}
        </button>

        <button
          type="button"
          aria-expanded={tabsOpen}
          onClick={() => void openMultiTabPicker()}
          className={cn(
            'inline-flex items-center gap-1 px-2 py-1 rounded-full border border-border bg-secondary/70 hover:bg-secondary text-foreground transition-colors',
            tabsOpen && 'border-primary/50 bg-primary/10 text-primary',
          )}
          title={t('Select up to 5 open tabs to compare or summarize')}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>{t('+ Tabs')}</span>
        </button>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-full border border-border bg-secondary/70 hover:bg-secondary text-foreground transition-colors"
          title={t('Read a local PDF file offline')}
        >
          <Upload className="w-3.5 h-3.5" />
          <span>PDF</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void handleLocalPdfFile(file)
            e.target.value = ''
          }}
        />

        {urlSessions.length > 0 && (
          <button
            type="button"
            aria-expanded={historyOpen}
            onClick={() => {
              setHistoryOpen((prev) => !prev)
              setTabsOpen(false)
              setExitsOpen(false)
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-full border border-border bg-secondary/70 hover:bg-secondary text-foreground transition-colors"
          >
            <History className="w-3.5 h-3.5" />
            <span>{t('Page history ({{count}})', { count: urlSessions.length })}</span>
          </button>
        )}

        <button
          ref={exitsToggleRef}
          type="button"
          aria-expanded={exitsOpen}
          aria-label={t('Export / Send')}
          data-exits-toggle="true"
          onClick={() => {
            setExitsOpen((prev) => !prev)
            setTabsOpen(false)
            setHistoryOpen(false)
            setExitToast(null)
          }}
          className={cn(
            'inline-flex items-center gap-1 px-2 py-1 rounded-full border border-border bg-secondary/70 hover:bg-secondary text-foreground transition-colors',
            exitsOpen && 'border-primary/50 bg-primary/10 text-primary',
          )}
          title={t('Export research packet, send reading card, or capture source candidate')}
        >
          <Share2 className="w-3.5 h-3.5" />
          <span>{t('Export / Send')}</span>
        </button>

        {restoreCount > 0 && (
          <button
            type="button"
            aria-pressed={restoreDisplayEnabled}
            onClick={onToggleRestoreDisplay}
            className={cn(
              'inline-flex items-center gap-1 px-2 py-1 rounded-full border transition-colors ml-auto',
              restoreDisplayEnabled
                ? 'bg-primary/15 border-primary/40 text-primary'
                : 'bg-secondary/70 border-border text-muted-foreground hover:text-foreground',
            )}
            title={t(
              'Temporarily display original non-secret placeholders locally in this panel (memory only, never saved)',
            )}
          >
            {restoreDisplayEnabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>
              {restoreDisplayEnabled
                ? t('Showing local originals ({{count}})', { count: restoreCount })
                : t('Restore {{count}} placeholders locally', { count: restoreCount })}
            </span>
          </button>
        )}
      </div>

      {/* Multi-tab selector drawer */}
      {tabsOpen && (
        <div className="rounded-lg border border-border bg-card p-2 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>
              {t('Select up to {{max}} tabs ({{count}} selected)', {
                max: MAX_MULTI_TAB_SELECTION,
                count: checkedTabIds.length,
              })}
            </span>
            <button
              type="button"
              disabled={checkedTabIds.length === 0}
              onClick={() => void applyMultiTabSelection()}
              className="px-2 py-0.5 rounded bg-primary text-primary-foreground font-medium disabled:opacity-40"
            >
              {t('Attach selected')}
            </button>
          </div>
          <div className="max-h-40 overflow-y-auto space-y-1">
            {openTabs.map((tab) => {
              const checked = checkedTabIds.includes(tab.id)
              const disabled =
                !tab.readable || (!checked && checkedTabIds.length >= MAX_MULTI_TAB_SELECTION)
              return (
                <label
                  key={tab.id}
                  className={cn(
                    'flex items-center gap-2 px-1.5 py-1 rounded hover:bg-secondary/60 cursor-pointer',
                    disabled && 'opacity-50 cursor-not-allowed',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => {
                      setCheckedTabIds((prev) =>
                        prev.includes(tab.id)
                          ? prev.filter((id) => id !== tab.id)
                          : [...prev, tab.id].slice(0, MAX_MULTI_TAB_SELECTION),
                      )
                    }}
                  />
                  <span className="truncate flex-1">{tab.title || tab.url}</span>
                  {!tab.readable && (
                    <span className="text-[10px] text-muted-foreground shrink-0">
                      {t('Restricted')}
                    </span>
                  )}
                  {tab.isPdf && (
                    <span className="text-[10px] text-primary shrink-0">PDF</span>
                  )}
                </label>
              )
            })}
          </div>
        </div>
      )}

      {/* URL-matched history drawer */}
      {historyOpen && urlSessions.length > 0 && (
        <div className="rounded-lg border border-border bg-card p-2 space-y-1">
          <div className="text-[11px] text-muted-foreground mb-1">
            {t('Previous conversations on this page')}
          </div>
          {urlSessions.slice(0, 6).map((s) => (
            <button
              key={s.sessionId}
              type="button"
              onClick={() => {
                setHistoryOpen(false)
                onSelectSession?.(s.sessionId)
              }}
              className="w-full text-left px-2 py-1 rounded hover:bg-secondary flex items-center justify-between gap-2"
            >
              <span className="truncate">{s.sessionName || t('Untitled chat')}</span>
              <span className="text-[10px] text-muted-foreground shrink-0">
                {s.conversationRecords?.length || 0} {t('msgs')}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Downstream 3 Zero-Dust Exits popover */}
      {exitsOpen && (
        <div
          role="region"
          aria-label={t('Export / Send')}
          data-exits-popover="true"
          className="rounded-lg border border-border bg-card p-2.5 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-foreground">{t('Export / Send')}</span>
            <button
              type="button"
              aria-label={t('Close')}
              onClick={() => setExitsOpen(false)}
              className="p-0.5 rounded hover:bg-secondary text-muted-foreground hover:text-foreground"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Exit 1: Research Context Packet */}
          <div className="space-y-1.5">
            <div className="space-y-0.5">
              <div className="font-medium text-foreground">{t('Research Packet')}</div>
              <p className="text-[11px] text-muted-foreground leading-snug">
                {t('Markdown with source frontmatter, attached context, and Q&A')}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopyResearchPacket()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-border bg-secondary/70 hover:bg-secondary text-foreground transition-colors"
              >
                <Copy className="w-3 h-3" />
                <span>{t('Copy Markdown')}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadResearchPacket}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-border bg-secondary/70 hover:bg-secondary text-foreground transition-colors"
              >
                <Download className="w-3 h-3" />
                <span>{t('Download .md')}</span>
              </button>
            </div>
          </div>

          {/* Exit 2: Drafts Reading Card */}
          <div className="pt-2 border-t border-border/60 space-y-1.5">
            <div className="space-y-0.5">
              <div className="font-medium text-foreground">{t('Drafts Reading Card')}</div>
              <p className="text-[11px] text-muted-foreground leading-snug">
                {t('Clean reading note with canonical link and key takeaways')}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => void handleOpenDraftsCard()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-border bg-secondary/70 hover:bg-secondary text-foreground transition-colors"
              >
                <ExternalLink className="w-3 h-3" />
                <span>{t('Open in Drafts')}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopyReadingCard()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-border bg-secondary/70 hover:bg-secondary text-foreground transition-colors"
              >
                <Copy className="w-3 h-3" />
                <span>{t('Copy Card')}</span>
              </button>
              {outboundWebhookUrl && (
                <button
                  type="button"
                  disabled={exitBusy === 'reading-card'}
                  onClick={() => void handleSendReadingCardWebhook()}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-primary/40 bg-primary/10 hover:bg-primary/15 text-primary font-medium transition-colors disabled:opacity-50"
                >
                  {exitBusy === 'reading-card' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Send className="w-3 h-3" />
                  )}
                  <span>
                    {exitBusy === 'reading-card' ? t('Sending…') : t('Send to Webhook')}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Exit 3: Source Candidate */}
          <div className="pt-2 border-t border-border/60 space-y-1.5">
            <div className="space-y-0.5">
              <div className="font-medium text-foreground">{t('Source Candidate')}</div>
              <p className="text-[11px] text-muted-foreground leading-snug">
                {t('Canonical link entry for your source inbox')}
              </p>
            </div>
            {!hasValidCandidateUrl && (
              <p className="text-[11px] text-muted-foreground">
                {t('Open an http(s) webpage to capture a source candidate.')}
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <input
                type="text"
                value={candidateNote}
                disabled={!hasValidCandidateUrl}
                onInput={(e) => setCandidateNote(e.currentTarget.value)}
                aria-label={t('Source candidate note')}
                placeholder={t('Optional note or rationale…')}
                className="px-2 py-1 text-[11px] rounded border border-border bg-input text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/30 disabled:opacity-50"
              />
              <input
                type="text"
                value={candidateTags}
                disabled={!hasValidCandidateUrl}
                onInput={(e) => setCandidateTags(e.currentTarget.value)}
                aria-label={t('Source candidate tags')}
                placeholder={t('Tags (comma-separated)')}
                className="px-2 py-1 text-[11px] rounded border border-border bg-input text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/30 disabled:opacity-50"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={!hasValidCandidateUrl}
                onClick={() => void handleCopySourceCandidate()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-border bg-secondary/70 hover:bg-secondary text-foreground transition-colors disabled:opacity-50"
              >
                <BookmarkPlus className="w-3 h-3" />
                <span>{t('Copy TOML')}</span>
              </button>
              {sourceInboxWebhookUrl && (
                <button
                  type="button"
                  disabled={!hasValidCandidateUrl || exitBusy === 'source-candidate'}
                  onClick={() => void handleSendSourceCandidate()}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-primary/40 bg-primary/10 hover:bg-primary/15 text-primary font-medium transition-colors disabled:opacity-50"
                >
                  {exitBusy === 'source-candidate' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Send className="w-3 h-3" />
                  )}
                  <span>
                    {exitBusy === 'source-candidate' ? t('Sending…') : t('Send to Inbox')}
                  </span>
                </button>
              )}
            </div>
          </div>

          {!outboundWebhookUrl && !sourceInboxWebhookUrl && (
            <div className="pt-2 border-t border-border/60">
              <button
                type="button"
                onClick={openExitEndpointsSettings}
                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary hover:underline transition-colors text-left"
              >
                <ExternalLink className="w-3 h-3 shrink-0" />
                <span>{t('Configure exit webhooks in Data, History & Diagnostics')}</span>
              </button>
            </div>
          )}

          {exitToast && (
            <div
              role={exitToast.kind === 'error' ? 'alert' : 'status'}
              className={cn(
                'text-[11px] rounded px-2 py-1 border',
                exitToast.kind === 'error'
                  ? 'text-destructive bg-destructive/10 border-destructive/20'
                  : exitToast.kind === 'warn'
                  ? 'border-border bg-secondary/70 text-foreground'
                  : 'border-border bg-secondary/50 text-foreground',
              )}
              style={
                exitToast.kind === 'warn'
                  ? {
                      color: 'var(--status-warn, #9a4a00)',
                      backgroundColor: 'var(--status-warn-bg, #fff4d6)',
                      borderColor: 'var(--status-warn-border, #e5b75a)',
                    }
                  : exitToast.kind === 'ok'
                  ? {
                      color: 'var(--status-ok, #18794e)',
                      backgroundColor: 'var(--status-ok-bg, #e9f9ee)',
                      borderColor: 'var(--status-ok-border, #a6e3bb)',
                    }
                  : undefined
              }
            >
              {exitToast.message}
            </div>
          )}
        </div>
      )}

      {/* Skipped multi-tab warning */}
      {Array.isArray(attachedContext?.skipped) && attachedContext.skipped.length > 0 && (
        <div role="status" className="text-[11px] text-muted-foreground">
          {t('Skipped {{count}} unreadable or over-budget tab(s): {{titles}}', {
            count: attachedContext.skipped.length,
            titles: attachedContext.skipped.map((s) => s.title || s.url).join(', '),
          })}
        </div>
      )}

      {/* Background async tasks inbox */}
      {runningOrUnreadTasks.length > 0 && (
        <div className="space-y-1">
          {visibleTasks.map((task) => {
            const running = ['queued', 'preparing', 'submitted', 'thinking', 'streaming'].includes(
              task.status,
            )
            const failed = ['failed', 'incomplete', 'stopped'].includes(task.status)
            const label = task.functionName || task.displayPrompt || t('Background task')
            return (
              <div
                key={task.taskId}
                className="flex items-center gap-2 px-2 py-1 rounded-md border border-border bg-secondary/60"
              >
                {running ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-primary shrink-0" />
                ) : failed ? (
                  <AlertCircle
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: 'var(--status-danger, #ce2c31)' }}
                  />
                ) : (
                  <CheckCircle2
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: 'var(--status-ok, #18794e)' }}
                  />
                )}
                <button
                  type="button"
                  onClick={() => void handleOpenTask(task)}
                  className="flex-1 text-left truncate hover:underline"
                >
                  {label} · {t(TASK_STATUS_LABELS[task.status] || task.status)}
                </button>
                {running && (
                  <button
                    type="button"
                    aria-label={t('Stop task')}
                    onClick={() => void cancelAssistantTask(task.taskId)}
                    className="p-0.5 rounded hover:bg-destructive/15 text-destructive"
                  >
                    <Square className="w-3 h-3" />
                  </button>
                )}
              </div>
            )
          })}
          {runningOrUnreadTasks.length > 3 && (
            <button
              type="button"
              onClick={() => setShowAllTasks((prev) => !prev)}
              className="text-[11px] text-primary hover:underline px-1"
            >
              {showAllTasks
                ? t('Show fewer tasks')
                : t('+{{count}} more tasks', { count: runningOrUnreadTasks.length - 3 })}
            </button>
          )}
        </div>
      )}

      {/* Inline Outbound Redaction Confirmation */}
      {pendingRedaction && (
        <div
          role="alert"
          className="rounded-lg border p-2.5 space-y-1.5"
          style={{
            borderColor: 'var(--status-warn-border, #e5a93c)',
            background: 'var(--status-warn-bg, #fff4d6)',
          }}
        >
          <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--status-warn, #9a4a00)' }}>
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            <span>
              {t('Sensitive content detected ({{count}} matches)', {
                count: pendingRedaction.check.matches?.length || 0,
              })}
            </span>
          </div>
          {pendingRedaction.check.reason && (
            <p className="text-[11px] text-foreground/80">{pendingRedaction.check.reason}</p>
          )}
          <div className="flex flex-wrap gap-1.5">
            {(pendingRedaction.check.redactedText ||
              pendingRedaction.check.redactedConversationRecords) && (
              <button
                type="button"
                onClick={() => onResolveRedaction('redacted')}
                className="px-2 py-1 rounded bg-primary text-primary-foreground font-medium"
              >
                {t('Send redacted')}
              </button>
            )}
            {pendingRedaction.check.localFallbackEngine && (
              <button
                type="button"
                onClick={() => onResolveRedaction('local')}
                className="px-2 py-1 rounded border border-border bg-card hover:bg-secondary"
              >
                {t('Use local model')}
              </button>
            )}
            {pendingRedaction.check.action !== 'block' && !pendingRedaction.check.hasSecrets && (
              <button
                type="button"
                onClick={() => onResolveRedaction('original')}
                className="px-2 py-1 rounded border border-border bg-card hover:bg-secondary"
              >
                {t('Send original once')}
              </button>
            )}
            <button
              type="button"
              onClick={() => onResolveRedaction('cancel')}
              className="px-2 py-1 rounded border border-border bg-card hover:bg-secondary"
            >
              {t('Cancel')}
            </button>
          </div>
        </div>
      )}

      {contextError && (
        <div role="alert" className="text-[11px] text-destructive flex items-center justify-between gap-2">
          <span>{contextError}</span>
          <button type="button" onClick={() => setContextError('')} aria-label={t('Dismiss')}>
            <X className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  )
}

PageContextBar.propTypes = {
  activeTab: PropTypes.object,
  panelWindowId: PropTypes.number,
  attachedContext: PropTypes.object,
  session: PropTypes.object,
  config: PropTypes.object,
  onAttachContext: PropTypes.func.isRequired,
  onClearContext: PropTypes.func.isRequired,
  onSelectSession: PropTypes.func,
  onTaskSessionSynced: PropTypes.func,
  pendingRedaction: PropTypes.object,
  onResolveRedaction: PropTypes.func,
  restoreCount: PropTypes.number,
  restoreDisplayEnabled: PropTypes.bool,
  onToggleRestoreDisplay: PropTypes.func,
}
