import { isUsingGrokWebEngine } from '../../config/engine-selection.mjs'
import { runWebEngineProvider } from './web-engine-bridge.mjs'

export default {
  route: 'grok-web',
  match: (session, config) => config?.grokWebEnabled === true && isUsingGrokWebEngine(session),
  run: runWebEngineProvider,
}
