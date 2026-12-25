import { useEffect, useRef, useState } from 'react'
import Browser from 'webextension-polyfill'
import { v4 as uuidv4 } from 'uuid'
import { getUserConfig } from '../../config/storage.mjs'
import { CONVERSATION_CHAT_PORT, RuntimeMessage } from '../../protocol/messages.mjs'

const STREAM_FLUSH_MS = 64

function monotonicNow() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

function isThrottleableStreamPacket(msg) {
  return Boolean(
    msg &&
      typeof msg === 'object' &&
      typeof msg.answer === 'string' &&
      !msg.done &&
      !msg.error &&
      !msg.session &&
      !msg.accepted &&
      !msg.started &&
      !msg.preparing &&
      !Object.prototype.hasOwnProperty.call(msg, 'finalContent') &&
      !Object.prototype.hasOwnProperty.call(msg, 'outcome'),
  )
}

/**
 * Owns the ConversationCard <-> Background port lifecycle, request admission handshake,
 * 64ms streaming packet throttle, exponential reconnect backoff, and CloseChats / Esc teardown.
 */
export function useCardPortTransport({
  question,
  readOnly,
  persistedSession,
  closeable,
  onClose,
  disconnectOnUnmount,
  dispatchInbound,
  setSession,
  setIsReady,
}) {
  const [port, setPort] = useState(() => Browser.runtime.connect({ name: CONVERSATION_CHAT_PORT }))
  const sentInitialQuestion = useRef(null)
  const initialDispatchGeneration = useRef(0)
  const pendingAdmission = useRef(null)
  const clearingConversation = useRef(false)
  const activeRequestToken = useRef(null)
  const resetStreamThrottleRef = useRef(null)
  const flushPendingStreamRef = useRef(null)
  const onCloseRef = useRef(onClose)
  const disconnectOnUnmountRef = useRef(disconnectOnUnmount)
  const reconnectAttemptsRef = useRef(0)
  const lastDisconnectAtRef = useRef(0)
  onCloseRef.current = onClose
  disconnectOnUnmountRef.current = disconnectOnUnmount

  const postMessage = async ({ session, stop }) => {
    if (stop) {
      const requestToken = activeRequestToken.current
      pendingAdmission.current?.finish(false)
      initialDispatchGeneration.current += 1
      sentInitialQuestion.current = question
      port.postMessage({ stop: true, ...(requestToken ? { requestToken } : {}) })
      return true
    }
    if (!session) return false
    if (clearingConversation.current) return false
    pendingAdmission.current?.finish(false)
    resetStreamThrottleRef.current?.()
    const requestToken = uuidv4()
    activeRequestToken.current = requestToken
    dispatchInbound({ preparing: true })
    if (readOnly) {
      dispatchInbound({ error: 'Reopen saved conversation' })
      return false
    }
    return new Promise((resolve) => {
      const finish = (accepted) => {
        port.onMessage.removeListener(onMessage)
        port.onDisconnect.removeListener(onDisconnect)
        if (pendingAdmission.current?.requestToken === requestToken) pendingAdmission.current = null
        resolve(accepted)
      }
      const onMessage = (message) => {
        if (message.requestToken !== requestToken) return
        if (message.started === true) finish(true)
        else if (message.error || message.done === true) finish(false)
      }
      const onDisconnect = () => {
        finish(false)
        dispatchInbound({
          error:
            'The connection closed before completion could be confirmed. Keep the question and inspect the original conversation before retrying.',
        })
      }
      pendingAdmission.current = { requestToken, finish }
      port.onMessage.addListener(onMessage)
      port.onDisconnect.addListener(onDisconnect)
      try {
        port.postMessage({
          session,
          ...(persistedSession ? { localSession: true } : {}),
          requestToken,
        })
      } catch (error) {
        finish(false)
        dispatchInbound({ error: error.message || String(error) })
      }
    })
  }

  useEffect(() => {
    let disposed = false
    let reconnectTimer = null

    const portListener = () => {
      if (disposed) return
      flushPendingStreamRef.current?.()
      resetStreamThrottleRef.current?.()
      initialDispatchGeneration.current += 1
      activeRequestToken.current = null
      pendingAdmission.current?.finish(false)
      dispatchInbound({
        error:
          'The connection closed before completion could be confirmed. Keep the question and inspect the original conversation before retrying.',
      })
      const now = Date.now()
      if (now - lastDisconnectAtRef.current > 5000) {
        reconnectAttemptsRef.current = 0
      }
      lastDisconnectAtRef.current = now
      const attempt = reconnectAttemptsRef.current
      reconnectAttemptsRef.current = attempt + 1
      const tryReconnect = () => {
        if (disposed) return
        if (typeof Browser.runtime?.connect !== 'function') return
        try {
          setPort(Browser.runtime.connect({ name: CONVERSATION_CHAT_PORT }))
        } catch {
          // Extension context invalidated or runtime unavailable; stop reconnecting.
        }
      }
      if (attempt === 0) {
        tryReconnect()
      } else if (attempt < 5) {
        const delay = Math.min(500 * 2 ** (attempt - 1), 8000)
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null
          tryReconnect()
        }, delay)
      }
      setIsReady(true)
    }

    port.onDisconnect.addListener(portListener)
    return () => {
      disposed = true
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      pendingAdmission.current?.finish(false)
      port.onDisconnect.removeListener(portListener)
      if (disconnectOnUnmountRef.current) port.disconnect()
    }
  }, [port])

  useEffect(() => {
    if (!closeable) return () => {}
    let disposed = false
    const closeChatsMessageListener = (message) => {
      if (disposed) return
      if (message.type === RuntimeMessage.CloseChats) {
        disposed = true
        port.disconnect()
        Browser.runtime.onMessage.removeListener(closeChatsMessageListener)
        window.removeEventListener('keydown', closeChatsEscListener)
        if (onCloseRef.current) onCloseRef.current()
      }
    }
    const closeChatsEscListener = async (e) => {
      if (e.key === 'Escape' && (await getUserConfig()).allowEscToCloseAll) {
        if (disposed) return
        closeChatsMessageListener({ type: RuntimeMessage.CloseChats })
      }
    }

    Browser.runtime.onMessage.addListener(closeChatsMessageListener)
    window.addEventListener('keydown', closeChatsEscListener)
    return () => {
      disposed = true
      Browser.runtime.onMessage.removeListener(closeChatsMessageListener)
      window.removeEventListener('keydown', closeChatsEscListener)
    }
  }, [port, closeable])

  useEffect(() => {
    let pendingStreamMsg = null
    let streamTimer = null
    let lastStreamDispatchAt = -Infinity

    const resetStreamThrottle = () => {
      if (streamTimer !== null) {
        clearTimeout(streamTimer)
        streamTimer = null
      }
      pendingStreamMsg = null
      lastStreamDispatchAt = -Infinity
    }
    resetStreamThrottleRef.current = resetStreamThrottle

    const flushPendingStream = () => {
      if (streamTimer !== null) {
        clearTimeout(streamTimer)
        streamTimer = null
      }
      if (!pendingStreamMsg) return
      const next = pendingStreamMsg
      pendingStreamMsg = null
      const activeToken = activeRequestToken.current
      if (next?.requestToken && next.requestToken !== activeToken) return
      if (activeToken && !next?.requestToken) return
      lastStreamDispatchAt = monotonicNow()
      dispatchInbound(next)
    }
    flushPendingStreamRef.current = flushPendingStream

    const listener = (msg) => {
      reconnectAttemptsRef.current = 0
      const activeToken = activeRequestToken.current
      if (msg?.requestToken && msg.requestToken !== activeToken) return
      if (activeToken && !msg?.requestToken) return
      if (isThrottleableStreamPacket(msg)) {
        const now = monotonicNow()
        const elapsed = now - lastStreamDispatchAt
        if (streamTimer === null && elapsed >= STREAM_FLUSH_MS) {
          lastStreamDispatchAt = now
          dispatchInbound(msg)
        } else {
          pendingStreamMsg = msg
          if (streamTimer === null) {
            const delay = Math.min(STREAM_FLUSH_MS, Math.max(0, STREAM_FLUSH_MS - elapsed))
            streamTimer = setTimeout(flushPendingStream, delay)
          }
        }
        return
      }
      flushPendingStream()
      dispatchInbound(msg)
    }
    port.onMessage.addListener(listener)
    return () => {
      resetStreamThrottle()
      if (resetStreamThrottleRef.current === resetStreamThrottle) {
        resetStreamThrottleRef.current = null
      }
      if (flushPendingStreamRef.current === flushPendingStream) {
        flushPendingStreamRef.current = null
      }
      port.onMessage.removeListener(listener)
    }
  }, [port, dispatchInbound, setSession])

  return {
    port,
    postMessage,
    sentInitialQuestion,
    initialDispatchGeneration,
    clearingConversation,
    activeRequestToken,
    resetStreamThrottleRef,
  }
}
