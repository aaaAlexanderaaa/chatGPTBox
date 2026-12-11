import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { Image as ImageIcon, Send, Square, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { getUserConfig } from '../../config/storage.mjs'
import { cn } from '../../utils/cn.mjs'
import { shouldHandleInputAction } from '../../utils/should-handle-input-action.mjs'
import { readInputDraft, writeInputDraft, removeInputDraft } from '../../services/input-drafts.mjs'
import { MAX_IMAGE_ATTACHMENTS, MAX_IMAGE_ATTACHMENT_BYTES } from '../../services/apis/shared.mjs'

// Draft storage lives in the extension's own storage.local, never page
// localStorage: this component also renders inside content scripts, where
// localStorage belongs to the host page and would leak every keystroke to
// the site and its third-party scripts.
const draftStorageKey = (draftKey) => `inputbox-draft:${draftKey}`

const MIN_INPUT_HEIGHT = 40
const AUTO_MAX_INPUT_HEIGHT = 180
const MANUAL_MAX_INPUT_HEIGHT = 320

function autoGrow(el) {
  // border-box: height and scrollHeight both include padding, so this is exact
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, AUTO_MAX_INPUT_HEIGHT)}px`
}

export function InputBox({
  onSubmit,
  enabled,
  postMessage,
  draftKey,
  stopLabel = 'Stop',
  stopPlaceholder,
  readOnly = false,
  draftFlushRef,
  autoFocus = false,
  enableImagePaste = false,
}) {
  const { t } = useTranslation()
  const [value, setValue] = useState('')
  const [attachments, setAttachments] = useState([])
  const [pasteError, setPasteError] = useState('')
  const valueRef = useRef(value)
  valueRef.current = value
  const attachmentsRef = useRef(attachments)
  attachmentsRef.current = attachments
  const editVersion = useRef(0)
  const activeDraftKey = useRef(draftKey)
  const lastWrite = useRef(null)
  const mounted = useRef(true)
  const submitting = useRef(false)
  const draftSavedRef = useRef(true)

  const saveDraft = (key, snapshot, version) => {
    if (lastWrite.current?.key === key && lastWrite.current.version === version)
      return lastWrite.current.promise
    const pending = { key, version, promise: null }
    pending.promise = writeInputDraft(draftStorageKey(key), snapshot).then(
      () => {
        if (activeDraftKey.current === key && editVersion.current === version)
          draftSavedRef.current = true
      },
      (error) => {
        if (lastWrite.current === pending) lastWrite.current = null
        throw error
      },
    )
    lastWrite.current = pending
    return pending.promise
  }
  const flushDraft = async (key = activeDraftKey.current) => {
    if (!key || draftSavedRef.current) return Promise.resolve()
    do {
      await saveDraft(key, valueRef.current, editVersion.current)
    } while (activeDraftKey.current === key && !draftSavedRef.current)
  }

  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // Explicit navigation awaits flush. Blur/pagehide/unmount start a final
  // write; a process killed before storage acknowledges it is not guaranteed.
  useLayoutEffect(() => {
    activeDraftKey.current = draftKey
    draftSavedRef.current = true
    if (!draftKey) return
    let cancelled = false
    const version = editVersion.current
    const onHide = () => {
      void flushDraft(draftKey).catch(() => {})
    }
    window.addEventListener('pagehide', onHide)
    void readInputDraft(draftStorageKey(draftKey))
      .then((stored) => {
        if (cancelled || editVersion.current !== version) return
        valueRef.current = stored
        setValue(stored)
      })
      .catch(() => {})
    return () => {
      cancelled = true
      window.removeEventListener('pagehide', onHide)
      void flushDraft(draftKey).catch(() => {})
    }
  }, [draftKey])

  useEffect(() => {
    if (!draftKey || draftSavedRef.current) return
    const version = editVersion.current
    const timer = setTimeout(() => {
      if (
        activeDraftKey.current !== draftKey ||
        editVersion.current !== version ||
        draftSavedRef.current
      )
        return
      void saveDraft(draftKey, value, version).catch(() => {})
    }, 250)
    return () => clearTimeout(timer)
  }, [draftKey, value])

  useLayoutEffect(() => {
    if (!draftFlushRef) return
    const flush = () => flushDraft(draftKey)
    draftFlushRef.current = flush
    return () => {
      if (draftFlushRef.current === flush) draftFlushRef.current = null
    }
  }, [draftFlushRef, draftKey])

  const [isFocused, setIsFocused] = useState(false)
  const [sendShortcut, setSendShortcut] = useState('enter')
  const inputRef = useRef(null)
  const imageInputRef = useRef(null)
  // Once the user drags the handle, their explicit height wins over auto-grow
  const manuallyResizedRef = useRef(false)
  const dragState = useRef(null)

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus()
  }, [autoFocus])

  useEffect(() => {
    if (!manuallyResizedRef.current) autoGrow(inputRef.current)
  }, [value])

  useEffect(() => {
    getUserConfig().then((config) => {
      if (config.sendMessageShortcut) setSendShortcut(config.sendMessageShortcut)
      if (enabled && config.focusAfterAnswer) inputRef.current?.focus()
    })
  }, [enabled])

  const addImageFiles = (files) => {
    setPasteError('')
    for (const file of files) {
      if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
        setPasteError(t('Only PNG, JPEG, or WebP images are supported'))
        continue
      }
      if (file.size > MAX_IMAGE_ATTACHMENT_BYTES) {
        setPasteError(t('Image exceeds 8 MB limit'))
        continue
      }
      const reader = new FileReader()
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : ''
        if (!dataUrl) return
        setAttachments((prev) => {
          if (prev.length >= MAX_IMAGE_ATTACHMENTS) {
            setPasteError(t('At most 4 images can be attached'))
            return prev
          }
          return [
            ...prev,
            {
              type: 'image',
              name: file.name || `pasted-${Date.now()}.png`,
              mimeType: file.type || 'image/png',
              dataUrl,
              sizeBytes: file.size,
            },
          ]
        })
      }
      reader.readAsDataURL(file)
    }
  }

  const handlePaste = (e) => {
    if (!enableImagePaste) return
    const items = Array.from(e.clipboardData?.items || [])
    const imageFiles = items
      .filter((item) => item.kind === 'file' && /^image\/(png|jpeg|webp)$/i.test(item.type))
      .map((item) => item.getAsFile())
      .filter(Boolean)
    if (imageFiles.length === 0) return
    e.preventDefault()
    addImageFiles(imageFiles)
  }

  const handleKeyDownOrClick = async (e) => {
    e.stopPropagation()
    if (readOnly && enabled) return
    if (shouldHandleInputAction(e, sendShortcut)) {
      e.preventDefault()
      if (enabled) {
        if ((!value && attachmentsRef.current.length === 0) || submitting.current) return
        const snapshot = valueRef.current || (attachmentsRef.current.length > 0 ? t('Analyze the attached image(s).') : ''),
          currentAttachments = attachmentsRef.current,
          version = editVersion.current,
          submittedKey = activeDraftKey.current
        submitting.current = true
        try {
          const accepted =
            currentAttachments.length > 0
              ? await onSubmit(snapshot, currentAttachments)
              : await onSubmit(snapshot)
          if (
            accepted === false ||
            !mounted.current ||
            editVersion.current !== version ||
            activeDraftKey.current !== submittedKey
          )
            return
        } catch {
          return
        } finally {
          submitting.current = false
        }
        editVersion.current += 1
        valueRef.current = ''
        setValue('')
        setAttachments([])
        setPasteError('')
        if (draftKey) {
          draftSavedRef.current = true // suppress the debounced re-save of ''
          lastWrite.current = null
          void removeInputDraft(draftStorageKey(draftKey)).catch(() => {})
        }
      } else {
        postMessage({ stop: true })
      }
    }
  }

  // Top-edge drag handle: pull up to grow the input into the conversation
  // area. Replaces the old rotateX(180deg) reverse-resize hack and its 160px
  // of dead space.
  const onHandlePointerDown = (e) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragState.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startHeight: inputRef.current.offsetHeight,
    }
  }

  const onHandlePointerMove = (e) => {
    const drag = dragState.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const next = Math.min(
      MANUAL_MAX_INPUT_HEIGHT,
      Math.max(MIN_INPUT_HEIGHT, Math.round(drag.startHeight + (drag.startY - e.clientY))),
    )
    manuallyResizedRef.current = true
    inputRef.current.style.height = `${next}px`
  }

  const onHandlePointerUp = (e) => {
    if (dragState.current?.pointerId !== e.pointerId) return
    dragState.current = null
  }

  return (
    <div className={cn('input-box', isFocused && 'input-box--focused')}>
      <div
        className="input-box-resize-handle"
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('Resize input')}
        onPointerDown={onHandlePointerDown}
        onPointerMove={onHandlePointerMove}
        onPointerUp={onHandlePointerUp}
      >
        <span className="input-box-resize-grip" />
      </div>
      {(attachments.length > 0 || pasteError) && (
        <div
          className="input-attachments-strip"
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '6px',
            width: '100%',
            padding: '4px 8px 0',
          }}
        >
          {attachments.map((att, idx) => (
            <div
              key={`${att.name}-${idx}`}
              style={{
                position: 'relative',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '2px 6px 2px 2px',
                borderRadius: '6px',
                border: '1px solid var(--border, #d7e0ea)',
                background: 'var(--secondary, #f6f8fb)',
                fontSize: '11px',
              }}
            >
              <img
                src={att.dataUrl}
                alt={att.name}
                style={{ width: '24px', height: '24px', objectFit: 'cover', borderRadius: '4px' }}
              />
              <span style={{ maxWidth: '88px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {att.name}
              </span>
              <button
                type="button"
                aria-label={t('Remove image')}
                onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                style={{
                  border: 'none',
                  background: 'transparent',
                  cursor: 'pointer',
                  padding: '2px',
                  display: 'inline-flex',
                  color: 'inherit',
                }}
              >
                <X size={12} />
              </button>
            </div>
          ))}
          {pasteError && (
            <span style={{ fontSize: '11px', color: 'var(--status-danger, #ce2c31)' }}>
              <ImageIcon size={11} style={{ display: 'inline', marginRight: '4px' }} />
              {pasteError}
            </span>
          )}
        </div>
      )}
      <div className="input-box-composer">
        <textarea
          dir="auto"
          ref={inputRef}
          rows={1}
          disabled={false}
          readOnly={readOnly}
          className={cn('interact-input', enableImagePaste && 'has-attach-btn')}
          placeholder={
            readOnly && enabled
              ? t('Reopen saved conversation')
              : enabled
              ? t('Type your question here')
              : t(stopPlaceholder || 'Generating... Press Enter to stop')
          }
          value={value}
          onPaste={handlePaste}
          onChange={(e) => {
            editVersion.current += 1
            valueRef.current = e.target.value
            draftSavedRef.current = false
            setValue(e.target.value)
          }}
          onKeyDown={handleKeyDownOrClick}
          onFocus={() => setIsFocused(true)}
          onBlur={() => {
            setIsFocused(false)
            void flushDraft().catch(() => {})
          }}
        />

        {enableImagePaste && (
          <>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                const files = Array.from(e.target.files || [])
                if (files.length > 0) addImageFiles(files)
                e.target.value = ''
              }}
            />
            <button
              type="button"
              className="gpt-util-icon input-box-attach-btn"
              disabled={!enabled || readOnly}
              aria-label={t('Attach image')}
              title={t('Attach image (or paste with Ctrl/Cmd+V)')}
              onClick={() => imageInputRef.current?.click()}
            >
              <ImageIcon size={15} />
            </button>
          </>
        )}

        {/* Submit/Stop Button */}
        <button
          className={cn('submit-button', !enabled && 'stop')}
          onClick={handleKeyDownOrClick}
          disabled={readOnly && enabled}
          aria-label={enabled ? t('Send') : t(stopLabel)}
          title={enabled ? t('Send') : t(stopLabel)}
        >
          {enabled ? <Send size={15} /> : <Square size={15} />}
        </button>
      </div>
    </div>
  )
}

InputBox.propTypes = {
  onSubmit: PropTypes.func.isRequired,
  enabled: PropTypes.bool.isRequired,
  postMessage: PropTypes.func.isRequired,
  draftKey: PropTypes.string,
  stopLabel: PropTypes.string,
  stopPlaceholder: PropTypes.string,
  readOnly: PropTypes.bool,
  draftFlushRef: PropTypes.shape({ current: PropTypes.any }),
  autoFocus: PropTypes.bool,
  enableImagePaste: PropTypes.bool,
}

export default InputBox
