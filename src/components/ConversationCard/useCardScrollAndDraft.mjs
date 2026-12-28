import { useEffect, useRef, useState } from 'react'
import {
  engineSelectionLabel,
  getSelectionString,
  isUsingChatgptWebEngine as isUsingChatgptWebModel,
  isUsingGrokWebEngine as isUsingGrokWebModel,
} from '../../config/engine-selection.mjs'
import { switchSessionEngine } from '../../services/session-binding.mjs'
import {
  restoreChatgptWebSessionSnapshot,
  saveChatgptWebSessionSnapshot,
} from '../../services/clients/chatgpt-web/thread-state.mjs'
import {
  restoreGrokWebSessionOnto,
  saveGrokWebSessionSnapshot,
} from '../../services/clients/grok-web/thread-state.mjs'

/**
 * Smart auto-scroll & "Jump to bottom" affordance for streaming conversation timelines.
 */
export function useCardScroll({ conversationItemData, lockWhenAnswer }) {
  const bodyRef = useRef(null)
  const userScrolledUpRef = useRef(false)
  const [showJumpToBottom, setShowJumpToBottom] = useState(false)

  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const { offsetHeight, scrollHeight, scrollTop } = el
    const distanceFromBottom = scrollHeight - scrollTop - offsetHeight
    if (!userScrolledUpRef.current && lockWhenAnswer) {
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

  const scrollToBottomInstant = () => {
    userScrolledUpRef.current = false
    setShowJumpToBottom(false)
    bodyRef.current?.scrollTo({
      top: bodyRef.current.scrollHeight,
      behavior: 'instant',
    })
  }

  return {
    bodyRef,
    showJumpToBottom,
    handleBodyScroll,
    handleBodyWheel,
    jumpToBottomSmooth,
    scrollToBottomInstant,
  }
}

/**
 * Restore and persist ChatGPT Web remote-binding snapshots so remounting a
 * ConversationCard continues the same thread instead of starting over.
 */
export function useChatgptWebSnapshotSync({ session, setSession, draggable, pageMode }) {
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
      source: pageMode
        ? 'independent-panel'
        : draggable
        ? 'floating-toolbar'
        : 'conversation-card',
    }).catch(() => {})
  }, [
    draggable,
    pageMode,
    session?.sessionId,
    session?.conversationId,
    session?.parentMessageId,
    session?.messageId,
    session?.wsRequestId,
    session?.previousResponseID,
    session?.modelName,
    session?.question,
  ])
}

/**
 * Normalize a `beforeSend` guard decision into updated session/question/attachment fields.
 */
export function applyBeforeSendDecision(
  baseSession,
  decision,
  { question, attachments = [], t, applySource = false },
) {
  let finalQuestion = question
  let displayQuestion = question
  let finalAttachments = attachments
  let targetSession = baseSession
  let outboundConversationRecords = null

  if (typeof decision.question === 'string') finalQuestion = decision.question
  if (typeof decision.displayQuestion === 'string') displayQuestion = decision.displayQuestion
  if (Array.isArray(decision.attachments)) finalAttachments = decision.attachments
  if (Array.isArray(decision.outboundConversationRecords)) {
    outboundConversationRecords = decision.outboundConversationRecords
  }
  if (decision.engineSelection && decision.engineSelection !== getSelectionString(baseSession)) {
    targetSession = {
      ...switchSessionEngine(baseSession, decision.engineSelection),
      aiName: engineSelectionLabel(decision.engineSelection, t),
    }
  }
  if (applySource && decision.sourceUrl && !targetSession.sourceUrl) {
    targetSession = {
      ...targetSession,
      sourceUrl: decision.sourceUrl,
      sourceTitle: decision.sourceTitle || targetSession.sourceTitle || '',
    }
  }

  return {
    finalQuestion,
    displayQuestion,
    finalAttachments,
    targetSession,
    outboundConversationRecords,
  }
}
