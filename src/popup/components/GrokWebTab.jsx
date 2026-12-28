import PropTypes from 'prop-types'
import { useState } from 'preact/hooks'
import Browser from 'webextension-polyfill'
import { useTranslation } from 'react-i18next'
import { RuntimeMessage } from '../../protocol/messages.mjs'
import { SettingSection, Divider } from './SettingComponents.jsx'

export function GrokWebTab({ config, updateConfig }) {
  const { t } = useTranslation()
  const [probing, setProbing] = useState(false)
  const [probeNotice, setProbeNotice] = useState('')
  const signedIn = config.grokWebSignedIn === true
  const tier = config.grokWebAccountTier || ''
  const catalog = Array.isArray(config.grokWebAccountModels)
    ? config.grokWebAccountModels.filter(Boolean)
    : []
  const enabled = Array.isArray(config.grokWebEnabledModels)
    ? config.grokWebEnabledModels.filter(Boolean)
    : []

  const toggleModel = (slug, on) => {
    const next = on ? [...new Set([...enabled, slug])] : enabled.filter((item) => item !== slug)
    updateConfig({ grokWebEnabledModels: next })
  }

  const refreshProbe = async () => {
    setProbing(true)
    setProbeNotice('')
    try {
      const result = await Browser.runtime.sendMessage({ type: RuntimeMessage.GrokWebProbe })
      if (!result) {
        setProbeNotice(t('Could not reach the background probe. Reload the extension and try again.'))
      } else if (result.ok === false) {
        if (result.reason === 'disabled') {
          setProbeNotice(t('Enable Grok Web first, then try again.'))
        } else if (result.reason === 'busy') {
          setProbeNotice(t('A check is already running. Try again in a moment.'))
        } else {
          setProbeNotice(
            t('Could not reach the background probe. Reload the extension and try again.'),
          )
        }
      } else if (result.hasOpenTab === false) {
        setProbeNotice(t('Open grok.com in a browser tab first, then click Refresh again.'))
      } else if (result.grokWebSignedIn) {
        setProbeNotice(
          t('Detected {{count}} models from your open grok.com tab.', {
            count: Array.isArray(result.grokWebAccountModels)
              ? result.grokWebAccountModels.length
              : 0,
          }),
        )
      } else {
        setProbeNotice(t('grok.com is open, but no signed-in session was detected.'))
      }
    } catch (error) {
      setProbeNotice(error?.message || t('Probe failed.'))
    } finally {
      setProbing(false)
    }
  }

  return (
    <div className="space-y-4">
      <SettingSection
        title={t('Account and login')}
        description={t('Grok Web uses your signed-in grok.com session')}
      >
        <div className="rounded-lg border border-border bg-secondary/25 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-medium text-sm text-foreground">
                {signedIn ? t('Signed in to grok.com') : t('Not signed in')}
              </p>
              {tier && (
                <p className="text-xs text-muted-foreground">
                  {t('Grok plan')}: {tier}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="text-xs px-3 py-1.5 rounded-lg border border-border hover:bg-secondary"
                onClick={() => void Browser.tabs.create({ url: 'https://grok.com/' })}
              >
                {signedIn ? t('Open grok.com') : t('Open grok.com to sign in')}
              </button>
              <button
                type="button"
                disabled={probing}
                className="text-xs px-3 py-1.5 rounded-lg border border-border hover:bg-secondary disabled:opacity-50"
                onClick={() => void refreshProbe()}
              >
                {probing ? t('Checking…') : t('Refresh account & models')}
              </button>
            </div>
          </div>
          {probeNotice && (
            <p role="status" className="text-xs text-muted-foreground">
              {probeNotice}
            </p>
          )}
        </div>
      </SettingSection>

      <Divider />

      <SettingSection
        title={t('Models')}
        description={t('Enabled models appear in pickers as grokweb/<slug>')}
      >
        {catalog.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {t('Sign in on grok.com, then click Refresh account & models to load your catalog.')}
          </p>
        ) : (
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {catalog.map((slug) => (
              <li key={slug}>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enabled.includes(slug)}
                    onChange={(event) => toggleModel(slug, event.target.checked)}
                  />
                  <span className="font-mono text-xs truncate">grokweb/{slug}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </SettingSection>

      <p className="text-xs text-muted-foreground">
        {t('Grok Web keeps conversations on grok.com and uses the default grok.com endpoint.')}
      </p>
    </div>
  )
}

GrokWebTab.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
}
