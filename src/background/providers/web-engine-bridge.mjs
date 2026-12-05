import { executeWebEngineSession } from '../../engines/browser-runtime.mjs'

export async function runWebEngineProvider({ session, port, config, ctx }) {
  try {
    await executeWebEngineSession(session, port, config, ctx?.engineCaller)
  } catch (error) {
    if (error.dispatched !== false) throw error
    port.postMessage({ error: error.message, errorCode: error.code, dispatched: false })
    port.postMessage({ done: true, outcome: 'failed' })
  }
}
