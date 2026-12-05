import { generateAnswersWithAzureOpenaiApi } from '../../services/apis/azure-openai-api.mjs'
import { isUsingL1Format } from '../../config/engine-selection.mjs'

export default {
  route: 'azure-openai-api',
  match: (session, config) => isUsingL1Format(session, 'azure', config),
  async run({ port, session }) {
    await generateAnswersWithAzureOpenaiApi(port, session.question, session)
  },
}
