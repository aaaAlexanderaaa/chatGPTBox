import PropTypes from 'prop-types'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { useTranslation } from 'react-i18next'
import Browser from 'webextension-polyfill'
import {
  REDACTION_BUILTIN_DEFAULTS,
  normalizeDomainList,
  normalizeNativePasteBuiltins,
  normalizeNativePasteRichTextPolicy,
  normalizeNativePasteScanLimit,
} from '../../config/native-chatgpt.mjs'
import { parseSavedGlossary, parseSavedRegexRules } from './privacy/privacy-helpers.mjs'
import { PasteBehaviorDrawer, SitePastePanel } from './privacy/SitePastePanel.jsx'
import { OutboundPolicyPanel } from './privacy/OutboundPolicyPanel.jsx'
import { RulesWorkbenchPanel } from './privacy/RulesWorkbenchPanel.jsx'
import { RedactionSandboxPanel } from './privacy/RedactionSandboxPanel.jsx'

export function PrivacyRedactionPage({
  config,
  updateConfig,
  configReadState = 'ready',
  expandedSection = '',
  openNonce = 0,
}) {
  const { t } = useTranslation()
  const chromium = Browser.runtime.getManifest().manifest_version === 3
  const [activeTab, setActiveTab] = useState('glossary')

  useEffect(() => {
    if (expandedSection === 'bulk') setActiveTab('bulk')
    else if (expandedSection === 'regex') setActiveTab('regex')
    else if (expandedSection === 'glossary') setActiveTab('glossary')
  }, [expandedSection, openNonce])

  const protectedSites = useMemo(
    () => normalizeDomainList(config.redactionEnabledSites || []),
    [config.redactionEnabledSites],
  )
  const builtins = useMemo(
    () => normalizeNativePasteBuiltins(config.chatgptNativePasteBuiltins),
    [config.chatgptNativePasteBuiltins],
  )
  const richTextPolicy = normalizeNativePasteRichTextPolicy(config.chatgptNativePasteRichTextPolicy)
  const scanLimit = normalizeNativePasteScanLimit(config.chatgptNativePasteScanLimit)

  const savedGlossaryState = useMemo(
    () => parseSavedGlossary(config.chatgptNativePasteGlossary),
    [config.chatgptNativePasteGlossary],
  )
  const savedRegexState = useMemo(
    () => parseSavedRegexRules(config.chatgptNativePasteTerms),
    [config.chatgptNativePasteTerms],
  )

  const [effectiveRules, setEffectiveRules] = useState(() => ({
    glossary: savedGlossaryState.items,
    rules: savedRegexState.items,
  }))

  const enabledDetectorCount = Object.values(builtins).filter(Boolean).length
  const totalDetectorCount = Object.keys(REDACTION_BUILTIN_DEFAULTS).length

  if (configReadState !== 'ready') {
    return (
      <div className="settings-card space-y-3">
        <p role={configReadState === 'error' ? 'alert' : 'status'} className="text-sm text-foreground">
          {t(
            configReadState === 'error'
              ? 'Saved website settings could not be read. Reload settings before changing ChatGPT enhancements.'
              : 'Loading saved website settings…',
          )}
        </p>
        {configReadState === 'error' && (
          <button
            type="button"
            onClick={() => location.reload()}
            className="px-3 py-1.5 text-sm border border-border rounded-lg text-foreground"
          >
            {t('Reload settings')}
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <SitePastePanel
        config={config}
        chromium={chromium}
        protectedSites={protectedSites}
        enabledDetectorCount={enabledDetectorCount}
        totalDetectorCount={totalDetectorCount}
        savedGlossaryCount={savedGlossaryState.items.length}
        customRegexCount={savedRegexState.items.length}
      >
        <OutboundPolicyPanel config={config} updateConfig={updateConfig} />
      </SitePastePanel>

      <RulesWorkbenchPanel
        config={config}
        updateConfig={updateConfig}
        builtins={builtins}
        savedGlossaryState={savedGlossaryState}
        savedRegexState={savedRegexState}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onEffectiveRulesChange={setEffectiveRules}
      />

      <RedactionSandboxPanel
        builtins={builtins}
        activeGlossary={effectiveRules.glossary}
        activeRules={effectiveRules.rules}
        scanLimit={scanLimit}
      />

      <PasteBehaviorDrawer
        richTextPolicy={richTextPolicy}
        scanLimit={scanLimit}
        updateConfig={updateConfig}
        expandedSection={expandedSection}
        openNonce={openNonce}
      />
    </div>
  )
}

PrivacyRedactionPage.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  configReadState: PropTypes.oneOf(['loading', 'ready', 'error']),
  expandedSection: PropTypes.string,
  openNonce: PropTypes.number,
}
