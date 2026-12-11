import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import Browser from 'webextension-polyfill'
import InputBox from '../InputBox'
import ConversationItem from '../ConversationItem'
import { isFirefox, isMobile } from '../../utils'
import { Search, ArrowDown } from 'lucide-react'
import { useClampWindowSize } from '../../hooks/use-clamp-window-size'
import { getUserConfig } from '../../config/storage.mjs'
import { visibleApiModesForConfig } from '../../config/engine-options.mjs'
import {
  engineSelectionLabel,
  getSelectionString,
  isUsingChatgptWebEngine as isUsingChatgptWebModel,
  isUsingDshEngine as isUsingDshHarnessModel,
  isUsingGrokWebEngine as isUsingGrokWebModel,
  isUsingGeminiWebEngine as isUsingGeminiWebModel,
} from '../../config/engine-selection.mjs'
import { useTranslation } from 'react-i18next'
import { useConfig } from '../../hooks/use-config.mjs'
import { useConversationRuntime } from '../../hooks/useConversationRuntime.mjs'
import { createSession, updateSession } from '../../services/local-session.mjs'
import { v4 as uuidv4 } from 'uuid'
import { clearSessionConversation, switchSessionEngine } from '../../services/session-binding.mjs'
import {
  deleteChatgptWebSessionSnapshot,
  restoreChatgptWebSessionSnapshot,
  saveChatgptWebSessionSnapshot,
} from '../../services/clients/chatgpt-web/thread-state.mjs'
import {
  deleteGrokWebSessionSnapshot,
  restoreGrokWebSessionOnto,
  saveGrokWebSessionSnapshot,
} from '../../services/clients/grok-web/thread-state.mjs'
import { CONVERSATION_CHAT_PORT, RuntimeMessage } from '../../protocol/messages.mjs'
import { decisionsAfterRespond } from './dsh-decision-state.mjs'
import { ConversationItemData } from './conversation-item.mjs'
import { CardHeader } from './CardHeader.jsx'
import { DshDecisionCard, DshWorkspacePicker } from './DshDecisionCard.jsx'

const STREAM_FLUSH_MS = 64

function monotonicNow() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

function isThrottleableStreamPacket(msg) {
  return Boolean(
    msg &&
      typeof msg === 'object' &&
      typeof msg.answer === 'string' &&
      !msg.done &&
      !msg.error &&
      !msg.session &&
      !msg.accepted &&
      !msg.started &&
      !msg.preparing &&
      !Object.prototype.hasOwnProperty.call(msg, 'finalContent') &&
      !Object.prototype.hasOwnProperty.call(msg, 'outcome') &&
      !('dshStatus' in msg) &&
      !('dshDecision' in msg) &&
      !('dshSessionId' in msg),
  )
}

const STATUS_BANNER_STYLE = {
  margin: '4px 15px 0',
  padding: '6px 10px',
  borderRadius: '8px',
  fontSize: '12px',
  lineHeight: '1.45',
  background: 'var(--secondary, #f6f8fb)',
  border: '1px solid var(--border, #d7e0ea)',
  color: 'var(--muted-foreground, #5b6470)',
}

function ConversationCard(props) {
  const { t } = useTranslation()
  const [port, setPort] = useState(() => Browser.runtime.connect({ name: CONVERSATION_CHAT_PORT }))
  const [triggered, setTriggered] = useState(!props.waitForTrigger)
  const {
    state: runtimeState,
    setSession,
    actions: runtimeActions,
  } = useConversationRuntime({
    initialSession: props.session,
    t,
    hasInitialQuestion: !!props.question,
  })
  const session = runtimeState.session
  const isReady = runtimeState.isReady
  const setIsReady = runtimeActions.setIsReady
  const conversationItemData = runtimeState.items
  const setConversationItemData = runtimeActions.setItems
  const dispatchInbound = runtimeActions.dispatchInbound
  const buildRetry = runtimeActions.buildRetry
  const windowSize = useClampWindowSize([750, 1500], [250, 1100])
  const bodyRef = useRef(null)
  const userScrolledUpRef = useRef(false)
  const [showJumpToBottom, setShowJumpToBottom] = useState(false)
  const [completeDraggable, setCompleteDraggable] = useState(false)
  const [apiModes, setApiModes] = useState([])
  const [dshDecisions, setDshDecisions] = useState([])
  const [dshWorkspaces, setDshWorkspaces] = useState(null)
  const [workspaceReload, setWorkspaceReload] = useState(0)
  const sentInitialQuestion = useRef(null)
  const initialDispatchGeneration = useRef(0)
  const pendingAdmission = useRef(null)
  const clearingConversation = useRef(false)
  const activeRequestToken = useRef(null)
  const resetStreamThrottleRef = useRef(null)
  const flushPendingStreamRef = useRef(null)
  const onCloseRef = useRef(props.onClose)
  const disconnectOnUnmountRef = useRef(props.disconnectOnUnmount)
  const reconnectAttemptsRef = useRef(0)
  const lastDisconnectAtRef = useRef(0)
  onCloseRef.current = props.onClose
  disconnectOnUnmountRef.current = props.disconnectOnUnmount
  const [dshStatus, setDshStatus] = useState('')
  const [engineMemoryNote, setEngineMemoryNote] = useState('')

  const config = useConfig()

  const needsDshWorkspace =
    isUsingDshHarnessModel(session) &&
    ((!session.dshSessionId && !session.dshWorkspaceId) ||
      (session.dshEndpoint && session.dshEndpoint !== config.dshEndpoint))

  useEffect(() => {
    if (!needsDshWorkspace) return
    let disposed = false
    setDshWorkspaces(null)
    Browser.runtime
      .sendMessage({ type: RuntimeMessage.DshModuleWorkspaces })
      .then((value) => {
        if (!disposed) setDshWorkspaces(value || { error: 'No workspace response' })
      })
      .catch((error) => {
        if (!disposed) setDshWorkspaces({ error: error.message })
      })
    return () => {
      disposed = true
    }
  }, [needsDshWorkspace, workspaceReload, config.dshEndpoint])

  useLayoutEffect(() => {
    if (session.conversationRecords.length === 0) {
      if (props.question && triggered)
        setConversationItemData([
          new ConversationItemData(
            'answer',
            `<p class="gpt-loading">${t(`Waiting for response...`)}</p>`,
            false,
            true,
          ),
        ])
    } else {
      const ret = []
      for (const record of session.conversationRecords) {
        ret.push(new ConversationItemData('question', record.question, true))
        ret.push(new ConversationItemData('answer', record.answer, true))
      }
      setConversationItemData(ret)
    }
  }, [])

  useEffect(() => {
    setCompleteDraggable(!isFirefox() && !isMobile())
  }, [])

  useEffect(() => {
    let cancelled = false

    if (!session?.sessionId || (!isUsingGrokWebModel(session) && !isUsingChatgptWebModel(session)))
      return () => {}
    if (isUsingGrokWebModel(session)) {
      if (session.conversationId && session.previousResponseID) return () => {}
    } else if (session.conversationId || session.parentMessageId || session.wsRequestId) {
      return () => {}
    }

    const restore = isUsingGrokWebModel(session)
      ? restoreGrokWebSessionOnto(session)
      : restoreChatgptWebSessionSnapshot(session)
    void restore
      .then((restoredSession) => {
        if (cancelled || !restoredSession || restoredSession === session) return
        if (
          restoredSession.conversationId === session.conversationId &&
          restoredSession.parentMessageId === session.parentMessageId &&
          restoredSession.messageId === session.messageId &&
          restoredSession.wsRequestId === session.wsRequestId &&
          restoredSession.previousResponseID === session.previousResponseID
        ) {
          return
        }

        setSession((prev) => {
          if (
            !prev ||
            prev.sessionId !== restoredSession.sessionId ||
            prev.remoteBindingGeneration !== restoredSession.remoteBindingGeneration
          )
            return prev
          return { ...prev, ...restoredSession }
        })
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [session?.sessionId, session?.remoteBindingGeneration, session?.modelName])

  useEffect(() => {
    if (!session?.sessionId) return
    if (isUsingGrokWebModel(session)) {
      if (!session.conversationId || !session.previousResponseID) return
      void saveGrokWebSessionSnapshot(session).catch(() => {})
      return
    }
    if (
      !isUsingChatgptWebModel(session) ||
      (!session.conversationId && !session.parentMessageId && !session.wsRequestId)
    )
      return
    void saveChatgptWebSessionSnapshot(session, {
      source: props.pageMode
        ? 'independent-panel'
        : props.draggable
        ? 'floating-toolbar'
        : 'conversation-card',
    }).catch(() => {})
  }, [
    props.draggable,
    props.pageMode,
    session?.sessionId,
    session?.conversationId,
    session?.parentMessageId,
    session?.messageId,
    session?.wsRequestId,
    session?.previousResponseID,
    session?.modelName,
    session?.question,
  ])

  useEffect(() => {
    if (props.onUpdate)
      props.onUpdate(port, session, needsDshWorkspace ? [] : conversationItemData, () =>
        postMessage({ stop: true }),
      )
  }, [port, session, conversationItemData, needsDshWorkspace])

  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const { offsetHeight, scrollHeight, scrollTop } = el
    const distanceFromBottom = scrollHeight - scrollTop - offsetHeight
    if (!userScrolledUpRef.current && config.lockWhenAnswer) {
      el.scrollTo({
        top: scrollHeight,
        behavior: 'instant',
      })
    } else if (distanceFromBottom > 48) {
      setShowJumpToBottom(true)
    }
  }, [conversationItemData])

  const handleBodyScroll = () => {
    const el = bodyRef.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.offsetHeight
    if (distance <= 24) {
      userScrolledUpRef.current = false
      setShowJumpToBottom(false)
    } else if (distance > 48) {
      userScrolledUpRef.current = true
      setShowJumpToBottom(true)
    }
  }

  const handleBodyWheel = (e) => {
    if (e.deltaY < 0) {
      userScrolledUpRef.current = true
      const el = bodyRef.current
      if (el && el.scrollHeight - el.scrollTop - el.offsetHeight > 24) {
        setShowJumpToBottom(true)
      }
    }
  }

  const jumpToBottomSmooth = () => {
    userScrolledUpRef.current = false
    setShowJumpToBottom(false)
    bodyRef.current?.scrollTo({
      top: bodyRef.current.scrollHeight,
      behavior: 'smooth',
    })
  }

  useEffect(() => {
    // Restore any saved ChatGPT Web state before the first request so a remount
    // continues the same conversation instead of silently starting over.
    if (
      !props.question ||
      !triggered ||
      props.readOnly ||
      needsDshWorkspace ||
      sentInitialQuestion.current === props.question
    )
      return

    let cancelled = false
    const dispatchGeneration = initialDispatchGeneration.current
    setIsReady(false)
    ;(async () => {
      const restoredSession = await (isUsingGrokWebModel(session)
        ? restoreGrokWebSessionOnto(session)
        : isUsingChatgptWebModel(session)
        ? restoreChatgptWebSessionSnapshot(session)
        : Promise.resolve(session)
      ).catch(() => session)
      if (cancelled || dispatchGeneration !== initialDispatchGeneration.current) return
      const baseSession =
        restoredSession && typeof restoredSession === 'object' ? restoredSession : session
      let finalQuestion = props.question
      let displayQuestion = props.question
      let finalAttachments = Array.isArray(baseSession.attachments) ? baseSession.attachments : []
      let targetSession = baseSession
      let outboundConversationRecords = null
      if (typeof props.beforeSend === 'function') {
        const decision = await props.beforeSend({
          question: props.question,
          attachments: finalAttachments,
          session: baseSession,
          isInitial: true,
        })
        if (cancelled || dispatchGeneration !== initialDispatchGeneration.current) return
        if (!decision || decision.cancel) {
          sentInitialQuestion.current = props.question
          if (decision?.reason) {
            dispatchInbound({ error: decision.reason })
          } else {
            setConversationItemData([])
            setIsReady(true)
          }
          return
        }
        if (typeof decision.question === 'string') finalQuestion = decision.question
        if (typeof decision.displayQuestion === 'string') displayQuestion = decision.displayQuestion
        if (Array.isArray(decision.attachments)) finalAttachments = decision.attachments
        if (Array.isArray(decision.outboundConversationRecords)) {
          outboundConversationRecords = decision.outboundConversationRecords
        }
        if (
          decision.engineSelection &&
          decision.engineSelection !== getSelectionString(baseSession)
        ) {
          targetSession = {
            ...switchSessionEngine(baseSession, decision.engineSelection),
            aiName: engineSelectionLabel(decision.engineSelection, t),
          }
        }
      }
      const newSession = {
        ...targetSession,
        question: finalQuestion,
        ...(displayQuestion !== finalQuestion ? { displayQuestion } : {}),
        attachments: finalAttachments,
        outboundConversationRecords,
        isRetry: false,
        retryReplacement: null,
        updatedAt: new Date().toISOString(),
      }
      setSession(newSession)
      sentInitialQuestion.current = props.question
      await postMessage({ session: newSession })
    })().catch((error) => dispatchInbound({ error: error.message || String(error) }))

    return () => {
      cancelled = true
    }
  }, [
    props.question,
    port,
    props.persistedSession,
    triggered,
    session.dshWorkspaceId,
    needsDshWorkspace,
    session.modelName,
    session.remoteBindingGeneration,
    props.readOnly,
  ])

  useLayoutEffect(() => {
    const selected = getSelectionString(session)
    setApiModes(visibleApiModesForConfig(config, selected))
  }, [
    config.l1Providers,
    config.chatgptWebEnabled,
    config.chatgptWebEnabledModels,
    config.chatgptWebAccountModels,
    config.grokWebEnabled,
    config.grokWebEnabledModels,
    config.grokWebAccountModels,
    config.geminiWebEnabled,
    config.geminiWebReady,
    config.dshModuleEnabled,
    session.apiMode,
    session.modelName,
  ])

  const postMessage = async ({ session, stop }) => {
    if (stop) {
      const requestToken = activeRequestToken.current
      pendingAdmission.current?.finish(false)
      initialDispatchGeneration.current += 1
      sentInitialQuestion.current = props.question
      setDshStatus('')
      setDshDecisions([])
      port.postMessage({ stop: true, ...(requestToken ? { requestToken } : {}) })
      return true
    }
    if (!session) return false
    if (clearingConversation.current) return false
    pendingAdmission.current?.finish(false)
    resetStreamThrottleRef.current?.()
    const requestToken = uuidv4()
    activeRequestToken.current = requestToken
    dispatchInbound({ preparing: true })
    if (props.readOnly) {
      dispatchInbound({ error: 'Reopen saved conversation' })
      return false
    }
    if (
      session &&
      isUsingDshHarnessModel(session) &&
      !session.dshSessionId &&
      !session.dshWorkspaceId
    ) {
      dispatchInbound({ error: 'Choose a DeepSeek Harness workspace before starting.' })
      return false
    }
    return new Promise((resolve) => {
      const finish = (accepted) => {
        port.onMessage.removeListener(onMessage)
        port.onDisconnect.removeListener(onDisconnect)
        if (pendingAdmission.current?.requestToken === requestToken) pendingAdmission.current = null
        resolve(accepted)
      }
      const onMessage = (message) => {
        if (message.requestToken !== requestToken) return
        if (message.started === true) finish(true)
        else if (message.error || message.done === true) finish(false)
      }
      const onDisconnect = () => {
        finish(false)
        dispatchInbound({
          error:
            'The connection closed before completion could be confirmed. Keep the question and inspect the original conversation before retrying.',
        })
      }
      pendingAdmission.current = { requestToken, finish }
      port.onMessage.addListener(onMessage)
      port.onDisconnect.addListener(onDisconnect)
      try {
        port.postMessage({
          session,
          ...(props.persistedSession ? { localSession: true } : {}),
          requestToken,
        })
      } catch (error) {
        finish(false)
        dispatchInbound({ error: error.message || String(error) })
      }
    })
  }

  useEffect(() => {
    let disposed = false
    let reconnectTimer = null

    const portListener = () => {
      if (disposed) return
      // Flush any latest buffered streaming chunk before clearing the token and
      // marking the turn failed on unexpected disconnect (e.g. MV3 worker restart).
      flushPendingStreamRef.current?.()
      resetStreamThrottleRef.current?.()
      initialDispatchGeneration.current += 1
      activeRequestToken.current = null
      pendingAdmission.current?.finish(false)
      dispatchInbound({
        error:
          'The connection closed before completion could be confirmed. Keep the question and inspect the original conversation before retrying.',
      })
      const now = Date.now()
      if (now - lastDisconnectAtRef.current > 5000) {
        reconnectAttemptsRef.current = 0
      }
      lastDisconnectAtRef.current = now
      const attempt = reconnectAttemptsRef.current
      reconnectAttemptsRef.current = attempt + 1
      const tryReconnect = () => {
        if (disposed) return
        if (typeof Browser.runtime?.connect !== 'function') return
        try {
          setPort(Browser.runtime.connect({ name: CONVERSATION_CHAT_PORT }))
        } catch {
          // Extension context invalidated or runtime unavailable; stop reconnecting.
        }
      }
      if (attempt === 0) {
        tryReconnect()
      } else if (attempt < 5) {
        const delay = Math.min(500 * 2 ** (attempt - 1), 8000)
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null
          tryReconnect()
        }, delay)
      }
      setIsReady(true)
    }

    port.onDisconnect.addListener(portListener)
    return () => {
      disposed = true
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      pendingAdmission.current?.finish(false)
      port.onDisconnect.removeListener(portListener)
      if (disconnectOnUnmountRef.current) port.disconnect()
    }
  }, [port])

  useEffect(() => {
    if (!props.closeable) return () => {}
    let disposed = false
    const closeChatsMessageListener = (message) => {
      if (disposed) return
      if (message.type === RuntimeMessage.CloseChats) {
        disposed = true
        port.disconnect()
        Browser.runtime.onMessage.removeListener(closeChatsMessageListener)
        window.removeEventListener('keydown', closeChatsEscListener)
        if (onCloseRef.current) onCloseRef.current()
      }
    }
    const closeChatsEscListener = async (e) => {
      if (e.key === 'Escape' && (await getUserConfig()).allowEscToCloseAll) {
        if (disposed) return
        closeChatsMessageListener({ type: RuntimeMessage.CloseChats })
      }
    }

    Browser.runtime.onMessage.addListener(closeChatsMessageListener)
    window.addEventListener('keydown', closeChatsEscListener)
    return () => {
      disposed = true
      Browser.runtime.onMessage.removeListener(closeChatsMessageListener)
      window.removeEventListener('keydown', closeChatsEscListener)
    }
  }, [port, props.closeable])

  useEffect(() => {
    let pendingStreamMsg = null
    let streamTimer = null
    let lastStreamDispatchAt = -Infinity

    const resetStreamThrottle = () => {
      if (streamTimer !== null) {
        clearTimeout(streamTimer)
        streamTimer = null
      }
      pendingStreamMsg = null
      lastStreamDispatchAt = -Infinity
    }
    resetStreamThrottleRef.current = resetStreamThrottle

    const flushPendingStream = () => {
      if (streamTimer !== null) {
        clearTimeout(streamTimer)
        streamTimer = null
      }
      if (!pendingStreamMsg) return
      const next = pendingStreamMsg
      pendingStreamMsg = null
      const activeToken = activeRequestToken.current
      if (next?.requestToken && next.requestToken !== activeToken) return
      if (activeToken && !next?.requestToken) return
      lastStreamDispatchAt = monotonicNow()
      dispatchInbound(next)
    }
    flushPendingStreamRef.current = flushPendingStream

    const listener = (msg) => {
      reconnectAttemptsRef.current = 0
      const activeToken = activeRequestToken.current
      if (msg?.requestToken && msg.requestToken !== activeToken) return
      if (activeToken && !msg?.requestToken) return
      if (isThrottleableStreamPacket(msg)) {
        const now = monotonicNow()
        const elapsed = now - lastStreamDispatchAt
        if (streamTimer === null && elapsed >= STREAM_FLUSH_MS) {
          lastStreamDispatchAt = now
          dispatchInbound(msg)
        } else {
          pendingStreamMsg = msg
          if (streamTimer === null) {
            const delay = Math.min(STREAM_FLUSH_MS, Math.max(0, STREAM_FLUSH_MS - elapsed))
            streamTimer = setTimeout(flushPendingStream, delay)
          }
        }
        return
      }
      flushPendingStream()
      if (msg && typeof msg === 'object' && 'dshStatus' in msg) {
        setDshStatus(msg.dshStatus?.text || '')
      }
      if (msg && typeof msg === 'object' && 'dshDecision' in msg) {
        const decision = msg.dshDecision
        setDshDecisions((prev) => {
          const key = `${decision.kind}:${decision.approvalId ?? decision.rpcId}`
          const next = prev.filter(
            (item) => `${item.kind}:${item.approvalId ?? item.rpcId}` !== key,
          )
          if (decision.status === 'pending') next.push(decision)
          return next
        })
        return
      }
      if (msg && typeof msg === 'object' && 'dshSessionId' in msg) {
        setSession((prev) =>
          prev && prev.dshSessionId !== msg.dshSessionId
            ? { ...prev, dshSessionId: msg.dshSessionId }
            : prev,
        )
        return
      }
      dispatchInbound(msg)
    }
    port.onMessage.addListener(listener)
    return () => {
      resetStreamThrottle()
      if (resetStreamThrottleRef.current === resetStreamThrottle) {
        resetStreamThrottleRef.current = null
      }
      if (flushPendingStreamRef.current === flushPendingStream) {
        flushPendingStreamRef.current = null
      }
      port.onMessage.removeListener(listener)
    }
  }, [port, dispatchInbound, setSession])

  const getRetryFn = (s) => {
    const runRetry = buildRetry(s, postMessage)
    if (typeof props.beforeSend !== 'function') return runRetry
    return async () => {
      const decision = await props.beforeSend({
        question: s.question || '',
        attachments: Array.isArray(s.attachments) ? s.attachments : [],
        session: s,
        isRetry: true,
      })
      if (!decision || decision.cancel) return false
      let targetSession = s
      if (decision.engineSelection && decision.engineSelection !== getSelectionString(s)) {
        targetSession = {
          ...switchSessionEngine(s, decision.engineSelection),
          aiName: engineSelectionLabel(decision.engineSelection, t),
        }
      }
      const nextSession = {
        ...targetSession,
        question: typeof decision.question === 'string' ? decision.question : targetSession.question,
        ...(typeof decision.displayQuestion === 'string'
          ? { displayQuestion: decision.displayQuestion }
          : {}),
        ...(Array.isArray(decision.attachments) ? { attachments: decision.attachments } : {}),
        outboundConversationRecords: Array.isArray(decision.outboundConversationRecords)
          ? decision.outboundConversationRecords
          : null,
      }
      return buildRetry(nextSession, postMessage)()
    }
  }

  const retryFn = useMemo(
    () => (props.readOnly || isUsingGeminiWebModel(session) ? null : getRetryFn(session)),
    [
      session,
      props.readOnly,
      props.persistedSession,
      props.question,
      props.beforeSend,
      port,
      buildRetry,
    ],
  )

  const showMemoryNote = (nextModelName) => {
    if (isUsingChatgptWebModel({ modelName: nextModelName }))
      setEngineMemoryNote(t('ChatGPT Web keeps the conversation server-side'))
    else if (isUsingGrokWebModel({ modelName: nextModelName }))
      setEngineMemoryNote(t('Grok Web keeps the conversation server-side'))
    else if (isUsingGeminiWebModel({ modelName: nextModelName }))
      setEngineMemoryNote(
        t(
          'Gemini keeps the conversation on its website. Follow-ups require its original dedicated tab.',
        ),
      )
    else if (isUsingDshHarnessModel({ modelName: nextModelName }))
      setEngineMemoryNote(t('The agent keeps the conversation engine-side'))
    else setEngineMemoryNote(t('History lives in this window and is re-sent'))
    setTimeout(() => setEngineMemoryNote(''), 6000)
  }

  const respondDshDecision = (decision, outcome) => {
    void (async () => {
      let receipt
      try {
        receipt = await Browser.runtime.sendMessage({
          type: RuntimeMessage.DshModuleRespond,
          data:
            decision.kind === 'question'
              ? {
                  kind: 'question',
                  rpcId: decision.rpcId,
                  sessionId: decision.sessionId,
                  answers: outcome,
                }
              : {
                  kind: 'approval',
                  rpcId: decision.rpcId,
                  sessionId: decision.sessionId,
                  approvalId: decision.approvalId,
                  outcome,
                },
        })
      } catch {
        receipt = { accepted: false }
      }
      setDshDecisions((prev) => decisionsAfterRespond(prev, decision, receipt))
    })()
  }

  const applyModelSelection = useCallback(
    ({ modelName }) => {
      if (!isReady || props.readOnly) return
      const newSession = {
        ...switchSessionEngine(session, modelName),
        aiName: engineSelectionLabel(modelName, t),
      }
      showMemoryNote(modelName)
      if (
        config.autoRegenAfterSwitchModel &&
        conversationItemData.length > 0 &&
        !isUsingGeminiWebModel(newSession)
      ) {
        setSession(newSession)
        void getRetryFn(newSession)()
      } else setSession(newSession)
    },
    [
      config.autoRegenAfterSwitchModel,
      isReady,
      props.readOnly,
      props.persistedSession,
      props.question,
      port,
      buildRetry,
      config.customModelName,
      conversationItemData.length,
      session,
      t,
    ],
  )

  const handleClearConversation = async () => {
    if (clearingConversation.current) return
    clearingConversation.current = true
    try {
      await postMessage({ stop: true })
      resetStreamThrottleRef.current?.()
      const newSession = clearSessionConversation(session)
      if (props.persistedSession) await updateSession(newSession)
      activeRequestToken.current = null
      resetStreamThrottleRef.current?.()
      if (isUsingChatgptWebModel(session) && session.conversationId) {
        Browser.runtime
          .sendMessage({
            type: RuntimeMessage.DeleteConversation,
            data: { conversationId: session.conversationId },
          })
          .catch(() => {})
      }
      let cleanupFailed = false
      await deleteChatgptWebSessionSnapshot(session.sessionId).catch(() => {
        cleanupFailed = true
      })
      await deleteGrokWebSessionSnapshot(session.sessionId).catch(() => {
        cleanupFailed = true
      })
      setConversationItemData(
        cleanupFailed
          ? [
              new ConversationItemData(
                'error',
                t(
                  'Conversation cleared, but saved provider state could not be removed. Clear again to retry cleanup.',
                ),
                true,
              ),
            ]
          : [],
      )
      setSession(newSession)
    } catch (error) {
      props.onSaveError?.(error, session)
      setConversationItemData((items) => [
        ...items,
        new ConversationItemData('error', error.message || String(error), true),
      ])
    } finally {
      clearingConversation.current = false
      setIsReady(true)
    }
  }

  const handleStoreToPanel = () => {
    const newSession = {
      ...session,
      sessionName: new Date().toLocaleString(),
      autoClean: false,
      sessionId: uuidv4(),
    }
    setSession(newSession)
    createSession(newSession).then(() =>
      Browser.runtime.sendMessage({
        type: RuntimeMessage.OpenUrl,
        data: {
          url: Browser.runtime.getURL('IndependentPanel.html') + '?from=store',
        },
      }),
    )
  }

  return (
    <div className="gpt-inner">
      {needsDshWorkspace && (
        <DshWorkspacePicker
          dshWorkspaces={dshWorkspaces}
          onSelectWorkspace={(workspaceId, endpoint) => {
            setSession((previous) => ({
              ...previous,
              dshSessionId: null,
              dshWorkspaceId: workspaceId,
              dshEndpoint: endpoint,
            }))
          }}
          onReload={() => setWorkspaceReload((value) => value + 1)}
        />
      )}

      <CardHeader
        config={config}
        session={session}
        apiModes={apiModes}
        isReady={isReady}
        readOnly={props.readOnly}
        draggable={props.draggable}
        completeDraggable={completeDraggable}
        closeable={props.closeable}
        dockable={props.dockable}
        notClampSize={props.notClampSize}
        pageMode={props.pageMode}
        hasMessages={conversationItemData.length > 0}
        onClose={() => {
          port.disconnect()
          if (props.onClose) props.onClose()
        }}
        onDock={() => {
          if (props.onDock) props.onDock()
        }}
        onSelectModel={applyModelSelection}
        onClearConversation={handleClearConversation}
        onStoreToPanel={handleStoreToPanel}
        onJumpToBottom={jumpToBottomSmooth}
      />
      <hr />
      {props.topBanner}
      <div
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          flexGrow: props.notClampSize || props.draggable ? 1 : 0,
          minHeight: 0,
        }}
      >
        <div
          ref={bodyRef}
          onScroll={handleBodyScroll}
          onWheel={handleBodyWheel}
          className="markdown-body"
          style={
            props.notClampSize || props.draggable
              ? { flexGrow: 1, overflow: 'auto' }
              : {
                  maxHeight: windowSize[1] * 0.55 + 'px',
                  resize: 'vertical',
                  overflow: 'auto',
                }
          }
        >
        {(needsDshWorkspace && !session.conversationRecords.length ? [] : conversationItemData).map(
          (data, idx) =>
            props.renderAnswer?.(data, idx) || (
              <div key={idx}>
                {data.type === 'answer' && data.outcome && data.outcome !== 'completed' && (
                  <p role="status" style={{ ...STATUS_BANNER_STYLE, margin: '6px 14px 4px' }}>
                    {t(
                      data.outcome === 'stopped'
                        ? 'Stopped waiting. Cancellation was requested; the remote task may still be running. This is partial content.'
                        : 'This response is incomplete. Run again explicitly before applying a result.',
                    )}
                  </p>
                )}
                <ConversationItem
                  content={
                    data.type === 'answer' && typeof props.transformDisplayAnswer === 'function'
                      ? props.transformDisplayAnswer(data.content)
                      : data.content
                  }
                  type={data.type}
                  descName={data.type === 'answer' && session.aiName}
                  onRetry={idx === conversationItemData.length - 1 ? retryFn : null}
                  isStreaming={
                    !isReady &&
                    idx === conversationItemData.length - 1 &&
                    data.type === 'answer' &&
                    !data.done
                  }
                />
              </div>
            ),
        )}
        </div>
        {showJumpToBottom && (
          <div
            style={{
              position: 'absolute',
              left: '50%',
              bottom: '10px',
              transform: 'translateX(-50%)',
              pointerEvents: 'none',
              zIndex: 4,
            }}
          >
            <button
              type="button"
              onClick={jumpToBottomSmooth}
              style={{
                pointerEvents: 'auto',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '4px 10px',
                borderRadius: '999px',
                border: '1px solid var(--border, #d7e0ea)',
                background: 'var(--card, #ffffff)',
                color: 'var(--foreground, #1c2024)',
                boxShadow: '0 4px 12px rgba(15, 23, 42, 0.14)',
                fontSize: '11.5px',
                cursor: 'pointer',
              }}
            >
              <ArrowDown size={12} />
              {t('Jump to bottom')}
            </button>
          </div>
        )}
      </div>
      {props.waitForTrigger && !triggered ? (
        <button
          type="button"
          className="manual-btn"
          style={{
            display: 'flex',
            justifyContent: 'center',
            width: '100%',
            background: 'transparent',
            border: 'none',
            color: 'inherit',
            padding: '12px',
          }}
          onClick={() => {
            setConversationItemData([
              new ConversationItemData(
                'answer',
                `<p class="gpt-loading">${t(`Waiting for response...`)}</p>`,
                false,
                true,
              ),
            ])
            setTriggered(true)
            setIsReady(false)
          }}
        >
          <span className="icon-and-text">
            <Search size={16} /> {t('Ask ChatGPT')}
          </span>
        </button>
      ) : (
        <>
          {engineMemoryNote && (
            <div
              className="gpt-memory-note"
              style={{
                padding: '4px 15px',
                fontSize: '12px',
                color: 'var(--muted-foreground, #666)',
                borderTop: '1px dashed var(--border, #ddd)',
              }}
            >
              ℹ {engineMemoryNote}
            </div>
          )}
          {props.selection && isUsingDshHarnessModel(session) && (
            <div
              className="gpt-context-chip"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                margin: '6px 15px 0',
                padding: '3px 10px',
                fontSize: '12px',
                borderRadius: '999px',
                border: '1px solid var(--border, #ddd)',
                color: 'var(--muted-foreground, #666)',
                width: 'fit-content',
              }}
              title={t('Exactly what will be sent — nothing more')}
            >
              📄 {t('Selection attached')} · {props.selection.length} {t('chars')}
            </div>
          )}
          {dshDecisions.length > 0 && !props.readOnly && (
            <div style={{ padding: '0 15px' }}>
              {dshDecisions.map((decision) => (
                <DshDecisionCard
                  key={`${decision.kind}:${decision.approvalId ?? decision.rpcId}`}
                  decision={decision}
                  onRespond={respondDshDecision}
                  onCancelQuestion={(d) => {
                    void (async () => {
                      let receipt
                      try {
                        receipt = await Browser.runtime.sendMessage({
                          type: RuntimeMessage.DshModuleRespond,
                          data: {
                            kind: 'question-cancel',
                            rpcId: d.rpcId,
                            sessionId: d.sessionId,
                          },
                        })
                      } catch {
                        receipt = { accepted: false }
                      }
                      setDshDecisions((prev) => decisionsAfterRespond(prev, d, receipt))
                    })()
                  }}
                />
              ))}
            </div>
          )}
          {dshStatus && (
            <p role="status" style={STATUS_BANNER_STYLE}>
              {t(dshStatus)}
            </p>
          )}
          {!isReady && isUsingDshHarnessModel(session) && (
            <p role="status" style={STATUS_BANNER_STYLE}>
              {t(
                'Once submitted, Stop cancels the current shared harness session, including work from other clients. Close the window to stop watching only.',
              )}
            </p>
          )}
          {!needsDshWorkspace && (
            <InputBox
              readOnly={props.readOnly}
              draftFlushRef={props.draftFlushRef}
              draftKey={props.draftKey}
              autoFocus={props.autoFocus ?? Boolean(props.pageMode)}
              enableImagePaste={props.enableImagePaste ?? Boolean(props.pageMode)}
              stopLabel={isUsingDshHarnessModel(session) ? 'Stop agent session' : 'Stop'}
              stopPlaceholder={
                isUsingDshHarnessModel(session)
                  ? 'Generating... Enter stops the agent session'
                  : undefined
              }
              enabled={isReady}
              postMessage={postMessage}
              onSubmit={async (question, submittedAttachments = []) => {
                let finalQuestion = question
                let displayQuestion = question
                let finalAttachments = submittedAttachments
                let targetSession = session
                let outboundConversationRecords = null
                if (typeof props.beforeSend === 'function') {
                  const decision = await props.beforeSend({
                    question,
                    attachments: submittedAttachments,
                    session,
                  })
                  if (!decision || decision.cancel) return false
                  if (typeof decision.question === 'string') finalQuestion = decision.question
                  if (typeof decision.displayQuestion === 'string')
                    displayQuestion = decision.displayQuestion
                  if (Array.isArray(decision.attachments)) finalAttachments = decision.attachments
                  if (Array.isArray(decision.outboundConversationRecords)) {
                    outboundConversationRecords = decision.outboundConversationRecords
                  }
                  if (
                    decision.engineSelection &&
                    decision.engineSelection !== getSelectionString(session)
                  ) {
                    targetSession = {
                      ...switchSessionEngine(session, decision.engineSelection),
                      aiName: engineSelectionLabel(decision.engineSelection, t),
                    }
                  }
                  if (decision.sourceUrl && !targetSession.sourceUrl) {
                    targetSession = {
                      ...targetSession,
                      sourceUrl: decision.sourceUrl,
                      sourceTitle: decision.sourceTitle || targetSession.sourceTitle || '',
                    }
                  }
                }
                const newQuestion = new ConversationItemData('question', displayQuestion)
                const newAnswer = new ConversationItemData(
                  'answer',
                  `<p class="gpt-loading">${t('Waiting for response...')}</p>`,
                  false,
                  true,
                )
                setConversationItemData([...conversationItemData, newQuestion, newAnswer])
                setIsReady(false)

                const newSession = {
                  ...targetSession,
                  chatgptWebImagePointers: null,
                  outboundConversationRecords,
                  question: finalQuestion,
                  displayQuestion,
                  attachments: finalAttachments,
                  isRetry: false,
                  retryReplacement: null,
                }
                setSession(newSession)
                try {
                  if ((await postMessage({ session: newSession })) === false) return false
                } catch (e) {
                  dispatchInbound({ error: e.message || String(e) })
                  return false
                }
                userScrolledUpRef.current = false
                setShowJumpToBottom(false)
                bodyRef.current.scrollTo({
                  top: bodyRef.current.scrollHeight,
                  behavior: 'instant',
                })
                return true
              }}
            />
          )}
        </>
      )}
    </div>
  )
}

ConversationCard.propTypes = {
  session: PropTypes.object.isRequired,
  question: PropTypes.string,
  selection: PropTypes.string,
  draftKey: PropTypes.string,
  onUpdate: PropTypes.func,
  onSaveError: PropTypes.func,
  renderAnswer: PropTypes.func,
  disconnectOnUnmount: PropTypes.bool,
  draggable: PropTypes.bool,
  closeable: PropTypes.bool,
  onClose: PropTypes.func,
  dockable: PropTypes.bool,
  onDock: PropTypes.func,
  notClampSize: PropTypes.bool,
  pageMode: PropTypes.bool,
  waitForTrigger: PropTypes.bool,
  readOnly: PropTypes.bool,
  draftFlushRef: PropTypes.shape({ current: PropTypes.any }),
  persistedSession: PropTypes.bool,
  autoFocus: PropTypes.bool,
  enableImagePaste: PropTypes.bool,
  beforeSend: PropTypes.func,
  topBanner: PropTypes.node,
  transformDisplayAnswer: PropTypes.func,
}

export default memo(ConversationCard)
