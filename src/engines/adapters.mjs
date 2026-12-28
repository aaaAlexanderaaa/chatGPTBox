// Browser-only adapters. Existing native transports remain the sole writers.
import { validate as isUuid, v5 as uuidv5 } from 'uuid'
import {
  getChatgptWebConversationWithFallback,
  listChatgptWebConversationsWithFallback,
  listChatgptWebModelsWithFallback,
  recoverChatgptWebTurnStatus,
  runChatgptWebTransport,
  uploadChatgptWebImagesViaProxy,
  listChatgptWebProjectsViaProxy,
  syncChatgptWebConversationCacheWithFallback,
} from '../background/chatgpt-proxy-service.mjs'
import { executeGrokWebControlRequest } from '../background/grok-proxy-service.mjs'
import { runGrokWebTransport } from '../services/apis/grok-web.mjs'
import { geminiWebService } from '../background/gemini-web-service.mjs'
import { GrokProxyControlAction, isProviderAdmissionMessage } from '../protocol/messages.mjs'
import { WEB_ENGINE_DEFINITIONS } from './catalog.mjs'
import { validateEngineShape } from './schema.mjs'
import { EngineError, EngineOperation as Op, assertKnownFields } from './contract.mjs'
import {
  createEngineExecutionChannel,
  createPortCompatibilityAdapter,
} from './execution-sink.mjs'
import { normalizeImageAttachments } from '../services/apis/shared.mjs'
import { initSession } from '../services/init-session.mjs'
import { setUserConfig } from '../config/storage.mjs'
import { getSelectionString, parseEngineSelection } from '../config/engine-selection.mjs'
import { pickDefaultChatgptWebSlug } from '../config/account-models.mjs'
import {
  CHATGPT_WEB_DEFAULT_MODEL_SLUG,
  CHATGPT_WEB_DEFAULT_THINKING_EFFORT,
} from '../config/limits.mjs'
import { GEMINI_WEB_MODEL, isGeminiWebModel } from '../config/gemini-web.mjs'
import { isGrokChatSlug, pickDefaultGrokWebSlug } from '../config/grok-web.mjs'
import {
  getChatgptWebThinkingEffortOverride,
  isChatgptWebThinkingEffort,
  needsChatgptWebThinkingEffort,
} from '../services/clients/chatgpt-web/thinking.mjs'
import { validateChatgptImagePointer } from '../services/clients/chatgpt-web/image-content.mjs'
import { getChatgptWebConversationContinuationId } from '../services/clients/chatgpt-web/conversation-state.mjs'
import { deleteConversation, sendMessageFeedback } from '../services/apis/chatgpt-web'
import { getChatGptAccessToken } from '../services/wrappers.mjs'
import {
  findStoredChatgptWebApiThreadContinuation,
  saveChatgptWebApiThread,
  saveChatgptWebSessionSnapshot,
} from '../services/clients/chatgpt-web/thread-state.mjs'
import {
  upsertChatgptWebCreatedConversationIndexEntry,
  updateChatgptWebConversationTurnIndex,
} from '../services/clients/chatgpt-web/conversation-cache.mjs'

const SESSION_REFERENCE_FIELDS = [
  'sessionId',
  'modelName',
  'chatgptWebModelSlugOverride',
  'remoteBindingGeneration',
  'conversationId',
  'messageId',
  'parentMessageId',
  'wsRequestId',
  'previousResponseID',
  'geminiWebTabId',
  'geminiWebOwnerId',
  'geminiWebDocumentId',
  'geminiWebLastNativeId',
  'geminiWebServerTurnId',
  'geminiWebResponseId',
  'geminiWebResponseTimestamp',
  'geminiWebRequestId',
  'geminiWebOutputIdentity',
  'geminiWebUrl',
  'chatgptWebProjectId',
  'engineAccountSalt',
  'engineAccountFingerprint',
]

export function nativeSessionReference(session) {
  const fields = Object.fromEntries(
    SESSION_REFERENCE_FIELDS.filter((key) => session[key] != null).map((key) => [
      key,
      session[key],
    ]),
  )
  if (!fields.conversationId && !fields.geminiWebTabId) return null
  return {
    session: fields,
    head:
      fields.geminiWebServerTurnId ||
      fields.geminiWebLastNativeId ||
      fields.previousResponseID ||
      fields.parentMessageId ||
      null,
  }
}

function outputFormat(_engineId, session) {
  return session.chatgptWebRendering?.format === 'html' ? 'safe-html' : 'markdown'
}

export async function runNativeTransport(transport, definition, session, context, onPacket) {
  const channel = createEngineExecutionChannel({
    definition,
    session,
    context,
    onPacket,
    nativeSessionReference,
    outputFormat,
  })
  try {
    if (typeof transport === 'function') {
      await transport({ session, channel, config: context.config })
    } else if (typeof transport?.execute === 'function') {
      await transport.execute({ session, channel, config: context.config })
    } else if (typeof transport?.run === 'function') {
      const legacy = createPortCompatibilityAdapter(channel)
      try {
        await transport.run({ session, port: legacy.port, channel, config: context.config })
      } finally {
        legacy.dispose()
      }
    } else {
      throw new EngineError('ENGINE_NOT_FOUND', `Missing transport for ${definition.id}.`)
    }
  } catch (error) {
    if (!channel.hasTerminal()) throw error
  } finally {
    channel.dispose()
  }
  return channel.finalize()
}

export const runNativeProvider = runNativeTransport

function sessionFor(request, context) {
  const old = context.legacySession || {}
  const binding = request.operation === Op.Append ? context.nativeRef?.session || {} : {}
  // Box run IDs are opaque (usually run-<uuid>); ChatGPT's user message ID
  // must be a UUID. Keep a stable native identity without changing the run or
  // its durable replay protection, and preserve existing UUID client IDs.
  const messageId =
    request.engineId === 'chatgptweb' && !isUuid(context.runId)
      ? uuidv5(`chatgptbox:chatgptweb:message:${context.runId}`, uuidv5.URL)
      : context.runId
  const session = {
    ...initSession({
      question: request.input.prompt,
      modelName: `${request.engineId}/${request.modelId}`,
    }),
    ...old,
    ...binding,
    question: request.input.prompt,
    modelName: `${request.engineId}/${request.modelId}`,
    apiMode: null,
    messageId,
  }
  if (request.operation === Op.Generate) {
    for (const key of SESSION_REFERENCE_FIELDS)
      if (!['sessionId', 'modelName', 'remoteBindingGeneration'].includes(key)) delete session[key]
    session.messageId = messageId
  }
  return session
}

export function createNativeEngineAdapters(deps = {}) {
  const definitions = deps.definitions || WEB_ENGINE_DEFINITIONS
  const gemini = deps.geminiService || geminiWebService
  const defaultTransports = {
    chatgptweb: runChatgptWebTransport,
    grokweb: runGrokWebTransport,
    geminiweb: ({ session, channel }) => gemini.run({ session, channel }),
  }
  const transports = {
    ...defaultTransports,
    ...(deps.providers || {}),
    ...(deps.transports || {}),
  }
  const chatgptRead = deps.chatgptRead || getChatgptWebConversationWithFallback
  const grokControl = deps.grokControl || executeGrokWebControlRequest
  const now = deps.now || Date.now
  const catalog = (items, source, checkedAt = null) => ({
    items: items.map((id) => ({ id })),
    source,
    checkedAt,
    expiresAt: checkedAt ? checkedAt + 300000 : null,
    availability: checkedAt ? 'observed' : 'unknown',
  })
  return definitions.map((definition) => {
    const adapter = {
      describe: () => definition,
      configureCompletion(converted, config) {
        converted.session.autoClean = false
        if (definition.id === 'chatgptweb') {
          converted.session.chatgptWebIncrementalOutput = false
          converted.session.chatgptWebHistoryDisabledOverride = config.apiServerKeepHistory !== true
          converted.request.extensions.chatgptweb.historyDisabled =
            config.apiServerKeepHistory !== true
        }
      },
      async findLegacyContinuation(payload) {
        if (
          definition.id !== 'chatgptweb' ||
          !needsChatgptWebThinkingEffort(payload.model) ||
          payload.images?.length ||
          payload.projectId
        )
          return null
        return findStoredChatgptWebApiThreadContinuation(payload).catch(() => null)
      },
      referenceForContinuation(value, modelId) {
        return nativeSessionReference({
          sessionId: `legacy-${globalThis.crypto.randomUUID()}`,
          modelName: `${definition.id}/${modelId}`,
          conversationId: value.conversationId,
          parentMessageId: value.parentMessageId,
        })
      },
      async rememberLegacyCompletion(payload, answer, session) {
        if (
          definition.id === 'chatgptweb' &&
          needsChatgptWebThinkingEffort(payload.model) &&
          !payload.images?.length &&
          !payload.projectId &&
          session?.conversationId
        )
          await saveChatgptWebApiThread({
            model: payload.model,
            messages: payload.messages,
            answer,
            session,
          }).catch(() => {})
      },
      fromLegacyControl(payload, config) {
        const prompt = payload.query || payload.message || payload.raw || ''
        const chosen = payload.model || payload.modelSlug
        const modelId = chosen
          ? chosen.replace(`${definition.id}/`, '')
          : adapter.resolveModel({ operation: Op.Generate }, config || {})
        const session = initSession({
          question: prompt,
          modelName: `${definition.id}/${modelId}`,
          autoClean: false,
        })
        if (definition.id === 'chatgptweb') {
          session.chatgptWebThinkingEffortOverride = getChatgptWebThinkingEffortOverride(payload)
          session.chatgptWebHistoryDisabledOverride = false
          session.chatgptWebProjectId = payload.projectId || null
          session.chatgptWebImagePointers = payload.images || []
          session.chatgptWebImagePointers.forEach(validateChatgptImagePointer)
        } else if (definition.id === 'geminiweb') {
          const effort =
            payload.thinkingEffort ?? payload.thinking_effort ?? payload.reasoning_effort
          if (effort !== undefined) session.geminiWebThinkingEffortOverride = effort
        }
        return { request: adapter.fromLegacy(session), session }
      },
      referenceFromHistory(detail, modelId) {
        if (
          !detail?.conversationId ||
          (definition.id === 'chatgptweb' &&
            (detail.cache?.source !== 'network' || detail.cache?.stale || !detail.currentNode))
        )
          throw new EngineError(
            'CONTEXT_UNAVAILABLE',
            'The original conversation could not be freshly verified.',
          )
        const session = {
          sessionId:
            definition.id === 'geminiweb'
              ? `history-gemini-${detail.conversationId}`
              : `legacy-${globalThis.crypto.randomUUID()}`,
          modelName: `${definition.id}/${modelId || detail.defaultModel || ''}`,
          conversationId: detail.conversationId,
          ...(definition.id === 'chatgptweb'
            ? {
                parentMessageId: getChatgptWebConversationContinuationId(detail),
                chatgptWebProjectId: detail.projectId || null,
              }
            : definition.id === 'geminiweb'
            ? {
                modelName: `geminiweb/${modelId || GEMINI_WEB_MODEL}`,
                geminiWebServerTurnId: detail.serverHead,
                geminiWebResponseId: detail.responseId,
              }
            : { previousResponseID: detail.previousResponseID }),
        }
        return nativeSessionReference(session)
      },
      fromLegacy(session) {
        const selected = parseEngineSelection(getSelectionString(session))
        const normalizedImages = normalizeImageAttachments(session.attachments)
        const chatgptAttachments = normalizedImages.map((img) => ({
          name: img.name,
          mimeType: img.mimeType,
          base64: img.base64,
          sizeBytes: img.sizeBytes,
          width: img.width,
          height: img.height,
        }))
        return {
          contractVersion: 1,
          engineId: definition.id,
          operation: Op.Generate,
          modelId: session.chatgptWebModelSlugOverride || selected?.modelId,
          input: {
            prompt: session.question,
            ...(normalizedImages.length > 0
              ? {
                  attachments:
                    definition.id === 'chatgptweb' ? chatgptAttachments : normalizedImages,
                }
              : {}),
          },
          ...(definition.id === 'chatgptweb'
            ? {
                parameters: session.chatgptWebThinkingEffortOverride
                  ? { thinkingEffort: session.chatgptWebThinkingEffortOverride }
                  : {},
                extensions: {
                  chatgptweb: {
                    ...(session.chatgptWebProjectId
                      ? { projectId: session.chatgptWebProjectId }
                      : {}),
                    ...(typeof session.chatgptWebHistoryDisabledOverride === 'boolean'
                      ? { historyDisabled: session.chatgptWebHistoryDisabledOverride }
                      : {}),
                  },
                },
              }
            : definition.id === 'geminiweb'
            ? {
                parameters: session.geminiWebThinkingEffortOverride
                  ? { thinkingEffort: session.geminiWebThinkingEffortOverride }
                  : {},
              }
            : {}),
        }
      },
      resolveModel(request, config = {}) {
        if (request.modelId) return request.modelId
        if (request.operation === Op.Append) return undefined // runtime resolves the original binding
        const selected = parseEngineSelection(getSelectionString(config))
        if (definition.id === 'chatgptweb') {
          if (selected?.providerId === 'chatgptweb' && selected.modelId) return selected.modelId
          const enabled = Array.isArray(config?.chatgptWebEnabledModels)
            ? config.chatgptWebEnabledModels.filter(Boolean)
            : []
          const available = Array.isArray(config?.chatgptWebAccountModels)
            ? config.chatgptWebAccountModels.filter(Boolean)
            : []
          if (enabled.length > 0) {
            const matched =
              available.length > 0 ? enabled.find((slug) => available.includes(slug)) : enabled[0]
            if (matched) return matched
          }
          if (available.length > 0) {
            return pickDefaultChatgptWebSlug({ availableSlugs: available })
          }
          return CHATGPT_WEB_DEFAULT_MODEL_SLUG
        }
        if (definition.id === 'geminiweb') {
          if (selected?.providerId === 'geminiweb' && isGeminiWebModel(selected.modelId)) {
            return selected.modelId
          }
          const available = Array.isArray(config?.geminiWebAccountModels)
            ? config.geminiWebAccountModels.filter((model) => isGeminiWebModel(model))
            : []
          if (available.length > 0) return available[0]
          return GEMINI_WEB_MODEL
        }
        if (definition.id === 'grokweb') {
          if (selected?.providerId === 'grokweb' && isGrokChatSlug(selected.modelId)) {
            return selected.modelId
          }
          const enabled = Array.isArray(config?.grokWebEnabledModels)
            ? config.grokWebEnabledModels.filter((slug) => isGrokChatSlug(slug))
            : []
          const available = Array.isArray(config?.grokWebAccountModels)
            ? config.grokWebAccountModels.filter((slug) => isGrokChatSlug(slug))
            : []
          if (enabled.length > 0) {
            const matched =
              available.length > 0 ? enabled.find((slug) => available.includes(slug)) : enabled[0]
            if (matched) return matched
          }
          if (available.length > 0) return available[0]
          return pickDefaultGrokWebSlug(config?.grokWebAccountTier)
        }
        return undefined
      },
      validate(request) {
        validateEngineShape(request.input, definition.inputSchema)
        validateEngineShape(request.parameters || {}, definition.parameterSchema, 'parameters')
        validateEngineShape(request.extensions || {}, definition.extensionSchema, 'extensions')
        assertKnownFields(request.parameters || {}, ['thinkingEffort'], 'parameters')
        assertKnownFields(request.extensions || {}, [definition.id], 'extensions')
        const effort = request.parameters?.thinkingEffort
        if (definition.id === 'chatgptweb') {
          if (effort !== undefined && !isChatgptWebThinkingEffort(effort))
            throw new EngineError('PARAMETER_UNSUPPORTED', 'Unsupported ChatGPT thinking effort.')
          assertKnownFields(
            request.extensions?.chatgptweb || {},
            ['projectId', 'historyDisabled'],
            'ChatGPT options',
          )
        } else {
          if (request.input.attachments?.length)
            throw new EngineError(
              'INPUT_UNSUPPORTED',
              `${definition.label} does not support attachments in this adapter.`,
            )
          if (
            request.extensions?.[definition.id] &&
            Object.keys(request.extensions[definition.id]).length
          )
            throw new EngineError(
              'PARAMETER_UNSUPPORTED',
              'This adapter has no provider-specific request options.',
            )
          if (definition.id === 'geminiweb') {
            if (
              !isGeminiWebModel(request.modelId) ||
              (effort !== undefined && !['low', 'medium', 'high'].includes(effort))
            )
              throw new EngineError(
                'PARAMETER_UNSUPPORTED',
                'Choose a Gemini Web model selector and an optional thinking effort of low, medium, or high.',
              )
            if (request.input.prompt.length > 50000)
              throw new EngineError(
                'INPUT_UNSUPPORTED',
                'Gemini accepts at most 50,000 prompt characters.',
              )
          } else if (!isGrokChatSlug(request.modelId) || effort !== undefined)
            throw new EngineError(
              'PARAMETER_UNSUPPORTED',
              'Choose an available Grok model without a thinking effort override.',
            )
        }
      },
      async prepare(request, context) {
        if (request.operation !== Op.Append) return
        const original = context.nativeRef?.session
        if (!original)
          throw new EngineError(
            'CONTEXT_UNAVAILABLE',
            'The original native binding is unavailable.',
          )
        if (!context.nativeRef.head && definition.id !== 'geminiweb')
          throw new EngineError(
            'CONTEXT_UNAVAILABLE',
            'Read and verify the original conversation head before appending.',
          )
        if (definition.id === 'chatgptweb') {
          const detail = await chatgptRead({
            conversationId: original.conversationId,
            forceRefresh: true,
            latestOnly: true,
            requestTimeoutMs: 10000,
          })
          if (
            detail?.conversationId !== original.conversationId ||
            detail.cache?.source !== 'network' ||
            detail.cache?.stale ||
            !detail.currentNode
          )
            throw new EngineError(
              'CONTEXT_UNAVAILABLE',
              'The current ChatGPT head could not be freshly verified.',
            )
          const continuationId = getChatgptWebConversationContinuationId(detail)
          if (
            context.nativeRef.head !== detail.currentNode &&
            context.nativeRef.head !== continuationId
          )
            throw new EngineError(
              'BINDING_CHANGED',
              'The native ChatGPT conversation changed. Inspect it before appending.',
            )
          const project = request.extensions?.chatgptweb?.projectId
          if (project && project !== detail.projectId)
            throw new EngineError(
              'BINDING_CHANGED',
              'The original conversation does not belong to the selected Project.',
            )
          original.parentMessageId = continuationId
        } else if (definition.id === 'grokweb') {
          const detail = await grokControl(GrokProxyControlAction.GetConversation, {
            conversationId: original.conversationId,
          })
          if (
            !detail?.previousResponseID ||
            (context.nativeRef.head && detail.previousResponseID !== context.nativeRef.head)
          )
            throw new EngineError(
              'BINDING_CHANGED',
              'The native Grok conversation head changed or could not be verified.',
            )
          original.previousResponseID = detail.previousResponseID
        } else if (original.geminiWebServerTurnId) {
          const detail = await gemini.readConversation({
            conversationId: original.conversationId,
            limit: 1,
          })
          if (
            !detail.headCompleted ||
            detail.serverHead !== original.geminiWebServerTurnId ||
            (original.geminiWebResponseId && detail.responseId !== original.geminiWebResponseId)
          )
            throw new EngineError(
              'BINDING_CHANGED',
              'The native Gemini head changed. Read its current history before continuing.',
            )
        } else if (!original.geminiWebDocumentId || !original.geminiWebTabId)
          throw new EngineError(
            'CONTEXT_UNAVAILABLE',
            'The original live Gemini document is unavailable.',
          )
      },
      async generate(request, context) {
        const session = sessionFor(request, context)
        session.autoClean = false
        session.engineAccountSalt ||= globalThis.crypto.randomUUID()
        if (definition.id === 'chatgptweb') {
          const options = request.extensions?.chatgptweb || {}
          session.chatgptWebModelSlugOverride = request.modelId
          session.chatgptWebThinkingEffortOverride =
            request.parameters?.thinkingEffort ||
            (needsChatgptWebThinkingEffort(request.modelId)
              ? context.config.chatgptWebThinkingEffort || CHATGPT_WEB_DEFAULT_THINKING_EFFORT
              : null)
          session.chatgptWebProjectId = options.projectId || session.chatgptWebProjectId || null
          session.chatgptWebHistoryDisabledOverride =
            options.historyDisabled ?? session.chatgptWebHistoryDisabledOverride
          session.chatgptWebImagePointers = context.legacySession?.chatgptWebImagePointers || []
          if (request.input.attachments?.length)
            session.chatgptWebImagePointers = await context.callExtension(
              'chatgptweb.attachments.upload',
              { images: request.input.attachments, projectId: session.chatgptWebProjectId },
            )
        } else if (definition.id === 'geminiweb') {
          session.geminiWebThinkingEffortOverride = request.parameters?.thinkingEffort || undefined
        }
        let observation = Promise.resolve(),
          indexed = false
        const observe =
          definition.id === 'chatgptweb'
            ? (packet, latest) => {
                if (packet.session)
                  observation = observation
                    .then(() => saveChatgptWebSessionSnapshot(latest, { source: 'engine-runtime' }))
                    .catch(() => {})
                if (
                  latest.conversationId &&
                  isProviderAdmissionMessage(packet) &&
                  !indexed &&
                  session.chatgptWebHistoryDisabledOverride !== true &&
                  context.config.disableWebModeHistory !== true
                ) {
                  indexed = true
                  observation = observation
                    .then(async () => {
                      await upsertChatgptWebCreatedConversationIndexEntry(latest.conversationId)
                      await updateChatgptWebConversationTurnIndex({
                        conversationId: latest.conversationId,
                        messageId: session.messageId,
                        status: 'running',
                      })
                    })
                    .catch(() => {})
                }
                if (indexed && packet.done && packet.outcome === 'completed')
                  observation = observation
                    .then(() =>
                      updateChatgptWebConversationTurnIndex({
                        conversationId: latest.conversationId,
                        messageId: session.messageId,
                        status: 'completed',
                      }),
                    )
                    .catch(() => {})
              }
            : undefined
        const result = await runNativeTransport(
          transports[definition.id],
          definition,
          session,
          context,
          observe,
        )
        await observation
        return result
      },
      status(config) {
        const blocked = definition.id === 'geminiweb' && config.geminiWebReady !== true
        return Promise.resolve({
          state: blocked ? 'blocked' : 'unknown',
          reason: blocked ? 'page-check-required' : 'revalidate-before-write',
          checkedAt: null,
        })
      },
      async listModels(query, context) {
        if (definition.id === 'geminiweb') {
          const models =
            context.config.geminiWebReady === true
              ? context.config.geminiWebAccountModels?.length
                ? context.config.geminiWebAccountModels
                : [GEMINI_WEB_MODEL]
              : []
          return catalog(models, 'page-check', null)
        }
        if (definition.id === 'grokweb')
          return catalog(
            context.config.grokWebSignedIn === true
              ? context.config.grokWebAccountModels || []
              : [],
            'account-probe',
            null,
          )
        if (query.refresh === true) {
          const models = await (deps.chatgptModels || listChatgptWebModelsWithFallback)()
          if (models?.length)
            await (deps.setConfig || setUserConfig)({ chatgptWebAccountModels: models })
          return catalog(models, 'native-read', now())
        }
        return catalog(context.config.chatgptWebAccountModels || [], 'cached-account-catalog', null)
      },
      extensionOperations: {},
    }
    adapter.append = adapter.generate
    if (definition.id !== 'geminiweb') {
      adapter.review = async () => {
        await adapter.listConversations({ offset: 0, limit: 1, forceRefresh: true })
        return {
          ok: true,
          outcome: 'unconfirmed',
          message: 'New work is allowed; the original outcome remains unconfirmed.',
        }
      }
      adapter.releaseRun = async (record) => {
        if (record.resolved) return
        const conversationId = record?.nativeRef?.session?.conversationId
        if (definition.id === 'chatgptweb' && conversationId) {
          let detail = null
          try {
            detail = await chatgptRead({
              conversationId,
              forceRefresh: true,
              latestOnly: true,
              requestTimeoutMs: 10000,
            })
          } catch (error) {
            if (!/404|not[\s_-]*found/i.test(String(error?.message || error))) throw error
          }
          if (detail?.pending === true) {
            throw new EngineError(
              'ENGINE_BUSY',
              'The ChatGPT conversation is still generating. Wait for it to finish before releasing.',
            )
          }
          return
        }
        await adapter.listConversations({ offset: 0, limit: 1, forceRefresh: true })
      }
    }
    if (definition.id === 'chatgptweb') {
      adapter.readConversation = (query) => chatgptRead(query)
      adapter.listConversations = (query) =>
        (deps.chatgptList || listChatgptWebConversationsWithFallback)(query)
      adapter.recover = async (reference) => {
        const ids = reference.session
        const result = await (deps.chatgptRecover || recoverChatgptWebTurnStatus)({
          conversationId: ids.conversationId,
          messageId: ids.messageId,
        })
        return result?.status === 'completed' && result.text?.trim()
          ? {
              outcome: 'completed',
              finalOutput: {
                version: 1,
                format: /<div class="chatgptbox-genui/.test(result.text) ? 'safe-html' : 'markdown',
                content: result.text,
                metadata: {
                  conversationId: ids.conversationId,
                  messageId: ids.messageId,
                  thoughtDurationSec: result.thoughtDurationSec ?? null,
                  evidence: 'exact-turn-read',
                },
              },
            }
          : { outcome: 'unknown' }
      }
      adapter.extensionOperations = {
        'chatgptweb.conversation.delete': {
          effect: 'write',
          resourceKey: (query) => `conversation:chatgptweb:${query.conversationId}`,
          validate: (query) => {
            if (!query.conversationId)
              throw new EngineError('INVALID_REQUEST', 'conversationId is required.')
          },
          run: async (query) => {
            await deleteConversation(await getChatGptAccessToken(), query.conversationId)
            return { deleted: true }
          },
          verify: (value) => value.deleted === true,
          persistResult: (value) => value,
        },
        'chatgptweb.message.feedback': {
          effect: 'write',
          resourceKey: (query) =>
            `conversation:chatgptweb:${query.conversationId || query.conversation_id}`,
          run: async (query) => {
            await sendMessageFeedback(await getChatGptAccessToken(), query)
            return { submitted: true }
          },
          verify: (value) => value.submitted === true,
          persistResult: (value) => value,
        },
        'chatgptweb.projects.list': {
          effect: 'read',
          run: (query) => listChatgptWebProjectsViaProxy(query),
        },
        'chatgptweb.attachments.upload': {
          effect: 'write',
          parentOperations: [Op.Generate, Op.Append],
          resourceKey: () => 'resource:chatgptweb:upload',
          validate(query) {
            assertKnownFields(query, ['images', 'projectId'], 'image upload')
            if (!Array.isArray(query.images) || !query.images.length || query.images.length > 4)
              throw new EngineError(
                'INPUT_UNSUPPORTED',
                'Upload requires one to four prepared images.',
              )
          },
          run: (query) => (deps.uploadImages || uploadChatgptWebImagesViaProxy)(query),
          verify: (value, query) =>
            Array.isArray(value) &&
            value.length === query.images.length &&
            value.every((image) => !!validateChatgptImagePointer(image)),
          // Asset IDs and dimensions are control metadata, not image bytes or
          // signed credentials. They permit an acknowledged upload to be read
          // after restart instead of uploaded again when its reply was lost.
          persistResult: (value) =>
            value.map((image) => ({
              ...validateChatgptImagePointer(image),
              attachmentId: image.attachmentId,
            })),
        },
        'chatgptweb.history.sync': {
          effect: 'read',
          run: (query) => syncChatgptWebConversationCacheWithFallback(query),
        },
      }
    } else if (definition.id === 'grokweb') {
      adapter.readConversation = (query) =>
        grokControl(GrokProxyControlAction.GetConversation, query)
      adapter.listConversations = (query) =>
        grokControl(GrokProxyControlAction.ListConversations, query)
    } else {
      adapter.review = (query, context) =>
        gemini.review({ ...query, protectedRuns: context.protectedRuns })
      adapter.rebindAccount = () => gemini.rebindAccount()
      adapter.supportsConcurrentReview = true
      adapter.releaseRun = async (record) => {
        if (
          record.resolved &&
          !(await adapter.capacityReservations([record])).includes(`run:${record.runId}`)
        )
          return
        return gemini.review({
          protectedRuns: [record],
          runId: record.runId,
          requestId: record.nativeRef?.session?.geminiWebRequestId,
          allowAccountUnpause: false,
        })
      }
      adapter.capacityReservations = async (protections) => {
        const held = await gemini.reservations()
        return held.map((hold) => {
          const matched = protections.find((record) => {
            if (record.engineId !== 'geminiweb') return false
            if (hold.runId === record.runId) return true
            const session = record.nativeRef?.session
            return (
              session?.geminiWebRequestId === hold.requestId &&
              (!hold.ownerId || session.geminiWebOwnerId === hold.ownerId) &&
              (!hold.documentId || session.geminiWebDocumentId === hold.documentId)
            )
          })
          return matched ? `run:${matched.runId}` : `native:${hold.requestId}`
        })
      }
      adapter.listConversations = (query) => gemini.listConversations(query)
      adapter.readConversation = (query) => gemini.readConversation(query)
      adapter.recover = (reference, context) => gemini.recover(reference, context)
    }
    return adapter
  })
}
