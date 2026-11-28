import PropTypes from 'prop-types'
import { useCallback, useState } from 'preact/hooks'
import { Download, Upload } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { SettingSection } from '../SettingComponents.jsx'
import ChatgptHistoryBrowser from '../../../components/ChatgptHistoryBrowser/index.jsx'
import { downloadChatgptHistoryVolumes, pickJsonFiles } from '../../file-transfer.mjs'
import {
  importChatgptHistoryData,
  streamChatgptHistoryExport,
} from '../../../services/clients/chatgpt-web/history-transfer.mjs'

async function exportChatgptHistory() {
  const downloadResult = await downloadChatgptHistoryVolumes((writeVolume) =>
    streamChatgptHistoryExport({ writeVolume }),
  )
  if (downloadResult?.cancelled) return null
  return {
    ...downloadResult.summary,
    volumeCount: downloadResult.count,
    downloadMethod: downloadResult?.method || 'download',
  }
}

async function importChatgptHistory() {
  const files = await pickJsonFiles()
  if (!files || files.length === 0) return null
  const payloads = []
  for (const file of files) {
    const text = await file.text()
    payloads.push(JSON.parse(text))
  }
  return await importChatgptHistoryData(payloads.length === 1 ? payloads[0] : payloads)
}

export function HistoryBackupSection({ onStatsChanged, onMetaChanged }) {
  const { t } = useTranslation()
  const [historyTransferBusy, setHistoryTransferBusy] = useState(false)
  const [historyTransferMessage, setHistoryTransferMessage] = useState('')
  const [historyTransferError, setHistoryTransferError] = useState('')

  const handleExportChatgptHistory = useCallback(async () => {
    setHistoryTransferBusy(true)
    setHistoryTransferMessage('')
    setHistoryTransferError('')
    try {
      const summary = await exportChatgptHistory()
      if (!summary) return
      const exportedLine = t(
        'Exported ChatGPT history: {{conversationCount}} conversations, {{snapshotCount}} raw snapshots, {{sessionSnapshotCount}} session snapshots, {{apiThreadCount}} continuation threads',
        summary,
      )
      const volumeLine = t('Exported {{volumeCount}} ChatGPT history volume files', {
        volumeCount: summary.volumeCount || 1,
      })
      const coverageLine = t(
        'History coverage: {{partialSnapshotCount}} partial, {{currentBranchSnapshotCount}} current branch',
        summary,
      )
      setHistoryTransferMessage(`${exportedLine} ${volumeLine} ${coverageLine}`)
      void onStatsChanged()
    } catch (error) {
      setHistoryTransferError(t(error?.message || String(error)))
    } finally {
      setHistoryTransferBusy(false)
    }
  }, [onStatsChanged, t])

  const handleImportChatgptHistory = useCallback(async () => {
    setHistoryTransferBusy(true)
    setHistoryTransferMessage('')
    setHistoryTransferError('')
    try {
      const result = await importChatgptHistory()
      if (!result) return
      setHistoryTransferMessage(
        t(
          'Imported ChatGPT history: wrote {{keysWritten}} storage keys; now holding {{conversationCount}} conversations, {{snapshotCount}} raw snapshots, {{sessionSnapshotCount}} session snapshots, and {{apiThreadCount}} continuation threads',
          {
            keysWritten: result.keysWritten,
            conversationCount: result.after?.conversationCount || 0,
            snapshotCount: result.after?.snapshotCount || 0,
            sessionSnapshotCount: result.after?.sessionSnapshotCount || 0,
            apiThreadCount: result.after?.apiThreadCount || 0,
          },
        ),
      )
      void onMetaChanged()
    } catch (error) {
      setHistoryTransferError(t(error?.message || String(error)))
    } finally {
      setHistoryTransferBusy(false)
    }
  }, [onMetaChanged, t])

  return (
    <SettingSection title={t('ChatGPT History Backup')}>
      <ChatgptHistoryBrowser />
      <p className="text-xs text-muted-foreground">
        {t(
          'Exports and imports the plugin-local ChatGPT conversation cache and continuation state, including raw conversation JSON snapshots. Import merges by conversation ID, session ID, and continuation thread key; it does not delete existing history that is missing from the file or the currently logged-in account.',
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        {t('Large ChatGPT history backups are saved as multiple compact JSON volume files.')}{' '}
        {t('Pick a folder to save ChatGPT history volume files')}.{' '}
        {t('Downloading multiple ChatGPT history files')}.
      </p>

      <div className="flex gap-3">
        <button
          type="button"
          onClick={() => void handleExportChatgptHistory()}
          disabled={historyTransferBusy}
          className="flex-1 flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-foreground bg-secondary rounded-lg hover:bg-secondary/80 transition-colors disabled:opacity-60"
        >
          <Download className="w-4 h-4" />
          {historyTransferBusy ? t('Working...') : t('Export ChatGPT History')}
        </button>
        <button
          type="button"
          onClick={() => void handleImportChatgptHistory()}
          disabled={historyTransferBusy}
          className="flex-1 flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-foreground bg-secondary rounded-lg hover:bg-secondary/80 transition-colors disabled:opacity-60"
        >
          <Upload className="w-4 h-4" />
          {historyTransferBusy ? t('Working...') : t('Import ChatGPT History')}
        </button>
      </div>

      {historyTransferMessage && (
        <div className="mt-3 text-xs text-muted-foreground">{historyTransferMessage}</div>
      )}
      {historyTransferError && (
        <div className="mt-2 text-xs text-destructive">{historyTransferError}</div>
      )}
    </SettingSection>
  )
}

HistoryBackupSection.propTypes = {
  onStatsChanged: PropTypes.func.isRequired,
  onMetaChanged: PropTypes.func.isRequired,
}
