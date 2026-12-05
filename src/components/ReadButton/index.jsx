import { useState } from 'react'
import { Volume2, VolumeX } from 'lucide-react'
import PropTypes from 'prop-types'
import { useTranslation } from 'react-i18next'
import { useConfig } from '../../hooks/use-config.mjs'

ReadButton.propTypes = {
  contentFn: PropTypes.func.isRequired,
  size: PropTypes.number.isRequired,
  className: PropTypes.string,
}

const synth = window.speechSynthesis

function ReadButton({ className, contentFn, size }) {
  const { t } = useTranslation()
  const [speaking, setSpeaking] = useState(false)
  const config = useConfig()

  const startSpeak = () => {
    synth.cancel()

    const text = contentFn()
    const utterance = new SpeechSynthesisUtterance(text)
    const voices = synth.getVoices()

    let voice
    const browserLang = navigator.language.toLowerCase()
    const preferredLang = (config.preferredLanguage || '').toLowerCase()
    if (preferredLang.includes('en') && browserLang.includes('en'))
      voice = voices.find((v) => v.name.toLowerCase().includes('microsoft aria'))
    else if (preferredLang.includes('zh') || browserLang.includes('zh'))
      voice = voices.find((v) => v.name.toLowerCase().includes('xiaoyi'))
    else if (preferredLang.includes('ja') || browserLang.includes('ja'))
      voice = voices.find((v) => v.name.toLowerCase().includes('nanami'))
    if (!voice) voice = voices.find((v) => v.lang.substring(0, 2) === config.preferredLanguage)
    if (!voice) voice = voices.find((v) => v.lang === navigator.language)

    Object.assign(utterance, {
      rate: 1,
      volume: 1,
      onend: () => setSpeaking(false),
      onerror: () => setSpeaking(false),
      voice: voice,
    })

    synth.speak(utterance)
    setSpeaking(true)
  }

  const stopSpeak = () => {
    synth.cancel()
    setSpeaking(false)
  }

  return (
    <button
      type="button"
      title={t('Read Aloud')}
      aria-label={t('Read Aloud')}
      className={`gpt-util-icon ${className ? className : ''}`}
      style={{ background: 'none', border: 'none' }}
      onClick={speaking ? stopSpeak : startSpeak}
    >
      {speaking ? <VolumeX size={size} /> : <Volume2 size={size} />}
    </button>
  )
}

export default ReadButton
