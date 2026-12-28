import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import PropTypes from 'prop-types'
import Browser from 'webextension-polyfill'
import InputBox from '../InputBox'
import { isMobile } from '../../utils'
import { Search } from 'lucide-react'
import { useClampWindowSize } from '../../hooks/use-clamp-window-size'
import { visibleApiModesForConfig } from '../../config/engine-options.mjs'
import {
  engineSelectionLabel,
  getSelectionString,
  isUsingChatgptWebEngine as isUsingChatgptWebModel,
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
} from '../../services/clients/chatgpt-web/thread-state.mjs'
import {
  deleteGrokWebSessionSnapshot,
  restoreGrokWebSessionOnto,
} from '../../services/clients/grok-web/thread-state.mjs'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import { ConversationItemData } from './conversation-item.mjs'
import { CardHeader } from './CardHeader.jsx'
import { ConversationTimeline } from './ConversationTimeline.jsx'
import {
  applyBeforeSendDecision,
  useCardScroll,
  useChatgptWebSnapshotSync,
} from './useCardScrollAndDraft.mjs'
import { useCardPortTransport } from './useCardPortTransport.mjs'

function ConversationCard(props) {
  const { t } = useTranslation()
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
  const [completeDraggable, setCompleteDraggable] = useState(false)
  const [apiModes, setApiModes] = useState([])
  const [engineMemoryNote, setEngineMemoryNote] = useState('')

  const config = useConfig()

  const {
    port,
    postMessage,
    sentInitialQuestion,
    initialDispatchGeneration,
    clearingConversation,
    activeRequestToken,
    resetStreamThrottleRef,
  } = useCardPortTransport({
    question: props.question,
    readOnly: props.readOnly,
    persistedSession: props.persistedSession,
    closeable: props.closeable,
    onClose: props.onClose,
    disconnectOnUnmount: props.disconnectOnUnmount,
    dispatchInbound,
    setSession,
    setIsReady,
  })

  const {
    bodyRef,
    showJumpToBottom,
    handleBodyScroll,
    handleBodyWheel,
    jumpToBottomSmooth,
    scrollToBottomInstant,
  } = useCardScroll({
    conversationItemData,
    lockWhenAnswer: config.lockWhenAnswer,
  })

  useChatgptWebSnapshotSync({
    session,
    setSession,
    draggable: props.draggable,
    pageMode: props.pageMode,
  })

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
    setCompleteDraggable(!isMobile())
  }, [])

  useEffect(() => {
    if (props.onUpdate)
      props.onUpdate(port, session, conversationItemData, () => postMessage({ stop: true }))
  }, [port, session, conversationItemData])

  useEffect(() => {
    // Restore any saved ChatGPT Web state before the first request so a remount
    // continues the same conversation instead of silently starting over.
    if (
      !props.question ||
      !triggered ||
      props.readOnly ||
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
      let prepared = {
        finalQuestion: props.question,
        displayQuestion: props.question,
        finalAttachments: Array.isArray(baseSession.attachments) ? baseSession.attachments : [],
        targetSession: baseSession,
        outboundConversationRecords: null,
      }
      if (typeof props.beforeSend === 'function') {
        const decision = await props.beforeSend({
          question: props.question,
          attachments: prepared.finalAttachments,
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
        prepared = applyBeforeSendDecision(baseSession, decision, {
          question: props.question,
          attachments: prepared.finalAttachments,
          t,
        })
      }
      const newSession = {
        ...prepared.targetSession,
        question: prepared.finalQuestion,
        ...(prepared.displayQuestion !== prepared.finalQuestion
          ? { displayQuestion: prepared.displayQuestion }
          : {}),
        attachments: prepared.finalAttachments,
        outboundConversationRecords: prepared.outboundConversationRecords,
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
    session.apiMode,
    session.modelName,
  ])

  const getRetryFn = (s) => {
    const runRetry = buildRetry(s, postMessage)
    if (typeof props.beforeSend !== 'function') return runRetry
    return async () => {
      const baseAttachments = Array.isArray(s.attachments) ? s.attachments : []
      const decision = await props.beforeSend({
        question: s.question || '',
        attachments: baseAttachments,
        session: s,
        isRetry: true,
      })
      if (!decision || decision.cancel) return false
      const prepared = applyBeforeSendDecision(s, decision, {
        question: s.question,
        attachments: baseAttachments,
        t,
      })
      const nextSession = {
        ...prepared.targetSession,
        question: prepared.finalQuestion,
        ...(typeof decision.displayQuestion === 'string'
          ? { displayQuestion: prepared.displayQuestion }
          : {}),
        ...(Array.isArray(decision.attachments) ? { attachments: prepared.finalAttachments } : {}),
        outboundConversationRecords: prepared.outboundConversationRecords,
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
    else setEngineMemoryNote(t('History lives in this window and is re-sent'))
    setTimeout(() => setEngineMemoryNote(''), 6000)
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

  const handleFollowUpSubmit = async (question, submittedAttachments = []) => {
    let prepared = {
      finalQuestion: question,
      displayQuestion: question,
      finalAttachments: submittedAttachments,
      targetSession: session,
      outboundConversationRecords: null,
    }
    if (typeof props.beforeSend === 'function') {
      const decision = await props.beforeSend({
        question,
        attachments: submittedAttachments,
        session,
      })
      if (!decision || decision.cancel) return false
      prepared = applyBeforeSendDecision(session, decision, {
        question,
        attachments: submittedAttachments,
        t,
        applySource: true,
      })
    }
    const newQuestion = new ConversationItemData('question', prepared.displayQuestion)
    const newAnswer = new ConversationItemData(
      'answer',
      `<p class="gpt-loading">${t('Waiting for response...')}</p>`,
      false,
      true,
    )
    setConversationItemData([...conversationItemData, newQuestion, newAnswer])
    setIsReady(false)

    const newSession = {
      ...prepared.targetSession,
      chatgptWebImagePointers: null,
      outboundConversationRecords: prepared.outboundConversationRecords,
      question: prepared.finalQuestion,
      displayQuestion: prepared.displayQuestion,
      attachments: prepared.finalAttachments,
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
    scrollToBottomInstant()
    return true
  }

  return (
    <div className="gpt-inner">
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
        beforeSend={props.beforeSend}
      />
      <hr />
      {props.topBanner}
      <ConversationTimeline
        bodyRef={bodyRef}
        conversationItemData={conversationItemData}
        sessionAiName={session.aiName}
        isReady={isReady}
        retryFn={retryFn}
        renderAnswer={props.renderAnswer}
        transformDisplayAnswer={props.transformDisplayAnswer}
        notClampSize={props.notClampSize}
        draggable={props.draggable}
        windowHeight={windowSize[1]}
        showJumpToBottom={showJumpToBottom}
        onScroll={handleBodyScroll}
        onWheel={handleBodyWheel}
        onJumpToBottom={jumpToBottomSmooth}
      />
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
          <InputBox
            readOnly={props.readOnly}
            draftFlushRef={props.draftFlushRef}
            draftKey={props.draftKey}
            autoFocus={props.autoFocus ?? Boolean(props.pageMode)}
            enableImagePaste={props.enableImagePaste ?? Boolean(props.pageMode)}
            stopLabel="Stop"
            enabled={isReady}
            postMessage={postMessage}
            onSubmit={handleFollowUpSubmit}
          />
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
