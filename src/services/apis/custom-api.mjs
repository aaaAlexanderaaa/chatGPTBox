// custom api version

// There is a lot of duplicated code here, but it is very easy to refactor.
// The current state is mainly convenient for making targeted changes at any time,
// and it has not yet had a negative impact on maintenance.
// If necessary, I will refactor.

import { getUserConfig } from '../../config/storage.mjs'
import { resolveApiMaxOutputTokens } from '../../config/limits.mjs'
import { fetchSSE } from '../../utils/fetch-sse.mjs'
import { getConversationPairs } from '../../utils/get-conversation-pairs.mjs'
import { isReasoningModelId } from '../../utils/model-name-convert.mjs'
import {
  buildMultimodalUserContent,
  completionOutcome,
  getRequestConversationRecords,
  pushRecord,
  setAbortController,
} from './shared.mjs'
import { AgentProtocol, resolveOpenAiCompatibleProtocol } from './openai-protocol.mjs'
import {
  convertMessagesToResponsesInput,
  extractResponsesOutputText,
  postOpenAiResponses,
} from './openai-responses-shared.mjs'
import {
  buildCustomApiHeaders,
  createCustomApiHttpError,
  createCustomApiNetworkError,
  createUnexpectedCustomApiPayloadError,
  extractCustomApiChunkText,
  formatCustomApiDisplayAnswer,
  formatCustomApiErrorPayload,
  normalizeCustomChatCompletionsUrl,
} from './custom-api-utils.mjs'

function deriveOpenAiBaseUrl(apiUrl) {
  const url = normalizeCustomChatCompletionsUrl(apiUrl)
  if (!url) return ''
  if (url.endsWith('/chat/completions')) return url.slice(0, -'/chat/completions'.length)
  if (url.endsWith('/responses')) return url.slice(0, -'/responses'.length)
  return url
}

/**
 * @param {Browser.Runtime.Port} port
 * @param {string} question
 * @param {Session} session
 * @param {string} apiUrl
 * @param {string} apiKey
 * @param {string} modelName
 */
export async function generateAnswersWithCustomApi(
  port,
  question,
  session,
  apiUrl,
  apiKey,
  modelName,
) {
  const { controller, messageListener, disconnectListener } = setAbortController(port)
  const cleanupPortListeners = () => {
    port.onMessage.removeListener(messageListener)
    port.onDisconnect.removeListener(disconnectListener)
  }
  const failRequest = (error) => {
    cleanupPortListeners()
    throw error
  }

  const config = await getUserConfig()
  const requestUrl = normalizeCustomChatCompletionsUrl(apiUrl)
  if (!requestUrl) {
    cleanupPortListeners()
    throw new Error('Missing Custom API URL')
  }
  const model = typeof modelName === 'string' ? modelName.trim() : ''
  if (!model) {
    cleanupPortListeners()
    throw new Error('Missing Custom Model Name')
  }
  const isReasoningModel = isReasoningModelId(model)
  const explicitMaxTokens = resolveApiMaxOutputTokens(config.maxResponseTokenLength)

  const protocol = resolveOpenAiCompatibleProtocol(requestUrl)
  const prompt = getConversationPairs(
    getRequestConversationRecords(session).slice(-config.maxConversationContextLength),
    false,
  )
  prompt.push({
    role: 'user',
    content: buildMultimodalUserContent(question, session?.attachments, 'openai'),
  })

  let answer = ''
  let reasoning = ''
  let finalContent = ''
  let finished = false
  const updateDisplayedAnswer = () => {
    answer = formatCustomApiDisplayAnswer(reasoning, finalContent)
    if (answer) port.postMessage({ answer, done: false, session: null })
  }
  const finish = (outcome = 'completed') => {
    if (finished) return
    finished = true
    if (outcome === 'completed') pushRecord(session, question, finalContent || answer)
    console.debug('conversation history', { content: session.conversationRecords })
    port.postMessage({
      answer: null,
      finalContent: finalContent || answer,
      done: true,
      outcome,
      session,
    })
  }

  const derivedBaseUrl = deriveOpenAiBaseUrl(requestUrl)
  if (protocol === AgentProtocol.openAiResponsesV1 && derivedBaseUrl) {
    try {
      const converted = convertMessagesToResponsesInput(prompt)
      const requestBody = {
        model,
        input: converted.input,
        store: false,
      }
      if (explicitMaxTokens !== undefined) requestBody.max_output_tokens = explicitMaxTokens
      if (
        !isReasoningModel &&
        typeof config.temperature === 'number' &&
        Number.isFinite(config.temperature)
      ) {
        requestBody.temperature = config.temperature
      }
      if (converted.instructions) requestBody.instructions = converted.instructions
      const payload = await postOpenAiResponses(
        derivedBaseUrl,
        typeof apiKey === 'string' ? apiKey.trim() : '',
        requestBody,
        controller.signal,
      )
      answer = extractResponsesOutputText(payload)
      if (answer) port.postMessage({ answer, done: false, session: null })
      finalContent = answer
      finish()
      return
    } catch (error) {
      if (error.partialAnswer)
        port.postMessage({ answer: error.partialAnswer, done: true, outcome: 'incomplete' })
      throw error
    } finally {
      cleanupPortListeners()
    }
  }

  const chatBody = {
    messages: prompt,
    model,
    stream: true,
  }
  if (explicitMaxTokens !== undefined) {
    if (isReasoningModel) chatBody.max_completion_tokens = explicitMaxTokens
    else chatBody.max_tokens = explicitMaxTokens
  }
  if (
    !isReasoningModel &&
    typeof config.temperature === 'number' &&
    Number.isFinite(config.temperature)
  ) {
    chatBody.temperature = config.temperature
  }

  await fetchSSE(requestUrl, {
    method: 'POST',
    signal: controller.signal,
    headers: buildCustomApiHeaders(apiKey),
    body: JSON.stringify(chatBody),
    onMessage(message) {
      console.debug('sse message', message)
      if (finished) return
      if (message.trim() === '[DONE]') {
        finish()
        return
      }
      let data
      try {
        data = JSON.parse(message)
      } catch (error) {
        console.debug('json error', error)
        return
      }

      if (data.error) failRequest(new Error(formatCustomApiErrorPayload(data.error)))

      const chunk = extractCustomApiChunkText(data)
      if (!chunk.recognized) failRequest(createUnexpectedCustomApiPayloadError(data))
      if (chunk.hasContent) {
        if (chunk.reasoning) reasoning += chunk.reasoning
        if (chunk.content) {
          if (chunk.replace) finalContent = chunk.content
          else finalContent += chunk.content
        }
        updateDisplayedAnswer()
      }

      if (data.choices?.[0]?.finish_reason) {
        finish(completionOutcome(data.choices[0].finish_reason))
        return
      }
    },
    async onStart() {},
    async onEnd(result = {}) {
      cleanupPortListeners()
      if (result.aborted) return
      if (!finished) {
        finish('incomplete')
        return
      }
      port.postMessage({ done: true })
    },
    async onError(resp) {
      cleanupPortListeners()
      if (resp instanceof Error) throw createCustomApiNetworkError(resp, requestUrl)
      throw await createCustomApiHttpError(resp)
    },
  })
}
