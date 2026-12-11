import { render } from 'preact'
import { useEffect } from 'preact/hooks'
import '../_locales/i18n-react'
import Browser from 'webextension-polyfill'
import i18next from 'i18next'
import { ExternalLink, MessageSquare } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { getPreferredLanguageKey } from '../config/storage.mjs'
import { changeLanguageSafely } from '../_locales/language-sync.mjs'
// Register the module settings cards for THIS bundle too: options.html is
// where the Engines section (and its module cards) renders.
import '../modules/settings-cards.mjs'
import SettingsCenter from './SettingsCenter.jsx'
import { RuntimeMessage } from '../protocol/messages.mjs'
import './styles.css'

function OptionsApp() {
  const { t } = useTranslation()

  useEffect(() => {
    getPreferredLanguageKey().then((lang) => changeLanguageSafely(i18next, lang))
    document.body.style.margin = '0'
    document.body.style.overflow = 'hidden'
    document.documentElement.classList.add('chatgptbox-extension-page')

    const listener = (message) => {
      if (message.type === RuntimeMessage.ChangeLang) {
        void changeLanguageSafely(i18next, message.data.lang)
      }
    }
    Browser.runtime.onMessage.addListener(listener)
    return () => {
      Browser.runtime.onMessage.removeListener(listener)
    }
  }, [])

  const openPanel = () => {
    const url = Browser.runtime.getURL('IndependentPanel.html')
    void Browser.tabs.create({ url }).catch(() => {
      window.open(url, '_blank', 'noopener,noreferrer')
    })
  }

  return (
    <div className="options-shell">
      <header className="options-header">
        <div className="flex items-center gap-3 min-w-0">
          <img src="logo.png" alt="" className="w-7 h-7 rounded-lg" />
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-foreground leading-tight">ChatGPTBox</h1>
            <p className="text-xs text-muted-foreground leading-tight">{t('Settings')}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openPanel}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium whitespace-nowrap text-foreground bg-card border border-border rounded-full hover:bg-secondary transition-colors"
          >
            <MessageSquare className="w-3.5 h-3.5 text-primary shrink-0" />
            <span>{t('Open Chat Panel')}</span>
          </button>
          <a
            href="https://github.com/aaaAlexanderaaa/chatGPTBox"
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('Documentation')}
            title={t('Documentation')}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs whitespace-nowrap text-muted-foreground hover:text-foreground rounded-full hover:bg-secondary transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">{t('Documentation')}</span>
          </a>
        </div>
      </header>

      <div className="options-body">
        <SettingsCenter />
      </div>
    </div>
  )
}

render(<OptionsApp />, document.getElementById('app'))
