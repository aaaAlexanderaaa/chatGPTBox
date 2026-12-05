import { isUsingGeminiWebEngine } from '../../config/engine-selection.mjs'
import { runWebEngineProvider } from './web-engine-bridge.mjs'

export default {
  route: 'gemini-web',
  match: (session, config) =>
    config?.geminiWebEnabled === true && isUsingGeminiWebEngine(session),
  run: runWebEngineProvider,
}
