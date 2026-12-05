import { fetchSSE } from '../../../utils/fetch-sse.mjs'
import { buildChatgptWebPageHeaders } from './page-integrity.mjs'
import { extractChatgptWebConversationResult } from './conversation-state.mjs'
import {
  canFollowChatgptWebTurnViaHttpResume,
  pickChatgptWebResumeSseOption,
} from './stream-handoff.mjs'
import { consumeChatgptWebResumeDeltaStream } from './resume-delta.mjs'
import { appendChatgptWebDebugLog, throwIfAborted, waitWithAbort } from './client-debug.mjs'

export async function followStreamHandoffViaResume({
  reason,
  config,
  session,
  pageContext,
  pageFetch,
  turnTraceId,
  controller,
  historyAndTrainingDisabled,
  initialStreamAccumulator,
  state,
  handleMessage,
  responseDiagnostics,
}) {
  if (state.attemptedStreamHandoffResume) return null

  const conversationId = session.conversationId || state.streamHandoff?.conversation_id
  if (
    !canFollowChatgptWebTurnViaHttpResume({
      conversationId,
      conduitToken: state.resumeConduitToken,
      offset: state.initialStreamAuthoritativeDone ? 0 : state.streamEventOffset,
      isTemporaryChat: historyAndTrainingDisabled === true,
    })
  ) {
    return null
  }

  state.attemptedStreamHandoffResume = true
  const followOption = pickChatgptWebResumeSseOption(state.streamHandoff)
  void appendChatgptWebDebugLog(config, 'stream-handoff-follow', {
    reason,
    conversationId,
    followType: followOption?.type || state.streamHandoff?.options?.[0]?.type || 'http_resume',
    topicId: followOption?.topicId || null,
    hasConduitToken: Boolean(state.resumeConduitToken),
    transport: 'resume_sse',
    offset: state.initialStreamAuthoritativeDone ? 0 : state.streamEventOffset,
  })

  const resumeHeaders = buildChatgptWebPageHeaders(pageContext, {
    conduitToken: state.resumeConduitToken,
    turnTraceId,
    apiPath: '/backend-api/f/conversation/resume',
  })

  const result = await consumeChatgptWebResumeDeltaStream({
    url: `${config.customChatGptWebApiUrl}/backend-api/f/conversation/resume`,
    headers: resumeHeaders,
    body: {
      conversation_id: conversationId,
      offset: state.initialStreamAuthoritativeDone ? 0 : state.streamEventOffset,
    },
    signal: controller.signal,
    fetchSSE: (resource, options) => fetchSSE(resource, { ...options, fetchImpl: pageFetch }),
    // A reconnect continues the same delta sequence. A completed handoff
    // starts a fresh stream at offset 0 and needs a fresh decoder.
    accumulator: state.initialStreamAuthoritativeDone ? undefined : initialStreamAccumulator,
    onMessageSnapshot(snapshot) {
      handleMessage(snapshot)
    },
    onDecodedEvent(snapshot) {
      responseDiagnostics.observe(snapshot)
    },
    onHandoff(nextHandoff) {
      state.streamHandoff = nextHandoff
    },
  })

  void appendChatgptWebDebugLog(config, 'stream-handoff-resume-complete', {
    reason,
    conversationId,
    authoritativeDone: result.authoritativeDone,
    completed: result.completed,
    eventCount: result.eventCount,
    messageId: result.bestMessage?.id || null,
    status: result.bestMessage?.status || null,
    answerLength: result.bestMessage?.textLength || 0,
  })
  return result
}

export async function fetchConversationResultSnapshot({
  config,
  session,
  pageContext,
  pageFetch,
  signal,
}) {
  throwIfAborted(signal)
  const detailPath =
    pageContext.profile === 'codex-webview'
      ? `/backend-api/conversations/${encodeURIComponent(
          session.conversationId,
        )}?num_turns=10&include_has_versions=true`
      : `/backend-api/conversation/${encodeURIComponent(session.conversationId)}`
  const response = await pageFetch(`${config.customChatGptWebApiUrl}${detailPath}`, {
    method: 'GET',
    signal,
    credentials: 'include',
    headers: pageContext.baseHeaders,
  })

  if (!response.ok) {
    const errorText = await response.text().catch(() => '')
    let errorPayload = null
    try {
      errorPayload = errorText ? JSON.parse(errorText) : null
    } catch {
      errorPayload = null
    }

    const errorMessage =
      errorPayload?.detail?.message ||
      errorPayload?.message ||
      errorText ||
      `Failed to fetch ChatGPT conversation ${response.status} ${response.statusText}`

    const error = new Error(errorMessage)
    error.chatgptWebConversationFetchStatus = response.status
    error.chatgptWebConversationFetchCode =
      errorPayload?.detail?.code || errorPayload?.code || null
    error.chatgptWebConversationFetchRaw = errorText || null
    throw error
  }

  return response.json()
}

export async function pollConversationResult({
  reason,
  maxAttempts = Number.POSITIVE_INFINITY,
  config,
  session,
  pageContext,
  pageFetch,
  controller,
  isExtendedThinkingRequest,
  conversationPollTimeoutMs,
  conversationPollIntervalMs,
  conversationNotFoundGraceMs,
  state,
  withRichContent,
  emitSessionUpdate,
  emitIntermediateAnswerSnapshot,
}) {
  const startedAt = Date.now()
  let attempts = 0
  let lastObservedSignature = ''
  let consecutiveFinalPolls = 0
  const requiredConsecutiveFinal = isExtendedThinkingRequest ? 2 : 1

  while (Date.now() - startedAt < conversationPollTimeoutMs) {
    attempts += 1
    let snapshot
    try {
      snapshot = await fetchConversationResultSnapshot({
        config,
        session,
        pageContext,
        pageFetch,
        signal: controller.signal,
      })
    } catch (error) {
      const isConversationNotFound =
        error?.chatgptWebConversationFetchStatus === 404 &&
        error?.chatgptWebConversationFetchCode === 'conversation_not_found'

      if (isConversationNotFound && Date.now() - startedAt < conversationNotFoundGraceMs) {
        void appendChatgptWebDebugLog(config, 'conversation-poll-not-found', {
          reason,
          attempts,
          conversationId: session.conversationId || null,
          retrying: true,
          graceSeconds: Math.round(conversationNotFoundGraceMs / 1000),
          intervalSeconds: Math.round(conversationPollIntervalMs / 1000),
          error: error?.message || String(error),
        })
        await waitWithAbort(conversationPollIntervalMs, controller.signal)
        continue
      }
      throw error
    }
    const result = extractChatgptWebConversationResult(snapshot, {
      userMessageId: session.messageId,
      assistantMessageId: state.lastAssistantMessageId,
    })

    if (result?.messageId) {
      state.lastAssistantMessageId = result.messageId
      session.parentMessageId = result.continuationMessageId || result.messageId
      emitSessionUpdate()
    }
    if (result?.status) {
      state.lastAssistantStatus = result.status
    }
    if (typeof result?.text === 'string' && result.text) {
      const nextAnswer = withRichContent(result.text)
      state.answerIsGenui = result.isGenui === true
      state.answerRendering = result.rendering || null
      if (nextAnswer !== state.answer) {
        state.answer = nextAnswer
        emitIntermediateAnswerSnapshot({
          source: 'conversation_poll',
          channel: result.channel,
          pending: result.pending === true,
        })
      }
    }

    const signature = `${result?.messageId || ''}:${result?.status || ''}:${
      result?.text?.length || 0
    }`
    if (signature !== lastObservedSignature) {
      lastObservedSignature = signature
      void appendChatgptWebDebugLog(config, 'conversation-poll-progress', {
        reason,
        attempts,
        conversationId: session.conversationId || null,
        defaultModel: snapshot?.default_model_slug || null,
        messageId: result?.messageId || null,
        status: result?.status || null,
        answerLength: result?.text?.length || 0,
      })
    }

    if (result?.isFinal && !result.pending && result.text) {
      consecutiveFinalPolls += 1
      if (consecutiveFinalPolls >= requiredConsecutiveFinal) {
        void appendChatgptWebDebugLog(config, 'conversation-poll-complete', {
          reason,
          attempts,
          conversationId: session.conversationId || null,
          defaultModel: snapshot?.default_model_slug || null,
          messageId: result.messageId || null,
          status: result.status || null,
          pending: result.pending === true,
          asyncStatus: result.asyncStatus ?? null,
          answerLength: result.text.length,
          consecutiveFinalPolls,
        })
        return
      }
    } else {
      consecutiveFinalPolls = 0
    }

    if (attempts >= maxAttempts) {
      const error = new Error('ChatGPT conversation is still pending after one recovery check')
      error.code = 'CHATGPT_WEB_RECOVERY_PENDING'
      error.retryable = false
      throw error
    }

    await waitWithAbort(conversationPollIntervalMs, controller.signal)
  }

  throw new Error(
    `Timed out after ${Math.round(
      conversationPollTimeoutMs / 1000,
    )} seconds waiting for ChatGPT conversation result`,
  )
}
