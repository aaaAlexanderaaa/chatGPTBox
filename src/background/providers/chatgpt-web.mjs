import { isUsingChatgptWebEngine } from '../../config/engine-selection.mjs'
import { runWebEngineProvider } from './web-engine-bridge.mjs'

export default {
  route: 'chatgpt-web',
  match: (session, config) =>
    config?.chatgptWebEnabled !== false && isUsingChatgptWebEngine(session),
  run: runWebEngineProvider,
}
