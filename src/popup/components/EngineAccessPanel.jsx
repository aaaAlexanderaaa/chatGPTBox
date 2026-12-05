import { useEffect, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import { SettingSection } from './SettingComponents.jsx'

const labels = {
  'generation.start': 'Independent questions',
  'conversation.append': 'Continue a verified conversation',
  'conversation.read': 'Read native history',
  'conversation.list': 'List native history',
  'chatgptweb.projects.list': 'List Projects',
  'chatgptweb.attachments.upload': 'Upload images',
  'chatgptweb.history.sync': 'Sync history',
}

const outcomeLabels = {
  unknown: 'Unconfirmed',
  stopped: 'Stopped',
  failed: 'Failed',
  incomplete: 'Incomplete',
  completed: 'Completed',
}

export function EngineAccessPanel() {
  const { t } = useTranslation()
  const [engines, setEngines] = useState([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function request(method, payload) {
    const reply = await Browser.runtime.sendMessage({
      type: RuntimeMessage.EngineRequest,
      data: { method, payload },
    })
    if (!reply?.ok)
      throw new Error(reply?.error?.message || t('The engine runtime is unavailable.'))
    return reply.value
  }

  async function load() {
    const list = await request('engines.list')
    setEngines(Array.isArray(list) ? list : [])
  }

  useEffect(() => {
    void load().catch((cause) => setError(cause.message))
    const changed = (changes) => {
      if (
        Object.keys(changes).some(
          (key) => key.startsWith('engineExposure') || /WebEnabled$/.test(key),
        )
      )
        void load().catch((cause) => setError(cause.message))
    }
    Browser.storage.onChanged.addListener(changed)
    return () => Browser.storage.onChanged.removeListener(changed)
  }, [])

  async function change(engineId, patch, method = 'exposure.set') {
    setBusy(true)
    setError('')
    try {
      const value = await request(method, {
        engineId,
        ...(method === 'engine.review' ? { query: {} } : { patch }),
      })
      if (value?.ok === false)
        throw new Error(value.message || t('The original execution is still unresolved.'))
      await load()
    } catch (cause) {
      setError(cause.message)
    } finally {
      setBusy(false)
    }
  }

  async function releaseRun(runId) {
    setBusy(true)
    setError('')
    try {
      await request('runs.release', { runId })
      await load()
    } catch (cause) {
      setError(cause.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingSection
      title={t('External engine access')}
      description={t(
        'API and MCP share one toggle per engine. Turning access off blocks new requests; existing runs remain available to view or stop. The bridge connection is configured in Privacy, Bridge & Data.',
      )}
    >
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {engines.map((engine) => {
        const supportedOps = [
          ...Object.entries(engine.operations)
            .filter(([name, capability]) => !name.startsWith('run.') && capability.implemented)
            .map(([name]) => name),
          ...(engine.externalExtensionOperations || []),
        ]
        return (
          <fieldset
            key={engine.id}
            disabled={busy}
            className="rounded-xl border border-border p-3 space-y-2"
          >
            <legend className="px-1 text-sm font-medium">{engine.label}</legend>
            <p className="text-xs text-muted-foreground">
              {t(engine.enabled ? 'Engine enabled' : 'Engine disabled')} ·{' '}
              {t(
                engine.readiness.state === 'blocked'
                  ? 'Account or page check required'
                  : 'Account and page are rechecked before sending',
              )}
            </p>
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={engine.exposure.externalEnabled}
                onChange={(event) =>
                  void change(engine.id, { externalEnabled: event.target.checked })
                }
              />
              {t('Allow external API access')}
            </label>
            <p className="text-xs text-muted-foreground">
              {t('Supported operations')}:{' '}
              {supportedOps.map((name) => t(labels[name] || name)).join(' · ')}
            </p>
            {engine.unresolvedRuns.length > 0 && (
              <div className="text-xs space-y-2 border-t border-border pt-2">
                <p>
                  {t(
                    'An earlier request has an unconfirmed outcome. Check the website or release the hold to allow new work.',
                  )}
                </p>
                <ul className="space-y-1">
                  {engine.unresolvedRuns.map((run) => (
                    <li key={run.runId} className="flex items-center justify-between gap-2">
                      <span className="font-mono break-all">
                        {run.runId} · {t(outcomeLabels[run.outcome] || run.outcome || 'Unconfirmed')}
                      </span>
                      <button
                        type="button"
                        className="min-h-6 px-2 py-1 rounded border border-border shrink-0"
                        onClick={() => void releaseRun(run.runId)}
                      >
                        {t('Release')}
                      </button>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="px-3 py-1 rounded border border-border"
                  onClick={() => void change(engine.id, null, 'engine.review')}
                >
                  {t('Check and allow new work')}
                </button>
              </div>
            )}
          </fieldset>
        )
      })}
    </SettingSection>
  )
}
