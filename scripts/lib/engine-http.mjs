import {
  EngineError,
  EngineMethod,
  assertKnownFields,
  serializeEngineError,
  validateEngineRequest,
} from '../../src/engines/contract.mjs'
import {
  projectEngineConversation,
  projectEngineRun,
  readHeaderFormat,
  readQueryFormat,
  resolveOutputFormat,
} from './output-format.mjs'

export async function handleEngineHttp(req, res, url, { call, readBody, begin, ledger, replay }) {
  const engine = /^\/engines\/([^/]+)(?:\/(models|runs|conversations)(?:\/([^/]+))?)?$/.exec(
    url.pathname,
  )
  const run = /^\/runs\/([^/]+)(?:\/(recover|cancel|release))?$/.exec(url.pathname)
  if (url.pathname !== '/engines' && !engine && !run) return false
  const respond = (status, value, extraHeaders = {}) => {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'x-should-retry': 'false',
      ...(status === 413 ? { Connection: 'close' } : {}),
      ...extraHeaders,
    })
    res.end(JSON.stringify(value))
  }
  let operation
  try {
    let command
    let outputFormat
    let projectResult
    if (url.pathname === '/engines' && req.method === 'GET') command = { method: EngineMethod.List }
    else if (run) {
      const runId = decodeURIComponent(run[1])
      if (req.method === 'GET' && !run[2]) {
        outputFormat = resolveOutputFormat({
          query: readQueryFormat(url.searchParams),
          header: readHeaderFormat(req.headers),
        })
        command = { method: EngineMethod.Read, payload: { runId } }
        projectResult = (value) => projectEngineRun(value, outputFormat)
      } else if (req.method === 'POST' && run[2]) {
        if (run[2] === 'recover') {
          const rawBody = (await readBody(req)).trim()
          const body = rawBody ? JSON.parse(rawBody) : {}
          assertKnownFields(body, ['format'], 'Recover request')
          outputFormat = resolveOutputFormat({
            query: readQueryFormat(url.searchParams),
            header: readHeaderFormat(req.headers),
            body: body.format,
          })
          projectResult = (value) => projectEngineRun(value, outputFormat)
        }
        command = {
          method:
            run[2] === 'recover'
              ? EngineMethod.Recover
              : run[2] === 'release'
              ? EngineMethod.Release
              : EngineMethod.Cancel,
          payload: { runId },
        }
      }
    } else if (engine) {
      const engineId = decodeURIComponent(engine[1])
      if (engine[2] === 'models' && req.method === 'GET')
        command = {
          method: EngineMethod.Models,
          payload: { engineId, query: { refresh: url.searchParams.get('refresh') === 'true' } },
        }
      else if (engine[2] === 'conversations' && req.method === 'GET') {
        const query = Object.fromEntries(url.searchParams)
        if (engine[3]) {
          outputFormat = resolveOutputFormat({
            query: readQueryFormat(url.searchParams),
            header: readHeaderFormat(req.headers),
          })
          delete query.format
          projectResult = (value) =>
            projectEngineConversation(value, { engineId, targetFormat: outputFormat })
        }
        command = {
          method: engine[3] ? EngineMethod.ReadConversation : EngineMethod.ListConversations,
          payload: {
            engineId,
            query: {
              ...query,
              ...(engine[3] ? { ref: decodeURIComponent(engine[3]) } : {}),
              publicProfile: true,
            },
          },
        }
      } else if (engine[2] === 'runs' && req.method === 'POST') {
        const body = JSON.parse(await readBody(req))
        if (body.engineId !== undefined && body.engineId !== engineId)
          throw new EngineError('INVALID_REQUEST', 'Path and body engine IDs must match.')
        const request = validateEngineRequest({ ...body, engineId })
        const started = begin(req, `/${req.engineCallerRole || 'api'}${url.pathname}`, request)
        if (started.kind !== 'new') {
          replay(res, started)
          return true
        }
        operation = started.record
        res.setHeader('X-Operation-Id', operation.operationId)
        command = {
          method: EngineMethod.Invoke,
          payload: request,
          runId: operation.operationId,
          ...(operation.installationId ? { installationId: operation.installationId } : {}),
        }
      }
    }
    if (!command) {
      respond(405, {
        error: {
          code: 'INVALID_REQUEST',
          message: 'Unsupported engine method.',
          submission: 'not_attempted',
        },
      })
      return true
    }
    const rawValue = await call(command, req.engineCallerRole || 'api', operation)
    const value = projectResult ? projectResult(rawValue) : rawValue
    if (operation) ledger.complete(operation, value)
    respond(
      operation ? 202 : 200,
      value,
      outputFormat ? { 'X-ChatGPTBox-Output-Format': outputFormat } : {},
    )
  } catch (error) {
    if (operation) {
      if (error.dispatched === false || error.submission === 'not_attempted')
        ledger.abort(operation)
      else ledger.ambiguous(operation, error)
    }
    const serialized = serializeEngineError(
      error instanceof SyntaxError || error instanceof URIError
        ? new EngineError('INVALID_REQUEST', 'Invalid JSON or path encoding.')
        : error,
    )
    respond(serialized.status || 500, {
      error: serialized,
      ...(operation ? { runId: operation.operationId } : {}),
    })
  }
  return true
}
