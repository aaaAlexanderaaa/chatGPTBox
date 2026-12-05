import PropTypes from 'prop-types'
import Browser from 'webextension-polyfill'
import { useTranslation } from 'react-i18next'
import { SettingRow, SettingSection, Divider } from './SettingComponents.jsx'

function openAdvancedBridge() {
  const url = new URL(window.location.href)
  url.searchParams.set('tab', 'advanced')
  url.hash = 'api-server-bridge'
  window.location.assign(url.toString())
}

export function GrokWebTab({ config, updateConfig }) {
  const { t } = useTranslation()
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

  return (
    <div className="space-y-4">
      <SettingSection
        title={t('Account and login')}
        description={t('Grok Web uses your grok.com session')}
      >
        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex items-center gap-3">
            <span className="font-medium text-sm">{t('Grok (Web)')}</span>
          </div>
          {!signedIn ? (
            <button
              type="button"
              className="text-xs px-2.5 py-1 rounded-md border border-border hover:bg-secondary"
              onClick={() => void Browser.tabs.create({ url: 'https://grok.com/' })}
            >
              {t('Open grok.com to sign in')}
            </button>
          ) : (
            <div className="space-y-1 text-xs text-muted-foreground">
              <p>{t('Signed in to grok.com')}</p>
              {tier ? (
                <p>
                  {t('Grok plan')}: {tier}
                </p>
              ) : null}
              {catalog.length > 0 ? <p>{catalog.join(', ')}</p> : null}
            </div>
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
            {t('Sign in on grok.com so the catalog can be probed. Then enable a subset here.')}
          </p>
        ) : (
          <ul className="space-y-1">
            {catalog.map((slug) => (
              <li key={slug} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={enabled.includes(slug)}
                  onChange={(event) => toggleModel(slug, event.target.checked)}
                />
                <span className="font-mono text-xs">grokweb/{slug}</span>
              </li>
            ))}
          </ul>
        )}
      </SettingSection>

      <p className="text-xs text-muted-foreground">
        {t('Grok Web keeps conversations on grok.com and uses the default grok.com endpoint.')}
      </p>

      <Divider />
      <SettingSection title={t('API Bridge')}>
        <SettingRow
          label={t('Local API endpoints for web engines')}
          hint={t('The bridge itself stays in Privacy, Bridge & Data')}
        >
          <button
            type="button"
            className="text-xs px-2.5 py-1 rounded-md border border-border hover:bg-secondary"
            onClick={openAdvancedBridge}
          >
            {t('Open API Bridge')}
          </button>
        </SettingRow>
      </SettingSection>
    </div>
  )
}

GrokWebTab.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
}
