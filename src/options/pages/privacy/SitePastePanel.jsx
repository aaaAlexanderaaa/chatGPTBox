import PropTypes from 'prop-types'
import { useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import { RuntimeMessage } from '../../../protocol/messages.mjs'
import {
  PRESET_REDACTION_SITES,
  normalizeDomainHost,
  normalizeDomainList,
} from '../../../config/native-chatgpt.mjs'
import { CONFIG_LIMITS } from '../../../config/limits.mjs'
import {
  DisclosureSection,
  NumberRow,
  SettingRow,
  ToggleRow,
} from '../../../popup/components/SettingComponents.jsx'

export function SitePastePanel({
  config,
  chromium,
  protectedSites,
  enabledDetectorCount,
  totalDetectorCount,
  savedGlossaryCount,
  customRegexCount,
  children,
}) {
  const { t } = useTranslation()
  const [toggleSaving, setToggleSaving] = useState(false)
  const [toggleNotice, setToggleNotice] = useState('')
  const [newSiteHost, setNewSiteHost] = useState('')
  const [siteSaving, setSiteSaving] = useState(false)
  const [siteNotice, setSiteNotice] = useState('')

  const handleToggleMaster = async (enabled) => {
    if (toggleSaving || !chromium) return
    setToggleSaving(true)
    setToggleNotice('')
    try {
      await Browser.runtime.sendMessage({
        type: RuntimeMessage.SetNativePasteEnabled,
        data: { enabled },
      })
      setToggleNotice('Reload ChatGPT to apply local paste checking.')
    } catch {
      setToggleNotice(
        'Local paste checking is unconfirmed. Do not rely on it; reload the extension and try again.',
      )
    } finally {
      setToggleSaving(false)
    }
  }

  const updateProtectedSites = async (nextSites) => {
    if (!chromium || siteSaving) return
    const normalized = normalizeDomainList(nextSites)
    setSiteSaving(true)
    setSiteNotice('')
    try {
      const res = await Browser.runtime.sendMessage({
        type: RuntimeMessage.SetRedactionEnabledSites,
        data: { sites: normalized },
      })
      setSiteNotice(
        res?.reloadRequired
          ? t('Saved. Refresh matching tabs so paste checking activates on those pages.')
          : t('Saved.'),
      )
    } catch (error) {
      setSiteNotice(error?.message || t('Could not register paste checking for these sites.'))
    } finally {
      setSiteSaving(false)
    }
  }

  const addCustomHost = () => {
    const host = normalizeDomainHost(newSiteHost)
    if (host) {
      void updateProtectedSites([...protectedSites, host])
      setNewSiteHost('')
    }
  }

  const customProtectedSites = protectedSites.filter(
    (h) => !PRESET_REDACTION_SITES.some((p) => p.host === h),
  )

  return (
    <>
      {/* Master Control & Scope Card */}
      <div className="settings-card space-y-3">
        {chromium ? (
          <ToggleRow
            label={t('Local paste check')}
            hint={t(
              'Scans pasted text locally before inserting into chatgpt.com (Main & Projects).',
            )}
            checked={config.chatgptNativePasteEnabled === true}
            onChange={handleToggleMaster}
          />
        ) : (
          <div className="rounded-lg border border-border bg-secondary/40 px-3.5 py-2.5 text-xs text-muted-foreground">
            {t(
              'Automatic paste interception on chatgpt.com requires Chromium Manifest V3. You can still manage rules and test them in the sandbox below.',
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/60 px-2.5 py-0.5 text-foreground">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                (config.chatgptNativePasteEnabled || protectedSites.length > 0) && chromium
                  ? 'bg-emerald-500'
                  : 'bg-muted-foreground/50'
              }`}
            />
            {protectedSites.length > 0
              ? config.chatgptNativePasteEnabled
                ? t('Scope: chatgpt.com + {{count}} more site(s)', {
                    count: protectedSites.length,
                  })
                : t('Scope: {{count}} protected site(s)', {
                    count: protectedSites.length,
                  })
              : t('Scope: chatgpt.com (Main & Projects)')}
          </span>
          <span className="rounded-full border border-border bg-secondary/40 px-2.5 py-0.5 text-muted-foreground tabular-nums">
            {t('{{count}}/{{total}} built-in detectors', {
              count: enabledDetectorCount,
              total: totalDetectorCount,
            })}
          </span>
          <span className="rounded-full border border-border bg-secondary/40 px-2.5 py-0.5 text-muted-foreground tabular-nums">
            {t('{{glossary}} glossary · {{regex}} regex', {
              glossary: savedGlossaryCount,
              regex: customRegexCount,
            })}
          </span>
        </div>

        {typeof config.chatgptNativePasteActivationError === 'string' &&
          config.chatgptNativePasteActivationError && (
            <p role="alert" className="text-xs text-destructive">
              {t(config.chatgptNativePasteActivationError)}
            </p>
          )}
        {toggleNotice && (
          <p role="status" className="text-xs text-muted-foreground">
            {t(toggleNotice)}
          </p>
        )}
      </div>

      {/* All-Site Paste Protection & Outbound Redaction Policy */}
      <div className="settings-card space-y-4" id="all-site-redaction">
        <div>
          <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {t('All-Site Paste Protection & Outbound Policy')}
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            {t(
              'Extend local paste redaction to other AI websites and guard prompts sent through ChatGPTBox surfaces.',
            )}
          </p>
        </div>

        {chromium ? (
          <div className="space-y-2">
            <div className="text-xs font-medium text-foreground">{t('Protected AI websites')}</div>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_REDACTION_SITES.filter((item) => item.host !== 'chatgpt.com').map((item) => {
                const active = protectedSites.includes(item.host)
                return (
                  <button
                    key={item.host}
                    type="button"
                    disabled={siteSaving}
                    onClick={() =>
                      void updateProtectedSites(
                        active
                          ? protectedSites.filter((h) => h !== item.host)
                          : [...protectedSites, item.host],
                      )
                    }
                    className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                      active
                        ? 'bg-primary/15 border-primary/40 text-primary font-medium'
                        : 'bg-secondary/50 border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {active ? '✓ ' : '+ '}
                    {item.label} ({item.host})
                  </button>
                )
              })}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={newSiteHost}
                disabled={siteSaving}
                onInput={(e) => setNewSiteHost(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addCustomHost()
                  }
                }}
                placeholder={t('Add custom domain (e.g. ai.company.internal)')}
                className="flex-1 h-8 px-2.5 text-xs bg-input border border-border rounded-lg text-foreground"
              />
              <button
                type="button"
                disabled={siteSaving}
                onClick={addCustomHost}
                className="h-8 px-3 text-xs font-medium rounded-lg bg-secondary hover:bg-secondary/80 text-foreground"
              >
                {t('Add')}
              </button>
            </div>

            {customProtectedSites.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {customProtectedSites.map((host) => (
                  <span
                    key={host}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-secondary border border-border text-foreground"
                  >
                    {host}
                    <button
                      type="button"
                      disabled={siteSaving}
                      aria-label={t('Remove')}
                      onClick={() =>
                        void updateProtectedSites(protectedSites.filter((item) => item !== host))
                      }
                      className="text-muted-foreground hover:text-foreground"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}

            {siteNotice && (
              <p role="status" className="text-xs text-muted-foreground pt-1">
                {siteNotice}
              </p>
            )}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t(
              'Automatic webpage paste checking is available on Chromium MV3 builds. Outbound prompt redaction below works in all browsers.',
            )}
          </p>
        )}

        {children}
      </div>
    </>
  )
}

SitePastePanel.propTypes = {
  config: PropTypes.object.isRequired,
  chromium: PropTypes.bool.isRequired,
  protectedSites: PropTypes.arrayOf(PropTypes.string).isRequired,
  enabledDetectorCount: PropTypes.number.isRequired,
  totalDetectorCount: PropTypes.number.isRequired,
  savedGlossaryCount: PropTypes.number.isRequired,
  customRegexCount: PropTypes.number.isRequired,
  children: PropTypes.node,
}

export function PasteBehaviorDrawer({
  richTextPolicy,
  scanLimit,
  updateConfig,
  expandedSection = '',
  openNonce = 0,
}) {
  const { t } = useTranslation()
  const richTextSummary =
    richTextPolicy === 'plain' ? t('Silent plain text') : t('Always review rich text')

  return (
    <DisclosureSection
      id="redaction-advanced"
      title={t('Paste Behavior & Limits')}
      summary={`${richTextSummary} · ${scanLimit.toLocaleString()} ${t('chars')}`}
      forceOpen={expandedSection === 'redaction-advanced'}
      openNonce={openNonce}
    >
      <SettingRow
        label={t('Rich-text paste without matches')}
        hint={t(
          'Choose how formatted text (HTML/RTF) is handled when no sensitive data is detected.',
        )}
      >
        <select
          aria-label={t('Rich-text paste without matches')}
          value={richTextPolicy}
          onChange={(e) =>
            updateConfig({ chatgptNativePasteRichTextPolicy: e.currentTarget.value })
          }
          className="h-9 w-full sm:w-64 max-w-full px-3 text-sm bg-input border border-border rounded-lg text-foreground"
        >
          <option value="plain">{t('Insert plain text silently (Recommended)')}</option>
          <option value="review">{t('Always open review window for rich text')}</option>
        </select>
      </SettingRow>
      <NumberRow
        label={t('Scan length limit')}
        hint={t('Pastes longer than this skip rule scanning and ask for explicit confirmation.')}
        value={scanLimit}
        min={CONFIG_LIMITS.chatgptNativePasteScanLimit.min}
        max={CONFIG_LIMITS.chatgptNativePasteScanLimit.max}
        step={5000}
        onChange={(val) => {
          const num = Number(val)
          if (!Number.isFinite(num)) return
          updateConfig({
            chatgptNativePasteScanLimit: Math.min(
              CONFIG_LIMITS.chatgptNativePasteScanLimit.max,
              Math.max(CONFIG_LIMITS.chatgptNativePasteScanLimit.min, Math.round(num)),
            ),
          })
        }}
      />
      <p className="text-xs text-muted-foreground">
        {t(
          'Rules stay local on this device and are included in configuration exports. Pasted originals are never saved.',
        )}
      </p>
    </DisclosureSection>
  )
}

PasteBehaviorDrawer.propTypes = {
  richTextPolicy: PropTypes.string.isRequired,
  scanLimit: PropTypes.number.isRequired,
  updateConfig: PropTypes.func.isRequired,
  expandedSection: PropTypes.string,
  openNonce: PropTypes.number,
}
