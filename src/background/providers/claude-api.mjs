import { generateAnswersWithClaudeApi } from '../../services/apis/claude-api.mjs'
import { isUsingL1Format } from '../../config/engine-selection.mjs'

export default {
  route: 'claude-api',
  match: (session, config) => isUsingL1Format(session, 'anthropic', config),
  async run({ port, session }) {
    await generateAnswersWithClaudeApi(port, session.question, session)
  },
}
