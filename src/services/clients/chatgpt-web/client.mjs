// ChatGPT Web conversation client (SSE / stream-handoff / resume / poll orchestration).

import { fetchSSE } from '../../../utils/fetch-sse.mjs'
import {
  DEFAULT_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
  DEFAULT_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
} from '../../../config/limits.mjs'
import { getUserConfig } from '../../../config/storage.mjs'
import { pushRecord, setAbortController } from '../../apis/shared.mjs'
import { v4 as uuidv4 } from 'uuid'
import { t } from 'i18next'
import { createChatgptWebResponseDiagnostics } from './response-diagnostics.mjs'
import {
  evaluateChatgptWebHealth,
  recordChatgptWebHealthTelemetry,
} from './degradation-telemetry.mjs'
import { getChatgptWebPageIntegrity, buildChatgptWebPageHeaders } from './page-integrity.mjs'
import { createChatgptWebPageTransport } from './page-transport.mjs'
import { requireChatgptProject } from './image-upload.mjs'
import { getModelValue } from '../../../utils/model-name-convert.mjs'
import {
  needsChatgptWebThinkingEffort,
  requiresChatgptWebExtendedThinkingEffort,
} from './thinking.mjs'
import {
  extractChatgptWebMessagePresentation,
  isPendingChatgptWebMessageStatus,
} from './conversation-state.mjs'
import {
  canFollowChatgptWebTurnViaHttpResume,
  extractChatgptWebResumeConversationToken,
  isChatgptWebStreamHandoffEndpoint,
  isChatgptWebStreamHandoff,
  pickChatgptWebResumeSseOption,
  shouldPollChatgptWebConversationAfterStream,
  shouldUseChatgptWebLegacyWebsocketDispatch,
} from './stream-handoff.mjs'
import {
  buildChatgptWebConversationPrepareBody,
  buildChatgptWebConversationRequestBody,
  buildChatgptWebConversationInitBody,
  extractChatgptWebConduitTokenFromHeaders,
} from './request-wire.mjs'
import {
  createChatgptWebResumeDeltaAccumulator,
  isChatgptWebResumeDoneEvent,
  shouldCountChatgptWebResumeOffsetEvent,
} from './resume-delta.mjs'
import {
  appendChatgptWebDebugLog,
  getChatgptWebClientContextualInfo,
  getChatgptWebTimezone,
  safeRawJson,
  sanitizeDebugHeaders,
  sanitizeDebugRequestBody,
  throwIfAborted,
  truncateString,
} from './client-debug.mjs'
import {
  getModels,
  resolveChatgptWebModel,
  resolveThinkingEffortForModel,
} from './client-model-policy.mjs'
import {
  getChatgptWebAccountContext,
  runLegacyWebsocketStream,
  sendWebsocketConversation,
  stopWebsocketConversation,
} from './client-websocket.mjs'
import { followStreamHandoffViaResume, pollConversationResult } from './client-poll-resume.mjs'

export {
  deleteConversation,
  getArkoseToken,
  getChatgptWebModelCatalogs,
  getModels,
  sendMessageFeedback,
  sendModerations,
  setConversationProperty,
} from './client-model-policy.mjs'
export {
  isNeedWebsocket,
  registerWebsocket,
  sendWebsocketConversation,
  stopWebsocketConversation,
} from './client-websocket.mjs'

/**
 * @param {Runtime.Port} port
 * @param {string} question
 * @param {Session} session
 * @param {string} accessToken
 */
export async function generateAnswersWithChatgptWebApi(port, question, session, accessToken) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const dispatch = { started: false, committed: false }
    try {
      return await runChatgptWebRequest(port, question, session, accessToken, dispatch)
    } catch (error) {
      const failure = error && typeof error === 'object' ? error : new Error(String(error))
      if (!dispatch.started) failure.chatgptWebNotDispatched = true
      else if (dispatch.committed) delete failure.chatgptWebNotDispatched
      const canReconnectAfterTokenRotation =
        attempt === 0 &&
        failure.code === 'CHATGPT_WEB_TOKEN_ROTATED' &&
        failure.chatgptWebNotDispatched === true &&
        !dispatch.committed
      if (canReconnectAfterTokenRotation) {
        continue
      }
      throw failure
    } finally {
      dispatch.cleanup?.()
    }
  }
}

async function runChatgptWebRequest(port, question, session, accessToken, dispatch) {
  let pageTransport
  let stopRequest
  const state = {
    resumeConduitToken: '',
    streamHandoff: null,
    attemptedStreamHandoffResume: false,
    streamEventOffset: 0,
    initialStreamAuthoritativeDone: false,
    lastAssistantMessageId: null,
    lastAssistantStatus: '',
    answer: '',
    answerIsGenui: false,
    answerRendering: null,
    generationPrefixAnswer: '',
    generatedImageUrl: '',
    responseMetaLogged: false,
  }
  const { controller, cleanController: removeController } = setAbortController(port, () => {
    if (pageTransport?.native) {
      if (session.conversationId) {
        stopRequest = pageTransport
          .fetch('https://chatgpt.com/backend-api/stop_conversation', {
            method: 'POST',
            headers: state.resumeConduitToken
              ? { 'X-Conduit-Token': state.resumeConduitToken }
              : {},
            body: JSON.stringify({
              conversation_id: session.conversationId,
              exclude_async_types: [],
            }),
          })
          .then((response) => response.text())
          .catch(() => {})
      }
      return
    }
    if (session.wsRequestId)
      stopWebsocketConversation(accessToken, session.conversationId, session.wsRequestId)
  })
  const cleanController = () => {
    if (stopRequest) void stopRequest.finally(() => pageTransport?.close())
    else pageTransport?.close()
    removeController()
  }
  dispatch.cleanup = cleanController
  let lastEmittedSessionSignature = ''

  function markReplayUnsafe(error) {
    if (error?.chatgptWebNotDispatched === true && !dispatch.committed) return error
    if (
      (dispatch.started ||
        dispatch.committed ||
        session.conversationId ||
        state.lastAssistantMessageId) &&
      error &&
      typeof error === 'object'
    ) {
      error.chatgptWebRequestReplayUnsafe = true
      error.code = error.code || 'CHATGPT_WEB_AMBIGUOUS_DISPATCH'
      error.retryable = false
    }
    return error
  }

  const config = await getUserConfig()
  let apiPath = config.customChatGptWebApiPath || '/backend-api/f/conversation'
  let pageContext
  try {
    pageContext = await getChatgptWebPageIntegrity({
      signal: controller.signal,
      apiUrl: config.customChatGptWebApiUrl,
      apiPath,
      binding: {
        salt: session.engineAccountSalt,
        expectedFingerprint: session.engineAccountFingerprint,
      },
    })
    throwIfAborted(controller.signal)
  } catch (error) {
    cleanController()
    throw error
  }
  if (pageContext.profile === 'codex-webview') apiPath = '/backend-api/f/conversation'
  if (pageContext.accountFingerprint)
    session.engineAccountFingerprint = pageContext.accountFingerprint
  const usesStreamHandoffEndpoint = isChatgptWebStreamHandoffEndpoint(apiPath)
  pageTransport = createChatgptWebPageTransport(pageContext)
  const pageFetch = pageTransport.fetch
  const [models, accountContext] = await Promise.all([
    session.chatgptWebModelSlugOverride
      ? undefined
      : getModels(
          accessToken,
          pageContext.transport === 'native'
            ? { fetch: pageFetch, signal: controller.signal }
            : undefined,
        ).catch(() => undefined),
    usesStreamHandoffEndpoint
      ? { sharedWebsocket: false }
      : getChatgptWebAccountContext(accessToken).catch(() => ({ sharedWebsocket: false })),
  ])
  if (controller.signal.aborted) {
    cleanController()
    throwIfAborted(controller.signal)
  }
  let useWebsocket = accountContext?.sharedWebsocket === true
  console.debug('models', models)
  let usedModel
  let modelDecision
  let selectedModel
  if (session.chatgptWebModelSlugOverride) {
    usedModel = session.chatgptWebModelSlugOverride
    selectedModel = usedModel
    modelDecision = { model: usedModel, selectionReason: 'api_server_override', catalogHit: null }
  } else {
    selectedModel = getModelValue(session)
    modelDecision = resolveChatgptWebModel({
      selectedModel,
      availableModels: models,
    })
    usedModel = modelDecision.model
  }
  const thinkingEffort = resolveThinkingEffortForModel(
    usedModel,
    config,
    session.chatgptWebThinkingEffortOverride,
  )
  const isExtendedThinkingRequest =
    requiresChatgptWebExtendedThinkingEffort(usedModel) ||
    thinkingEffort === 'extended' ||
    thinkingEffort === 'xhigh' ||
    thinkingEffort === 'max'
  const useDispatchOnlyConversationObserver = shouldUseChatgptWebLegacyWebsocketDispatch({
    useWebsocket,
    isExtendedThinkingRequest,
    apiPath,
  })
  if (!useDispatchOnlyConversationObserver) {
    useWebsocket = false
  }
  void appendChatgptWebDebugLog(config, 'model-resolution', {
    selectedModel,
    usedModel,
    selectionReason: modelDecision.selectionReason,
    catalogHit: modelDecision.catalogHit,
    thinkingEffort: thinkingEffort || null,
    useDispatchOnlyConversationObserver,
    usesStreamHandoffEndpoint,
    availableModelCount: Array.isArray(models) ? models.length : 0,
    availableModels: Array.isArray(models) ? models : [],
  })
  console.debug('usedModel', usedModel)
  const url = `${config.customChatGptWebApiUrl}${apiPath}`

  session.messageId ||= uuidv4()
  session.wsRequestId ||= uuidv4()
  if (session.parentMessageId == null && pageContext.profile !== 'codex-webview') {
    session.parentMessageId = 'client-created-root'
  }
  const timezone = getChatgptWebTimezone()
  const historyAndTrainingDisabled =
    typeof session.chatgptWebHistoryDisabledOverride === 'boolean'
      ? session.chatgptWebHistoryDisabledOverride
      : config.disableWebModeHistory
  if (session.chatgptWebProjectId) {
    try {
      await requireChatgptProject(
        (path) =>
          pageFetch(`${config.customChatGptWebApiUrl}/backend-api${path}`, {
            signal: controller.signal,
            credentials: 'include',
            headers: buildChatgptWebPageHeaders(pageContext, {
              apiPath: `/backend-api${path}`,
              accept: 'application/json',
            }),
          }),
        session.chatgptWebProjectId,
      )
    } catch (error) {
      error.chatgptWebNotDispatched = true
      cleanController()
      throw error
    }
  }
  const requestBody = buildChatgptWebConversationRequestBody({
    profile: pageContext.profile,
    images: session.chatgptWebImagePointers || [],
    projectId: session.chatgptWebProjectId || null,
    question,
    messageId: session.messageId,
    parentMessageId: session.parentMessageId,
    model: usedModel,
    thinkingEffort,
    conversationId: session.conversationId || undefined,
    timezone,
    timezoneOffsetMin: new Date().getTimezoneOffset(),
    clientContextualInfo: getChatgptWebClientContextualInfo(),
    historyAndTrainingDisabled: historyAndTrainingDisabled === true,
    websocketRequestId: useWebsocket && session.wsRequestId ? session.wsRequestId : null,
  })
  void appendChatgptWebDebugLog(config, 'thinking-effort', {
    model: usedModel,
    selectedModel,
    configuredThinkingEffort: config?.chatgptWebThinkingEffort || null,
    appliedThinkingEffort: thinkingEffort || null,
    includedInRequestBody: Object.prototype.hasOwnProperty.call(requestBody, 'thinking_effort'),
  })

  const turnTraceId = uuidv4()

  if (pageContext.profile === 'codex-webview') {
    try {
      const response = await pageFetch(
        `${config.customChatGptWebApiUrl}/backend-api/conversation/init`,
        {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify(buildChatgptWebConversationInitBody(requestBody)),
        },
      )
      if (!response.ok) {
        const error = new Error(`ChatGPT conversation initialization failed (${response.status}).`)
        error.status = response.status
        if (response.status === 401) error.code = 'CHATGPT_WEB_TOKEN_EXPIRED'
        throw error
      }
      await response.json()
    } catch (error) {
      cleanController()
      throw error
    }
  }

  if (usesStreamHandoffEndpoint) {
    const preparePath = '/backend-api/f/conversation/prepare'
    let prepareStatus = null
    try {
      const response = await pageFetch(`${config.customChatGptWebApiUrl}${preparePath}`, {
        method: 'POST',
        signal: controller.signal,
        credentials: 'include',
        headers: buildChatgptWebPageHeaders(pageContext, {
          turnTraceId,
          apiPath: preparePath,
          accept: 'application/json',
        }),
        body: JSON.stringify(
          buildChatgptWebConversationPrepareBody(requestBody, pageContext.profile),
        ),
      })
      prepareStatus = response.status
      if (!response.ok) throw new Error('Conversation prepare failed')
      const payload = await response.json()
      if (typeof payload?.conduit_token !== 'string' || !payload.conduit_token.trim()) {
        throw new Error('Conversation prepare returned no conduit token')
      }
      state.resumeConduitToken = payload.conduit_token.trim()
      requestBody.client_prepare_state = 'success'
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError') {
        cleanController()
        throw error
      }
      requestBody.client_prepare_state = 'failure'
    }
    void appendChatgptWebDebugLog(config, 'conversation-prepare', {
      state: requestBody.client_prepare_state,
      status: prepareStatus,
      hasConduitToken: Boolean(state.resumeConduitToken),
    })
  }

  const initialStreamAccumulator = createChatgptWebResumeDeltaAccumulator()
  const responseDiagnostics = createChatgptWebResponseDiagnostics()

  const options = {
    method: 'POST',
    signal: controller.signal,
    credentials: 'include',
    headers: buildChatgptWebPageHeaders(pageContext, {
      conduitToken: state.resumeConduitToken,
      turnTraceId,
      apiPath,
      integrity: true,
    }),
    body: JSON.stringify(requestBody),
  }
  void appendChatgptWebDebugLog(config, 'wire-request', {
    endpointUrl: url,
    method: options.method,
    headers: sanitizeDebugHeaders(options.headers),
    requestBodyRawJson: safeRawJson(requestBody),
  })
  void appendChatgptWebDebugLog(config, 'request-prepared', {
    requestUrl: url,
    method: options.method,
    model: usedModel,
    selectedModel,
    appliedThinkingEffort: thinkingEffort || null,
    includedThinkingEffort: Object.prototype.hasOwnProperty.call(requestBody, 'thinking_effort'),
    useWebsocket,
    integritySource: 'chatgpt_page_runtime',
    headers: sanitizeDebugHeaders(options.headers),
    body: sanitizeDebugRequestBody(requestBody),
  })

  let lastIncrementalAnswer = ''
  let lastIncrementalSkipSignature = ''
  let finalizationPromise = null
  const conversationPollTimeoutMs =
    Math.max(
      1,
      Number(config.chatgptWebConversationPollTimeoutSeconds) ||
        DEFAULT_CHATGPT_WEB_CONVERSATION_POLL_TIMEOUT_SECONDS,
    ) * 1000
  const conversationPollIntervalMs =
    Math.max(
      1,
      Number(config.chatgptWebConversationPollIntervalSeconds) ||
        DEFAULT_CHATGPT_WEB_CONVERSATION_POLL_INTERVAL_SECONDS,
    ) * 1000
  const conversationNotFoundGraceMs = Math.min(60000, conversationPollTimeoutMs)
  const shouldEmitIncrementalAnswer =
    typeof session.chatgptWebIncrementalOutput === 'boolean'
      ? session.chatgptWebIncrementalOutput
      : !isExtendedThinkingRequest

  function emitSessionUpdate(force = false) {
    const signature = [
      session.conversationId || '',
      session.parentMessageId || '',
      session.messageId || '',
      session.wsRequestId || '',
    ].join(':')

    if (!force && signature === lastEmittedSessionSignature) return
    lastEmittedSessionSignature = signature
    port.postMessage({ session: { ...session }, accepted: true })
  }

  function withRichContent(text) {
    return (
      state.generationPrefixAnswer +
      (state.generatedImageUrl && `\n\n![](${state.generatedImageUrl})\n\n`) +
      text
    )
  }

  function logSkippedIncrementalAnswer(payload = {}) {
    const signature = JSON.stringify(payload)
    if (signature === lastIncrementalSkipSignature) return
    lastIncrementalSkipSignature = signature
    void appendChatgptWebDebugLog(config, 'incremental-answer-skipped', {
      model: usedModel,
      ...payload,
    })
  }

  function emitIntermediateAnswerSnapshot({
    channel = null,
    pending = false,
    source = 'unknown',
  } = {}) {
    if (!state.answer || !shouldEmitIncrementalAnswer) return
    // Each GenUI snapshot closes its HTML tags. Buffer it until finishMessage
    // so the gateway never has to replace content already sent as text deltas.
    if (state.answerIsGenui || state.answerRendering?.format === 'html') return

    const normalizedChannel = typeof channel === 'string' ? channel.trim().toLowerCase() : ''

    if (isExtendedThinkingRequest && normalizedChannel === 'commentary') {
      logSkippedIncrementalAnswer({
        source,
        reason: 'commentary_channel',
        channel: normalizedChannel,
        pending,
        answerLength: state.answer.length,
      })
      return
    }

    if (lastIncrementalAnswer && !state.answer.startsWith(lastIncrementalAnswer)) {
      logSkippedIncrementalAnswer({
        source,
        reason: 'non_monotonic_snapshot',
        channel: normalizedChannel || null,
        pending,
        answerLength: state.answer.length,
        previousAnswerLength: lastIncrementalAnswer.length,
      })
      return
    }

    if (state.answer === lastIncrementalAnswer) return

    lastIncrementalAnswer = state.answer
    port.postMessage({ answer: state.answer, done: false, session: null })
  }

  function shouldPollConversationResult(resumeCompleted = false) {
    return shouldPollChatgptWebConversationAfterStream({
      hasConversationId: Boolean(session.conversationId),
      handoff: state.streamHandoff,
      resumeCompleted,
      modelNeedsPolling:
        needsChatgptWebThinkingEffort(usedModel) ||
        (usesStreamHandoffEndpoint && !state.initialStreamAuthoritativeDone),
    })
  }

  function noteInitialStreamEvent(event) {
    if (isChatgptWebResumeDoneEvent(event)) {
      state.initialStreamAuthoritativeDone = true
      initialStreamAccumulator.markAuthoritativeDone()
      return
    }
    if (shouldCountChatgptWebResumeOffsetEvent(event)) state.streamEventOffset += 1
  }

  async function runPoll(reason) {
    await pollConversationResult({
      reason,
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
    })
  }

  async function finalizeMessage(reason, terminalError = null) {
    if (finalizationPromise) return finalizationPromise

    finalizationPromise = (async () => {
      try {
        if (terminalError?.chatgptWebNotDispatched === true && !dispatch.committed)
          throw terminalError
        let resumeResult = null
        const canHttpResume = canFollowChatgptWebTurnViaHttpResume({
          conversationId: session.conversationId || state.streamHandoff?.conversation_id,
          conduitToken: state.resumeConduitToken,
          offset: state.initialStreamAuthoritativeDone ? 0 : state.streamEventOffset,
          isTemporaryChat: historyAndTrainingDisabled === true,
        })
        if (canHttpResume && (state.streamHandoff || !state.initialStreamAuthoritativeDone)) {
          try {
            resumeResult = await followStreamHandoffViaResume({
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
            })
          } catch (error) {
            if (error?.name === 'AbortError') throw error
            void appendChatgptWebDebugLog(config, 'stream-handoff-follow-failed', {
              reason,
              error: error?.message || String(error),
            })
          }
        }

        if (
          shouldPollConversationResult(
            resumeResult?.completed === true ||
              (state.initialStreamAuthoritativeDone &&
                initialStreamAccumulator.getResult().completed),
          )
        ) {
          void appendChatgptWebDebugLog(config, 'conversation-poll-start', {
            reason,
            conversationId: session.conversationId || null,
            messageId: session.messageId || null,
            lastAssistantMessageId: state.lastAssistantMessageId,
            lastAssistantStatus: state.lastAssistantStatus || null,
            intervalSeconds: Math.round(conversationPollIntervalMs / 1000),
            timeoutSeconds: Math.round(conversationPollTimeoutMs / 1000),
            currentAnswerLength: state.answer.length,
            hadTerminalError: terminalError instanceof Error,
            terminalError: terminalError?.message || null,
            attemptedStreamHandoffResume: state.attemptedStreamHandoffResume,
            resumeAuthoritativeDone: resumeResult?.authoritativeDone === true,
            resumeCompleted: resumeResult?.completed === true,
          })
          await runPoll(reason)
        } else if (state.streamHandoff && !session.conversationId) {
          throw (
            terminalError || new Error('ChatGPT stream handoff did not include a conversation id')
          )
        } else if (terminalError && resumeResult?.completed !== true) {
          throw terminalError
        }

        finishMessage()
      } finally {
        cleanController()
      }
    })()

    return finalizationPromise
  }

  if (useDispatchOnlyConversationObserver) {
    try {
      dispatch.started = true
      const { conversationId, wsRequestId } = await sendWebsocketConversation(accessToken, options)
      dispatch.committed = true
      session.conversationId = conversationId || session.conversationId
      session.wsRequestId = wsRequestId || session.wsRequestId
      void appendChatgptWebDebugLog(config, 'conversation-dispatch-ack', {
        transport: 'dispatch_only_websocket_ack',
        conversationId: session.conversationId || null,
        wsRequestId: session.wsRequestId || null,
        model: usedModel,
      })
      emitSessionUpdate(true)
      await runPoll('dispatch_only_ack')
      finishMessage()
      cleanController()
      return
    } catch (error) {
      cleanController()
      throw markReplayUnsafe(error)
    }
  }

  if (useWebsocket) {
    await runLegacyWebsocketStream({
      accessToken,
      config,
      session,
      options,
      usedModel,
      dispatch,
      handleMessage,
      finalizeMessage,
      emitSessionUpdate,
      markReplayUnsafe,
      isResponseMetaLogged: () => state.responseMetaLogged,
      markResponseMetaLogged: () => {
        state.responseMetaLogged = true
      },
    })
  } else {
    dispatch.started = true
    try {
      await fetchSSE(url, {
        ...options,
        fetchImpl: pageFetch,
        async onResponse(resp) {
          dispatch.committed = true
          const headerToken = extractChatgptWebConduitTokenFromHeaders(resp?.headers)
          if (headerToken) state.resumeConduitToken = headerToken
        },
        onEvent(event) {
          noteInitialStreamEvent(event)
        },
        onMessage(message, event) {
          console.debug('sse message', message)
          if (message.trim() === '[DONE]') return
          if (event?.event === 'ping' || !message) return
          if (event?.event === 'delta_encoding') {
            initialStreamAccumulator.feedEvent('delta_encoding', message)
            return
          }
          if (!state.responseMetaLogged) {
            state.responseMetaLogged = true
            void appendChatgptWebDebugLog(config, 'wire-response-meta', {
              transport: 'sse',
              responseChunkRawJson: truncateString(message, 16000),
            })
          }
          let data
          try {
            data = JSON.parse(message)
          } catch (error) {
            console.debug('json error', error)
            return
          }
          try {
            if (initialStreamAccumulator.feedEvent(event?.event || '', data)) {
              handleMessage(initialStreamAccumulator.getLatestSnapshot())
            } else {
              handleMessage(data)
            }
          } catch (error) {
            throw markReplayUnsafe(error)
          }
        },
        async onStart() {
          dispatch.committed = true
        },
        async onEnd(info) {
          await finalizeMessage(
            'sse_end',
            !info?.aborted && usesStreamHandoffEndpoint && !state.initialStreamAuthoritativeDone
              ? markReplayUnsafe(new Error('No done event received'))
              : null,
          )
        },
        async onError(resp) {
          if (resp instanceof Error) {
            await finalizeMessage('sse_error', markReplayUnsafe(resp))
            return
          }
          const debugErrorText = await resp
            .clone()
            .text()
            .catch(() => '')
          void appendChatgptWebDebugLog(config, 'sse-error', {
            status: resp.status,
            statusText: resp.statusText,
            body: truncateString(debugErrorText, 4000),
          })
          if (resp.status === 403) {
            await finalizeMessage('sse_error', markReplayUnsafe(new Error('CLOUDFLARE')))
            return
          }
          const error = await resp.json().catch(() => ({}))
          const failure = new Error(
            error && (typeof error !== 'object' || Object.keys(error).length > 0)
              ? JSON.stringify(error)
              : `${resp.status} ${resp.statusText}`,
          )
          failure.status = resp.status
          if (resp.status === 401) {
            failure.code = error?.detail?.code || error?.error?.code || 'UNAUTHORIZED'
          }
          await finalizeMessage('sse_error', markReplayUnsafe(failure))
        },
      })
    } catch (error) {
      // reader.read() can reject after bytes have arrived. Recover the turn
      // with /resume; never dispatch the original prompt a second time.
      await finalizeMessage('sse_interrupted', markReplayUnsafe(error))
    }
  }

  function handleMessage(data) {
    if (!data || typeof data !== 'object') return
    responseDiagnostics.observe(data)

    if (data.error) {
      void appendChatgptWebDebugLog(config, 'message-error', {
        model: usedModel,
        error: data.error,
      })
      throw new Error(JSON.stringify(data.error))
    }

    const resumeTokenEvent = extractChatgptWebResumeConversationToken(data)
    if (resumeTokenEvent) {
      state.resumeConduitToken = resumeTokenEvent.token || state.resumeConduitToken
      session.conversationId = resumeTokenEvent.conversationId || session.conversationId
      dispatch.committed = true
      emitSessionUpdate()
      return
    }

    if (isChatgptWebStreamHandoff(data)) {
      state.streamHandoff = data
      if (data.conversation_id) {
        session.conversationId = data.conversation_id
        dispatch.committed = true
      }
      void appendChatgptWebDebugLog(config, 'stream-handoff-received', {
        conversationId: session.conversationId || null,
        turnExchangeId: data.turn_exchange_id || null,
        resumeSseOption: pickChatgptWebResumeSseOption(data),
        hasConduitToken: Boolean(state.resumeConduitToken),
      })
      emitSessionUpdate()
      return
    }

    if (data.conversation_id) {
      session.conversationId = data.conversation_id
      dispatch.committed = true
    }
    if (
      data.message?.metadata?.is_message_fragment ||
      data.message?.metadata?.is_visually_hidden_from_conversation
    )
      return
    if (data.message?.author?.role === 'assistant') {
      state.lastAssistantMessageId = data.message.id || state.lastAssistantMessageId
      if (data.message?.id) {
        session.parentMessageId = data.message.metadata?.continuation_message_id || data.message.id
        dispatch.committed = true
      }
      state.lastAssistantStatus =
        typeof data.message?.status === 'string' ? data.message.status : state.lastAssistantStatus
    }
    if (session.conversationId || session.parentMessageId) {
      emitSessionUpdate()
    }
    if (data.message?.author?.role && data.message.author.role !== 'assistant') return

    const presentation = extractChatgptWebMessagePresentation(data.message)
    const respAns = presentation.text
    const respPart = data.message?.content?.parts?.[0]
    const contentType = data.message?.content?.content_type
    const messageChannel = typeof data.message?.channel === 'string' ? data.message.channel : null
    if (contentType === 'text' && respAns) {
      state.answer = withRichContent(respAns)
      state.answerIsGenui = Boolean(data.message?.metadata?.model_dil_v2)
      state.answerRendering = presentation.rendering || null
    } else if (contentType === 'code' && data.message?.status === 'in_progress') {
      const generationText = '\n\n' + t('Generating...')
      if (state.answer && !state.answer.endsWith(generationText)) {
        state.generationPrefixAnswer = state.answer
      }
      state.answer = state.generationPrefixAnswer + generationText
    } else if (
      contentType === 'multimodal_text' &&
      respPart?.content_type === 'image_asset_pointer'
    ) {
      const imageAsset = respPart?.asset_pointer || ''
      if (imageAsset) {
        pageFetch(
          `${config.customChatGptWebApiUrl}/backend-api/files/${imageAsset.replace(
            'file-service://',
            '',
          )}/download`,
          {
            credentials: 'include',
            headers: pageContext.baseHeaders,
          },
        ).then((r) => r.json().then((json) => (state.generatedImageUrl = json?.download_url)))
      }
    }

    emitIntermediateAnswerSnapshot({
      source: 'transport',
      channel: messageChannel,
      pending: isPendingChatgptWebMessageStatus(data.message?.status),
    })
  }

  function finishMessage() {
    session.chatgptWebResponseDiagnostics = responseDiagnostics.snapshot()
    const integrityTelemetry =
      pageTransport?.getLastIntegrityTelemetry?.() || pageContext?.integrityTelemetry || null
    session.chatgptWebHealth = evaluateChatgptWebHealth({
      requestedModel: usedModel,
      responseDiagnostics: session.chatgptWebResponseDiagnostics,
      integrityTelemetry,
    })
    void recordChatgptWebHealthTelemetry(session.chatgptWebHealth)
    if (state.answerRendering) session.chatgptWebRendering = state.answerRendering
    else delete session.chatgptWebRendering
    void appendChatgptWebDebugLog(config, 'completed', {
      selectedModel,
      model: usedModel,
      selectionReason: modelDecision.selectionReason,
      catalogHit: modelDecision.catalogHit,
      appliedThinkingEffort: thinkingEffort || null,
      conversationId: session.conversationId || null,
      parentMessageId: session.parentMessageId || null,
      answerLength: state.answer.length,
      responseDiagnostics: session.chatgptWebResponseDiagnostics,
      health: session.chatgptWebHealth,
    })
    pushRecord(session, question, state.answer)
    console.debug('conversation history', { content: session.conversationRecords })
    port.postMessage({
      answer: state.answer,
      finalContent: state.answer,
      outcome: 'completed',
      done: true,
      session: session,
    })
  }
}
