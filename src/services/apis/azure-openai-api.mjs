import { getUserConfig } from '../../config/storage.mjs'
import {
  DEFAULT_AZURE_OPENAI_API_VERSION,
  resolveApiMaxOutputTokens,
} from '../../config/limits.mjs'
import {
  buildMultimodalUserContent,
  completionOutcome,
  getRequestConversationRecords,
  pushRecord,
  setAbortController,
} from './shared.mjs'
import { getConversationPairs } from '../../utils/get-conversation-pairs.mjs'
import { fetchSSE } from '../../utils/fetch-sse.mjs'
import { getModelValue, isReasoningModelId } from '../../utils/model-name-convert.mjs'
import {
  findL1Provider,
  resolveL1Credentials,
  stripTrailingSlash,
} from '../../config/engine-selection.mjs'

export { DEFAULT_AZURE_OPENAI_API_VERSION }

function hasErrorPayload(value) {
  if (value == null) return false
  if (typeof value === 'string' || Array.isArray(value)) return value.length > 0
  if (typeof value === 'object') return Object.keys(value).length > 0
  return false
}

/**
 * @param {Runtime.Port} port
 * @param {string} question
 * @param {Session} session
 */
export async function generateAnswersWithAzureOpenaiApi(port, question, session) {
  const { controller, messageListener, disconnectListener } = setAbortController(port)
  const cleanupPortListeners = () => {
    port.onMessage.removeListener(messageListener)
    port.onDisconnect.removeListener(disconnectListener)
  }
  const config = await getUserConfig()
  const l1 = resolveL1Credentials(session, config)
  const provider = l1?.providerId ? findL1Provider(config, l1.providerId) : null
  let model = l1?.modelId || getModelValue(session)
  if (!model) model = config.azureDeploymentName
  const endpoint = stripTrailingSlash(l1?.baseUrl || config.azureEndpoint)
  const apiKey = typeof l1?.apiKey === 'string' ? l1.apiKey : ''
  const rawApiVersion =
    provider?.apiVersion || config.azureApiVersion || DEFAULT_AZURE_OPENAI_API_VERSION
  const apiVersion =
    typeof rawApiVersion === 'string' && rawApiVersion.trim()
      ? rawApiVersion.trim()
      : DEFAULT_AZURE_OPENAI_API_VERSION
  const isReasoningModel = isReasoningModelId(model)
  const explicitMaxTokens = resolveApiMaxOutputTokens(config.maxResponseTokenLength)

  const prompt = getConversationPairs(
    getRequestConversationRecords(session).slice(-config.maxConversationContextLength),
    false,
  )
  prompt.push({
    role: 'user',
    content: buildMultimodalUserContent(question, session?.attachments, 'openai'),
  })

  let answer = ''
  let finished = false
  const finish = (outcome = 'completed') => {
    if (finished) return
    finished = true
    if (outcome === 'completed') pushRecord(session, question, answer)
    port.postMessage({ finalContent: answer, done: true, outcome, session })
  }
  const requestBody = {
    messages: prompt,
    stream: true,
  }
  if (explicitMaxTokens !== undefined) {
    if (isReasoningModel) requestBody.max_completion_tokens = explicitMaxTokens
    else requestBody.max_tokens = explicitMaxTokens
  }
  if (
    !isReasoningModel &&
    typeof config.temperature === 'number' &&
    Number.isFinite(config.temperature)
  ) {
    requestBody.temperature = config.temperature
  }
  await fetchSSE(
    `${endpoint}/openai/deployments/${encodeURIComponent(
      model,
    )}/chat/completions?api-version=${encodeURIComponent(apiVersion)}`,
    {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'api-key': apiKey,
      },
      body: JSON.stringify(requestBody),
      onMessage(message) {
        console.debug('sse message', message)
        if (finished) return
        if (message.trim() === '[DONE]') {
          finish('completed')
          return
        }
        let data
        try {
          data = JSON.parse(message)
        } catch (error) {
          console.debug('json error', error)
          return
        }
        if (data.error) {
          cleanupPortListeners()
          throw new Error(data.error.message || 'Azure stream failed')
        }
        // A `content: null` delta means "no text in this chunk" — appending it
        // would render the literal "null" in the answer.
        if (typeof data.choices?.[0]?.delta?.content === 'string') {
          answer += data.choices[0].delta.content
          port.postMessage({ answer: answer, done: false, session: null })
        }

        if (data.choices && data.choices.length > 0 && data.choices[0]?.finish_reason) {
          finish(completionOutcome(data.choices[0].finish_reason))
        }
      },
      async onStart() {},
      async onEnd(result = {}) {
        cleanupPortListeners()
        if (!result.aborted && !finished) finish('incomplete')
      },
      async onError(resp) {
        cleanupPortListeners()
        if (resp instanceof Error) throw resp
        const error = await resp.json().catch(() => ({}))
        throw new Error(
          hasErrorPayload(error) ? JSON.stringify(error) : `${resp.status} ${resp.statusText}`,
        )
      },
    },
  )
}
