import PropTypes from 'prop-types'
import { useCallback, useState } from 'preact/hooks'
import { Download, Upload } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { SettingSection } from '../SettingComponents.jsx'
import GeminiHistoryBrowser from '../../../components/GeminiHistoryBrowser/index.jsx'
import { downloadGeminiHistoryVolumes, pickJsonFiles } from '../../file-transfer.mjs'
import {
  importGeminiHistoryData,
  streamGeminiHistoryExport,
} from '../../../services/clients/gemini-web/history-transfer.mjs'

async function exportGeminiHistory() {
  const downloadResult = await downloadGeminiHistoryVolumes((writeVolume) =>
    streamGeminiHistoryExport({ writeVolume }),
  )
  if (downloadResult?.cancelled) return null
  return {
    ...downloadResult.summary,
    volumeCount: downloadResult.count,
    downloadMethod: downloadResult?.method || 'download',
  }
}

async function importGeminiHistory() {
  const files = await pickJsonFiles()
  if (!files || files.length === 0) return null
  const payloads = []
  for (const file of files) {
    const text = await file.text()
    payloads.push(JSON.parse(text))
  }
  return await importGeminiHistoryData(payloads.length === 1 ? payloads[0] : payloads)
}

export function HistoryBackupSection({ onStatsChanged, onMetaChanged, refreshKey = 0 }) {
  const { t } = useTranslation()
  const [transferBusy, setTransferBusy] = useState(false)
  const [transferMessage, setTransferMessage] = useState('')
  const [transferWarning, setTransferWarning] = useState('')
  const [transferError, setTransferError] = useState('')

  const handleExport = useCallback(async () => {
    setTransferBusy(true)
    setTransferMessage('')
    setTransferWarning('')
    setTransferError('')
    try {
      const summary = await exportGeminiHistory()
      if (!summary) return
      setTransferMessage(
        t(
          'Exported Gemini history: {{conversationCount}} conversations, {{snapshotCount}} snapshots ({{completeSnapshotCount}} complete, {{partialSnapshotCount}} partial) across {{volumeCount}} volume file(s).',
          {
            conversationCount: summary.conversationCount || 0,
            snapshotCount: summary.snapshotCount || 0,
            completeSnapshotCount: summary.completeSnapshotCount || 0,
            partialSnapshotCount: summary.partialSnapshotCount || 0,
            volumeCount: summary.volumeCount || 1,
          },
        ),
      )
      void onStatsChanged()
    } catch (error) {
      setTransferError(t(error?.message || String(error)))
    } finally {
      setTransferBusy(false)
    }
  }, [onStatsChanged, t])

  const handleImport = useCallback(async () => {
    setTransferBusy(true)
    setTransferMessage('')
    setTransferWarning('')
    setTransferError('')
    try {
      const result = await importGeminiHistory()
      if (!result) return
      setTransferMessage(
        t(
          'Imported Gemini history: wrote {{keysWritten}} storage keys ({{importedConversations}} conversations, {{importedSnapshots}} snapshots); library now holds {{conversationCount}} conversations and {{snapshotCount}} snapshots.',
          {
            keysWritten: result.keysWritten || 0,
            importedConversations: result.importedConversations || 0,
            importedSnapshots: result.importedSnapshots || 0,
            conversationCount: result.after?.conversationCount || 0,
            snapshotCount: result.after?.snapshotCount || 0,
          },
        ),
      )
      if (Array.isArray(result.missingVolumes) && result.missingVolumes.length > 0) {
        setTransferWarning(
          t(
            'Some backup volumes were missing (volume {{missingVolumes}} of {{expectedVolumeCount}}). Index metadata was imported, and missing conversation bodies can be hydrated later.',
            {
              missingVolumes: result.missingVolumes.join(', '),
              expectedVolumeCount: result.expectedVolumeCount || result.missingVolumes.length,
            },
          ),
        )
      }
      void onMetaChanged()
    } catch (error) {
      setTransferError(t(error?.message || String(error)))
    } finally {
      setTransferBusy(false)
    }
  }, [onMetaChanged, t])

  return (
    <SettingSection title={t('Gemini History Backup')}>
      <GeminiHistoryBrowser refreshKey={refreshKey} onCacheChanged={onStatsChanged} />
      <p className="text-xs text-muted-foreground">
        {t(
          'Exports and imports the local Gemini conversation index and snapshots as 16 MiB compact JSON volumes without account credentials. Import merges non-destructively by conversation ID.',
        )}
      </p>

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => void handleExport()}
          disabled={transferBusy}
          className="flex-1 min-w-[140px] flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-foreground bg-secondary rounded-lg hover:bg-secondary/80 transition-colors disabled:opacity-60"
        >
          <Download className="w-4 h-4" />
          {transferBusy ? t('Working...') : t('Export Gemini History')}
        </button>
        <button
          type="button"
          onClick={() => void handleImport()}
          disabled={transferBusy}
          className="flex-1 min-w-[140px] flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-foreground bg-secondary rounded-lg hover:bg-secondary/80 transition-colors disabled:opacity-60"
        >
          <Upload className="w-4 h-4" />
          {transferBusy ? t('Working...') : t('Import Gemini History')}
        </button>
      </div>

      {transferMessage && (
        <div role="status" className="mt-3 text-xs text-muted-foreground">
          {transferMessage}
        </div>
      )}
      {transferWarning && (
        <div
          role="alert"
          className="mt-2 rounded-lg border border-amber-500/60 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"
        >
          {transferWarning}
        </div>
      )}
      {transferError && (
        <div role="alert" className="mt-2 text-xs text-destructive">
          {transferError}
        </div>
      )}
    </SettingSection>
  )
}

HistoryBackupSection.propTypes = {
  onStatsChanged: PropTypes.func.isRequired,
  onMetaChanged: PropTypes.func.isRequired,
  refreshKey: PropTypes.number,
}
