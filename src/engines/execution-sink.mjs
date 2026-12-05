// Structured execution channel for native web engine transports.
// Replaces the synthetic FakePort bridge between engine adapters and native
// proxy/tab runners while remaining compatible with legacy Port mocks in tests.

import { isProviderAdmissionMessage } from '../protocol/messages.mjs'
import { serializeEngineError } from './contract.mjs'

/**
 * Normalize either a structured ExecutionChannel ({ emit, onCancel, isCancelled })
 * or a browser/test runtime Port ({ postMessage, onMessage, onDisconnect }) into
 * one minimal transport sink interface.
 */
export function normalizeExecutionSink(sinkOrPort) {
  if (sinkOrPort && sinkOrPort.__normalizedExecutionSink) return sinkOrPort
  if (sinkOrPort && typeof sinkOrPort.emit === 'function') {
    let closed = false
    return {
      __normalizedExecutionSink: true,
      raw: sinkOrPort,
      emit(packet) {
        if (!closed) sinkOrPort.emit(packet)
      },
      onCancel(listener) {
        if (typeof sinkOrPort.onCancel === 'function') {
          return sinkOrPort.onCancel(listener) || (() => {})
        }
        return () => {}
      },
      onDisconnect() {
        return () => {}
      },
      isCancelled() {
        return typeof sinkOrPort.isCancelled === 'function' ? sinkOrPort.isCancelled() === true : false
      },
      isClosed() {
        return closed
      },
      markClosed() {
        closed = true
      },
    }
  }

  const port = sinkOrPort || {}
  return {
    __normalizedExecutionSink: true,
    raw: port,
    emit(packet) {
      if (!port._isClosed && typeof port.postMessage === 'function') {
        port.postMessage(packet)
      }
    },
    onCancel(listener) {
      if (typeof listener !== 'function' || !port.onMessage?.addListener) return () => {}
      const handler = (message) => {
        if (message?.stop) listener()
      }
      port.onMessage.addListener(handler)
      return () => {
        try {
          port.onMessage?.removeListener?.(handler)
        } catch {
          /* ignore */
        }
      }
    },
    onDisconnect(listener) {
      if (typeof listener !== 'function' || !port.onDisconnect?.addListener) return () => {}
      port.onDisconnect.addListener(listener)
      return () => {
        try {
          port.onDisconnect?.removeListener?.(listener)
        } catch {
          /* ignore */
        }
      }
    },
    isCancelled() {
      return port.__stopRequested === true || port.__uiPort?.__stopRequested === true
    },
    isClosed() {
      return port._isClosed === true
    },
    markClosed() {
      port._isClosed = true
    },
  }
}

/**
 * Compatibility adapter ONLY for unit tests that inject mock legacy providers
 * with `provider.run({ session, port, config })`. Production transports take
 * `channel` directly without constructing any Port shim.
 */
export function createPortCompatibilityAdapter(channel) {
  const stopListeners = new Set()
  const removeCancel = channel.onCancel(() => {
    for (const listener of stopListeners) listener({ stop: true })
  })
  return {
    port: {
      _isClosed: false,
      get __stopRequested() {
        return channel.isCancelled()
      },
      onMessage: {
        addListener: (listener) => stopListeners.add(listener),
        removeListener: (listener) => stopListeners.delete(listener),
      },
      onDisconnect: {
        addListener: () => {},
        removeListener: () => {},
      },
      postMessage(packet) {
        channel.emit(packet)
      },
      disconnect() {
        this._isClosed = true
      },
    },
    dispose() {
      removeCancel()
      stopListeners.clear()
    },
  }
}

/**
 * Create a structured ExecutionChannel bridging a native transport back to
 * the common engine runtime (`context.report`, `context.onCancel`, `context.isCancelled`).
 */
export function createEngineExecutionChannel({
  definition,
  session,
  context,
  onPacket,
  nativeSessionReference,
  outputFormat,
}) {
  let terminal
  let latestAnswer = ''
  let latestSession = session
  let accepted = false
  let lastReference = ''
  const cancelListeners = new Set()

  const report = (event) => {
    void context.report(event).catch(() => {})
  }

  const removeContextCancel = context.onCancel(() => {
    for (const listener of [...cancelListeners]) {
      try {
        listener()
      } catch {
        /* ignore */
      }
    }
  })

  const channel = {
    emit(packet) {
      if (!packet || typeof packet !== 'object') return
      if (packet.session) latestSession = { ...latestSession, ...packet.session }
      onPacket?.(packet, latestSession)
      const nativeRef = nativeSessionReference(latestSession)
      const referenceSignature = JSON.stringify(nativeRef)
      if (nativeRef && referenceSignature !== lastReference) {
        lastReference = referenceSignature
        report({ type: 'reference', nativeRef })
      }
      if (!accepted && isProviderAdmissionMessage(packet)) {
        accepted = true
        report({
          type: 'accepted',
          evidence: { kind: packet.accepted ? 'provider-acceptance' : 'correlated-output' },
          nativeRef,
        })
      }
      if (typeof packet.answer === 'string' && packet.answer) {
        latestAnswer = packet.answer
        report({
          type: 'preview',
          output: {
            version: 1,
            format: outputFormat(definition.id, latestSession),
            content: latestAnswer,
          },
        })
      }
      if (packet.error) {
        const submission = packet.dispatched === false ? 'not_attempted' : 'possibly_submitted'
        terminal = {
          outcome: submission === 'not_attempted' ? 'failed' : 'unknown',
          submission,
          error: serializeEngineError(new Error(packet.error), { submission }),
          nativeRef,
        }
      } else if (packet.done) {
        const final = typeof packet.finalContent === 'string' ? packet.finalContent : latestAnswer
        terminal = {
          outcome: packet.outcome || 'unknown',
          submission: accepted ? 'accepted' : 'possibly_submitted',
          nativeRef,
          ...(packet.outcome === 'completed' && final
            ? {
                finalOutput: {
                  version: 1,
                  format: outputFormat(definition.id, latestSession),
                  content: final,
                  metadata: {
                    conversationId: latestSession.conversationId || null,
                    messageId: latestSession.messageId || context.runId,
                    ...(definition.id === 'geminiweb'
                      ? {
                          serverTurnId: latestSession.geminiWebServerTurnId || null,
                          responseId: latestSession.geminiWebResponseId || null,
                          responseTimestamp: latestSession.geminiWebResponseTimestamp || null,
                        }
                      : {}),
                    thoughtDurationSec:
                      latestSession.chatgptWebResponseDiagnostics?.reasoningDurationSeconds ?? null,
                  },
                },
              }
            : {}),
          ...(latestAnswer
            ? {
                partialOutput: {
                  version: 1,
                  format: outputFormat(definition.id, latestSession),
                  content: latestAnswer,
                },
              }
            : {}),
        }
      } else {
        report({ type: 'progress', packet })
      }
    },
    onCancel(listener) {
      if (typeof listener !== 'function') return () => {}
      cancelListeners.add(listener)
      return () => {
        cancelListeners.delete(listener)
      }
    },
    isCancelled() {
      return context.isCancelled()
    },
    hasTerminal() {
      return Boolean(terminal)
    },
    dispose() {
      removeContextCancel()
      cancelListeners.clear()
    },
    finalize() {
      context.legacySessionResult = latestSession
      return (
        terminal || {
          outcome: context.isCancelled() ? 'stopped' : 'unknown',
          submission: 'possibly_submitted',
          nativeRef: nativeSessionReference(latestSession),
        }
      )
    },
  }

  return channel
}
