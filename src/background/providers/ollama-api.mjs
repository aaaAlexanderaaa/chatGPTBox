import { generateAnswersWithOllamaApi } from '../../services/apis/ollama-api.mjs'
import { isUsingL1Format } from '../../config/engine-selection.mjs'

export default {
  route: 'ollama-api',
  match: (session, config) => isUsingL1Format(session, 'ollama', config),
  async run({ port, session }) {
    await generateAnswersWithOllamaApi(port, session.question, session)
  },
}
