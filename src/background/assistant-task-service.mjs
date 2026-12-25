import Browser from 'webextension-polyfill'
import { v4 as uuidv4 } from 'uuid'
import { getUserConfig, setUserConfig } from '../config/storage.mjs'
import { initSession } from '../services/init-session.mjs'
import { createSession, getSession, updateSession } from '../services/local-session.mjs'
import {
  createAssistantTaskStore,
  incrementDomainFunctionUsage,
  isAssistantTaskActive,
  normalizeSourceUrl,
  resolveDualTrackEngine,
} from '../services/assistant-tasks.mjs'
import { ASSISTANT_TASK_PORT } from '../protocol/messages.mjs'
import { applyActionBadge, setUnreadTasksCount } from './action-badge.mjs'
import { isExtensionPageSender, isExtensionSender } from './sender-trust.mjs'

const MAX_PERSISTED_TASK_MATERIAL_CHARS = 4000
const MAX_PERSISTED_TASK_PROMPT_CHARS = 4000
const MAX_PERSISTED_SNAPSHOT_QUESTION_CHARS = 4000
const DEFAULT_STREAM_FLUSH_INTERVAL_MS = 1500
const MV3_KEEPALIVE_INTERVAL_MS = 20000

function trimPersistedText(value, maxChars) {
  if (typeof value !== 'string') return ''
  return value.length > maxChars ? value.slice(0, maxChars) : value
}

function stripAttachmentBytes(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) return null
  return attachments.map((item) => ({
    type: item?.type || 'image',
    name: item?.name || 'image',
    mimeType: item?.mimeType || '',
    width: item?.width || null,
    height: item?.height || null,
  }))
}

function stripSessionAttachmentBytes(session) {
  if (!session || typeof session !== 'object') return session
  const next = { ...session }
  if (Array.isArray(next.attachments) && next.attachments.length > 0) {
    next.attachments = stripAttachmentBytes(next.attachments)
  }
  if (
    typeof next.question === 'string' &&
    next.question.length > MAX_PERSISTED_SNAPSHOT_QUESTION_CHARS
  ) {
    next.question = next.question.slice(0, MAX_PERSISTED_SNAPSHOT_QUESTION_CHARS)
  }
  return next
}

function createVirtualPort(sender) {
  const messageListeners = new Set()
  const disconnectListeners = new Set()
  const outboundListeners = new Set()
  let disconnected = false

  return {
    name: 'assistant-task-virtual',
    sender,
    __stopRequested: false,
    postMessage(packet) {
      for (const listener of outboundListeners) {
        try {
          listener(packet)
        } catch {
          // ignore subscriber errors
        }
      }
    },
    disconnect() {
      if (disconnected) return
      disconnected = true
      for (const listener of disconnectListeners) {
        try {
          listener()
        } catch {
          // ignore
        }
      }
    },
    onMessage: {
      addListener(fn) {
        messageListeners.add(fn)
      },
      removeListener(fn) {
        messageListeners.delete(fn)
      },
    },
    onDisconnect: {
      addListener(fn) {
        disconnectListeners.add(fn)
      },
      removeListener(fn) {
        disconnectListeners.delete(fn)
      },
    },
    _onOutbound(fn) {
      outboundListeners.add(fn)
      return () => outboundListeners.delete(fn)
    },
    _requestStop() {
      this.__stopRequested = true
      for (const listener of messageListeners) {
        try {
          listener({ stop: true })
        } catch {
          // ignore
        }
      }
    },
  }
}

function classifyPhase(packet, currentStatus) {
  if (packet?.done) {
    if (packet.outcome === 'stopped') return 'stopped'
    if (packet.outcome === 'incomplete') return 'incomplete'
    if (packet.outcome === 'failed' || packet.error) return 'failed'
    return 'completed'
  }
  if (typeof packet?.answer === 'string' && packet.answer.length > 0) {
    if (/<think>[\s\S]*$/i.test(packet.answer) && !/<\/think>/i.test(packet.answer)) {
      return 'thinking'
    }
    return 'streaming'
  }
  if (packet?.accepted || packet?.started) return 'submitted'
  return currentStatus || 'preparing'
}

export function createAssistantTaskService({
  executeApi,
  providerCtx = {},
  browser = Browser,
  store = createAssistantTaskStore(browser.storage?.local),
  sessionStore = { createSession, getSession, updateSession },
  streamFlushIntervalMs = DEFAULT_STREAM_FLUSH_INTERVAL_MS,
} = {}) {
  const activeRunners = new Map() // taskId -> { virtualPort, cancel, getLiveState }
  const startingTaskIds = new Set()
  const subscribers = new Set() // live UI ports subscribed to ASSISTANT_TASK_PORT
  const watchedTaskIds = new Map() // port -> Set<taskId>
  const privilegedPorts = new WeakSet() // extension-page ports allowed to view global inbox
  let keepaliveTimer = null

  const updateKeepalive = () => {
    if (activeRunners.size > 0 && !keepaliveTimer) {
      // Keep the MV3 service worker alive while background assistant tasks run.
      keepaliveTimer = setInterval(() => {
        void Promise.resolve()
          .then(() => browser.runtime?.getPlatformInfo?.())
          .catch(() => {})
      }, MV3_KEEPALIVE_INTERVAL_MS)
    } else if (activeRunners.size === 0 && keepaliveTimer) {
      clearInterval(keepaliveTimer)
      keepaliveTimer = null
    }
  }

  const updateBadgeFromStore = async () => {
    try {
      const tasks = await store.list()
      const unread = tasks.filter((item) => item.unread && !isAssistantTaskActive(item)).length
      const badgeApi = browser.action || browser.browserAction
      applyActionBadge(badgeApi, setUnreadTasksCount(unread))
    } catch {
      // ignore badge failures in non-browser test envs
    }
  }

  const broadcast = (event, targetTaskId = null) => {
    const resolvedTaskId = targetTaskId || event?.taskId || event?.task?.taskId || null
    for (const port of subscribers) {
      const isPrivileged = privilegedPorts.has(port)
      if (!isPrivileged) {
        // Content-script ports may only receive updates for tasks they explicitly watch.
        const watched = watchedTaskIds.get(port)
        if (!resolvedTaskId || !watched?.has(resolvedTaskId)) continue
      }
      try {
        port.postMessage(event)
      } catch {
        subscribers.delete(port)
        watchedTaskIds.delete(port)
      }
    }
  }

  const buildTaskTurnAnswer = (task) => {
    if (!task) return ''
    if (task.status === 'completed') return task.finalContent || task.answer || ''
    if (task.answer) return task.answer
    if (task.status === 'stopped') return 'Stopped before completion.'
    if (task.status === 'failed' || task.status === 'incomplete') {
      return task.error || 'The background task did not complete.'
    }
    return ''
  }

  const syncHandedOffSession = async (task, { terminal = false } = {}) => {
    if (!task?.sessionId || typeof sessionStore?.getSession !== 'function') return null
    try {
      const lookup = await sessionStore.getSession(task.sessionId)
      const saved = lookup?.session
      if (!saved) return null
      const taskQuestion = task.displayPrompt || task.prompt || ''
      const nextAnswer = buildTaskTurnAnswer(task)
      const records = Array.isArray(saved.conversationRecords)
        ? saved.conversationRecords.map((item) => ({ ...item }))
        : []
      if (records.length === 0 && taskQuestion) {
        records.push({ question: taskQuestion, answer: nextAnswer })
      } else if (records.length > 0 && (!taskQuestion || records[0].question === taskQuestion)) {
        records[0] = { ...records[0], answer: nextAnswer }
      }
      const snapshot =
        task.sessionSnapshot && typeof task.sessionSnapshot === 'object'
          ? task.sessionSnapshot
          : null
      const canMergeRemoteIds =
        snapshot &&
        (saved.remoteBindingGeneration || null) === (snapshot.remoteBindingGeneration || null) &&
        saved.modelName === snapshot.modelName
      const nextSession = {
        ...saved,
        ...(canMergeRemoteIds
          ? {
              ...(snapshot.conversationId ? { conversationId: snapshot.conversationId } : {}),
              ...(snapshot.parentMessageId ? { parentMessageId: snapshot.parentMessageId } : {}),
              ...(snapshot.messageId ? { messageId: snapshot.messageId } : {}),
              ...(snapshot.previousResponseID
                ? { previousResponseID: snapshot.previousResponseID }
                : {}),
              ...(snapshot.engineConversationRef
                ? { engineConversationRef: snapshot.engineConversationRef }
                : {}),
              ...(snapshot.engineConversationRevision != null
                ? { engineConversationRevision: snapshot.engineConversationRevision }
                : {}),
            }
          : {}),
        conversationRecords: records,
        handedOffTaskId: terminal ? null : task.taskId,
      }
      await sessionStore.updateSession(nextSession)
      broadcast({
        type: 'task_session_synced',
        taskId: task.taskId,
        sessionId: task.sessionId,
        task,
      })
      return nextSession
    } catch {
      return null
    }
  }
  const isTaskCurrentlyWatched = (taskId) => {
    for (const set of watchedTaskIds.values()) {
      if (set.has('*') || set.has(taskId)) return true
    }
    return false
  }

  const startTask = async (payload = {}, sender = null) => {
    if (sender && !isExtensionSender(sender, browser)) {
      throw new Error('Assistant task creation requires an extension sender')
    }
    const isPrivileged = !sender || isExtensionPageSender(sender, browser)
    const taskId =
      isPrivileged && typeof payload.taskId === 'string' && payload.taskId.trim()
        ? payload.taskId.trim()
        : uuidv4()
    if (activeRunners.has(taskId) || startingTaskIds.has(taskId)) {
      throw new Error(`Assistant task "${taskId}" is already active`)
    }
    startingTaskIds.add(taskId)
    try {
      const config = await getUserConfig()
      const sourceUrl =
        typeof payload.sourceUrl === 'string' && payload.sourceUrl
          ? payload.sourceUrl
          : sender?.tab?.url || ''
      const sourceTitle =
        typeof payload.sourceTitle === 'string' && payload.sourceTitle
          ? payload.sourceTitle
          : sender?.tab?.title || ''
      let hostname = ''
      try {
        hostname = sourceUrl ? new URL(sourceUrl).hostname : ''
      } catch {
        hostname = ''
      }

      const resolved = resolveDualTrackEngine({
        intent: payload.intent || '',
        scope: payload.scope || 'selection',
        output: payload.output || 'chat',
        fnEngine: payload.fnEngine || '',
        siteEngine: payload.siteEngine || '',
        temporaryEngine: payload.engine || '',
        hostname,
        config,
      })

      const question = typeof payload.prompt === 'string' ? payload.prompt : ''
      const displayPrompt =
        typeof payload.displayPrompt === 'string' && payload.displayPrompt.trim()
          ? payload.displayPrompt.trim()
          : question.slice(0, 240)
      if (!question.trim()) {
        throw new Error('Prompt is required to start an assistant task')
      }

      const session = initSession({
        question,
        modelName: resolved.engine,
        extraCustomModelName: config.customModelName,
        sourceUrl,
        sourceTitle,
        attachments: Array.isArray(payload.attachments) ? payload.attachments : null,
      })
      session.question = question

      const initialRecord = await store.upsert({
        taskId,
        tabId: Number.isInteger(sender?.tab?.id)
          ? sender.tab.id
          : isPrivileged
          ? payload.tabId ?? null
          : null,
        sourceUrl,
        sourceUrlNormalized: normalizeSourceUrl(sourceUrl),
        sourceTitle,
        scope: payload.scope || 'selection',
        output: payload.output || 'chat',
        functionId: payload.functionId || '',
        functionName: payload.functionName || '',
        engine: resolved.engine,
        track: resolved.track,
        alternateEngine: resolved.alternateEngine,
        displayPrompt,
        prompt: trimPersistedText(question, MAX_PERSISTED_TASK_PROMPT_CHARS),
        material: trimPersistedText(payload.material, MAX_PERSISTED_TASK_MATERIAL_CHARS),
        attachments: stripAttachmentBytes(payload.attachments),
        status: 'preparing',
        outcome: null,
        startedAt: Date.now(),
        completedAt: null,
        answer: '',
        finalContent: null,
        error: '',
        errorCode: '',
        unread: false,
        sessionId: null,
        sessionSnapshot: stripSessionAttachmentBytes(session),
      })

      broadcast({ type: 'task_update', task: initialRecord })

      if (payload.functionId) {
        const nextUsage = incrementDomainFunctionUsage(
          config.functionUsageByDomain,
          hostname,
          payload.functionId,
        )
        void setUserConfig({ functionUsageByDomain: nextUsage }).catch(() => {})
      }

      const virtualPort = createVirtualPort(
        sender || {
          id: browser.runtime?.id,
          url: browser.runtime?.getURL?.('IndependentPanel.html'),
        },
      )
      let latestAnswer = ''
      let latestStatus = 'preparing'
      let latestSession = session
      let lastFlushedAnswer = ''
      let lastFlushedStatus = 'preparing'
      let finished = false
      let flushTimer = null

      const flushPartial = async () => {
        flushTimer = null
        if (finished) return
        if (latestStatus === lastFlushedStatus && latestAnswer === lastFlushedAnswer) return
        lastFlushedStatus = latestStatus
        lastFlushedAnswer = latestAnswer
        // Persist only compact streaming progress; heavy sessionSnapshot writes happen at start/finalize.
        const updated = await store.patch(taskId, {
          status: latestStatus,
          answer: latestAnswer,
        })
        if (updated) broadcast({ type: 'task_update', task: updated })
      }

      const scheduleFlush = () => {
        if (flushTimer || finished) return
        flushTimer = setTimeout(() => {
          void flushPartial().catch(() => {})
        }, streamFlushIntervalMs)
      }

      const finalize = async (patch) => {
        if (finished) return
        finished = true
        if (flushTimer) {
          clearTimeout(flushTimer)
          flushTimer = null
        }
        activeRunners.delete(taskId)
        updateKeepalive()
        const watched = isTaskCurrentlyWatched(taskId)
        const updated = await store.patch(taskId, {
          ...patch,
          completedAt: Date.now(),
          unread: !watched,
          sessionSnapshot: stripSessionAttachmentBytes(latestSession),
        })
        if (updated) {
          if (updated.sessionId) {
            await syncHandedOffSession(updated, { terminal: true })
          }
          broadcast({ type: 'task_update', task: updated })
        }
        await updateBadgeFromStore()
      }

      virtualPort._onOutbound((packet) => {
        if (!packet || typeof packet !== 'object') return
        if (packet.session) {
          latestSession = { ...latestSession, ...packet.session }
        }
        if (typeof packet.answer === 'string' && packet.answer.length > 0) {
          latestAnswer = packet.answer
        }
        const nextStatus = classifyPhase(packet, latestStatus)
        const phaseChanged = nextStatus !== latestStatus
        latestStatus = nextStatus

        // Always stream immediately to live subscribers for low-latency UI
        broadcast({
          type: 'task_packet',
          taskId,
          status: latestStatus,
          packet,
        })

        if (packet.done) {
          const finalText =
            typeof packet.finalContent === 'string' && packet.finalContent.length > 0
              ? packet.finalContent
              : latestAnswer
          void finalize({
            status: nextStatus,
            outcome:
              packet.outcome ||
              (packet.error ? 'failed' : nextStatus === 'completed' ? 'completed' : nextStatus),
            answer: finalText || latestAnswer,
            finalContent: nextStatus === 'completed' ? finalText || latestAnswer : null,
            error: packet.error || '',
            errorCode: packet.errorCode || '',
          })
        } else if (phaseChanged) {
          void flushPartial().catch(() => {})
        } else {
          scheduleFlush()
        }
      })

      activeRunners.set(taskId, {
        virtualPort,
        cancel() {
          virtualPort._requestStop()
        },
        getLiveState() {
          return {
            answer: latestAnswer,
            status: latestStatus,
            sessionSnapshot: stripSessionAttachmentBytes(latestSession),
          }
        },
      })
      updateKeepalive()

      // Fire and track asynchronously so caller immediately receives taskId receipt
      void (async () => {
        try {
          await executeApi(session, virtualPort, config, providerCtx)
          if (!finished) {
            const stopped = virtualPort.__stopRequested === true
            await finalize({
              status: stopped ? 'stopped' : 'incomplete',
              outcome: stopped ? 'stopped' : 'incomplete',
              answer: latestAnswer,
              finalContent: null,
            })
          }
        } catch (error) {
          await finalize({
            status: 'failed',
            outcome: 'failed',
            answer: latestAnswer,
            finalContent: null,
            error: error?.message || String(error),
            errorCode: error?.code || '',
          })
        }
      })()

      return initialRecord
    } finally {
      startingTaskIds.delete(taskId)
    }
  }

  const cancelTask = async (taskId) => {
    const runner = activeRunners.get(taskId)
    if (runner) {
      runner.cancel()
      return { ok: true, cancelling: true }
    }
    const existing = await store.get(taskId)
    if (existing && isAssistantTaskActive(existing)) {
      const updated = await store.patch(taskId, {
        status: 'stopped',
        outcome: 'stopped',
        completedAt: Date.now(),
      })
      if (updated) broadcast({ type: 'task_update', task: updated })
    }
    return { ok: true, cancelling: false }
  }

  const handoffTaskToSession = async (taskId) => {
    const task = await store.get(taskId)
    if (!task) throw new Error('Assistant task not found')
    if (task.sessionId) {
      if (!isAssistantTaskActive(task)) {
        await syncHandedOffSession(task, { terminal: true })
      }
      await store.markRead(taskId)
      await updateBadgeFromStore()
      return { sessionId: task.sessionId, task }
    }
    const liveState = activeRunners.get(taskId)?.getLiveState?.()
    const effectiveTask = liveState
      ? {
          ...task,
          answer: liveState.answer || task.answer,
          sessionSnapshot: liveState.sessionSnapshot || task.sessionSnapshot,
        }
      : task
    const baseSession =
      effectiveTask.sessionSnapshot && typeof effectiveTask.sessionSnapshot === 'object'
        ? { ...effectiveTask.sessionSnapshot }
        : initSession({
            modelName: effectiveTask.engine,
            sourceUrl: effectiveTask.sourceUrl,
            sourceTitle: effectiveTask.sourceTitle,
          })
    const existingRecords = Array.isArray(baseSession.conversationRecords)
      ? [...baseSession.conversationRecords]
      : []
    const finalAnswer = buildTaskTurnAnswer(effectiveTask)
    if (existingRecords.length === 0 && (task.displayPrompt || task.prompt)) {
      existingRecords.push({
        question: task.displayPrompt || task.prompt,
        answer: finalAnswer,
      })
    }
    const sessionId = uuidv4()
    const stillActive = isAssistantTaskActive(task)
    const storedSession = {
      ...baseSession,
      sessionId,
      sessionName:
        task.functionName && task.sourceTitle
          ? `${task.functionName} · ${task.sourceTitle}`.slice(0, 80)
          : (task.displayPrompt || task.sourceTitle || new Date().toLocaleString()).slice(0, 80),
      sourceUrl: task.sourceUrl || null,
      sourceTitle: task.sourceTitle || null,
      conversationRecords: existingRecords,
      handedOffTaskId: stillActive ? taskId : null,
      autoClean: false,
    }
    await sessionStore.createSession(storedSession)
    const updated = await store.patch(taskId, { sessionId, unread: false })
    if (updated) {
      if (!isAssistantTaskActive(updated)) {
        // Race guard: task settled while createSession was in flight.
        await syncHandedOffSession(updated, { terminal: true })
      }
      broadcast({ type: 'task_update', task: updated })
    }
    await updateBadgeFromStore()
    return { sessionId, task: updated || task }
  }

  const handleTaskPort = (port) => {
    if (port?.name !== ASSISTANT_TASK_PORT) return false
    if (!port.sender || !isExtensionSender(port.sender, browser)) {
      try {
        port.disconnect()
      } catch {
        // ignore
      }
      return true
    }
    const isPrivileged = Boolean(port.sender && isExtensionPageSender(port.sender, browser))
    const senderTabId = port.sender?.tab?.id
    if (isPrivileged) privilegedPorts.add(port)
    subscribers.add(port)
    watchedTaskIds.set(port, new Set())
    const pendingWatches = new Set()

    if (isPrivileged) {
      void store.list().then((tasks) => {
        try {
          port.postMessage({ type: 'tasks_snapshot', tasks })
        } catch {
          // port already closed
        }
      })
    }

    port.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== 'object') return
      const watched = watchedTaskIds.get(port)
      if (msg.type === 'watch' && watched) {
        if (msg.taskId && msg.taskId !== '*') {
          const requestedTaskId = String(msg.taskId)
          if (isPrivileged) {
            watched.add(requestedTaskId)
            void store.get(requestedTaskId).then((task) => {
              if (!task) return
              try {
                port.postMessage({ type: 'task_update', task })
              } catch {
                // ignore
              }
            })
            void store.markRead(requestedTaskId).then(updateBadgeFromStore)
          } else if (Number.isInteger(senderTabId)) {
            pendingWatches.add(requestedTaskId)
            void store.get(requestedTaskId).then((task) => {
              if (!pendingWatches.delete(requestedTaskId)) return
              if (!subscribers.has(port) || !task || task.tabId !== senderTabId) return
              watched.add(requestedTaskId)
              try {
                port.postMessage({ type: 'task_update', task })
              } catch {
                // ignore
              }
              void store.markRead(requestedTaskId).then(updateBadgeFromStore)
            })
          }
        } else if (isPrivileged) {
          watched.add('*')
          void store.markRead().then(updateBadgeFromStore)
        }
      } else if (msg.type === 'unwatch' && watched) {
        if (msg.taskId) {
          pendingWatches.delete(String(msg.taskId))
          watched.delete(String(msg.taskId))
        } else {
          pendingWatches.clear()
          watched.delete('*')
        }
      } else if (msg.type === 'mark_read') {
        if (isPrivileged) {
          void store.markRead(msg.taskId).then(updateBadgeFromStore)
        } else if (msg.taskId && Number.isInteger(senderTabId)) {
          const requestedTaskId = String(msg.taskId)
          void store.get(requestedTaskId).then((task) => {
            if (!task || task.tabId !== senderTabId) return
            return store.markRead(requestedTaskId).then(updateBadgeFromStore)
          })
        }
      }
    })

    port.onDisconnect.addListener(() => {
      pendingWatches.clear()
      subscribers.delete(port)
      watchedTaskIds.delete(port)
    })
    return true
  }

  return {
    store,
    startTask,
    cancelTask,
    handoffTaskToSession,
    handleTaskPort,
    async listTasks() {
      return store.list()
    },
    async deleteTask(taskId) {
      await cancelTask(taskId)
      const tasks = await store.remove(taskId)
      broadcast({ type: 'tasks_snapshot', tasks })
      await updateBadgeFromStore()
      return tasks
    },
    async markRead(taskId) {
      const tasks = await store.markRead(taskId)
      broadcast({ type: 'tasks_snapshot', tasks })
      await updateBadgeFromStore()
      return tasks
    },
    async reconcileOrphaned() {
      const tasks = await store.reconcileOrphaned(new Set(activeRunners.keys()))
      await updateBadgeFromStore()
      return tasks
    },
  }
}
