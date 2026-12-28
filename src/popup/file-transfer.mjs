// Small file-pick/download helpers shared by the settings tabs (config
// export/import, ChatGPT history backup). Extracted from PopupNew when the
// history backup moved into the chatgptweb module card (roadmap C1) so both
// call sites share one focus-safe picker implementation.

export const HISTORY_VOLUME_DOWNLOAD_DELAY_MS = 400
export const CHATGPT_HISTORY_VOLUME_DOWNLOAD_DELAY_MS = HISTORY_VOLUME_DOWNLOAD_DELAY_MS

export function downloadTextFile(text, filename, { type = 'application/json' } = {}) {
  const blob = new Blob([text], { type })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

export function downloadJsonFile(data, filename, { pretty = true } = {}) {
  const json = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data)
  downloadTextFile(json, filename)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function buildHistoryVolumeFilename(
  exportedAt,
  volumeIndex,
  volumeCount,
  filenamePrefix = 'chatgptbox-chatgpt-history',
) {
  const stamp = String(exportedAt || new Date().toISOString()).replace(/[:.]/g, '-')
  const part = String(volumeIndex).padStart(2, '0')
  const of = String(volumeCount).padStart(2, '0')
  return `${filenamePrefix}-${stamp}-part${part}-of-${of}.json`
}

export function buildChatgptHistoryVolumeFilename(exportedAt, volumeIndex, volumeCount) {
  return buildHistoryVolumeFilename(
    exportedAt,
    volumeIndex,
    volumeCount,
    'chatgptbox-chatgpt-history',
  )
}

export function buildGeminiHistoryVolumeFilename(exportedAt, volumeIndex, volumeCount) {
  return buildHistoryVolumeFilename(
    exportedAt,
    volumeIndex,
    volumeCount,
    'chatgptbox-gemini-history',
  )
}

export async function downloadHistoryVolumes(
  exportResult,
  {
    filenamePrefix = 'chatgptbox-chatgpt-history',
    delayMs = HISTORY_VOLUME_DOWNLOAD_DELAY_MS,
  } = {},
) {
  const volumes = Array.isArray(exportResult) ? exportResult : exportResult?.volumes || []
  let directoryHandle = null
  if (typeof window.showDirectoryPicker === 'function') {
    try {
      directoryHandle = await window.showDirectoryPicker({ mode: 'readwrite' })
    } catch (error) {
      if (error?.name === 'AbortError') {
        return { method: 'directory', count: 0, cancelled: true }
      }
      throw error
    }
  }

  let count = 0
  const writeVolume = async (volume) => {
    if (count > 0) await sleep(delayMs)
    const filename = buildHistoryVolumeFilename(
      volume?.exportedAt,
      Number(volume?.volume?.index) || count + 1,
      Number(volume?.volume?.count) || volumes.length || 1,
      filenamePrefix,
    )
    const contents = JSON.stringify(volume)
    if (directoryHandle) {
      const handle = await directoryHandle.getFileHandle(filename, { create: true })
      const writable = await handle.createWritable()
      try {
        await writable.write(contents)
      } finally {
        await writable.close()
      }
    } else {
      downloadTextFile(contents, filename)
    }
    count += 1
  }
  let result
  if (typeof exportResult === 'function') {
    // Invoke only after the user's directory choice, and let each completed
    // write release its volume before the exporter reads another one.
    result = await exportResult(writeVolume)
  } else {
    for (const volume of volumes) await writeVolume(volume)
  }
  return {
    ...result,
    method: directoryHandle ? 'directory' : 'download',
    count,
    cancelled: false,
  }
}

export async function downloadChatgptHistoryVolumes(
  exportResult,
  { delayMs = CHATGPT_HISTORY_VOLUME_DOWNLOAD_DELAY_MS } = {},
) {
  return downloadHistoryVolumes(exportResult, {
    filenamePrefix: 'chatgptbox-chatgpt-history',
    delayMs,
  })
}

export async function downloadGeminiHistoryVolumes(
  exportResult,
  { delayMs = HISTORY_VOLUME_DOWNLOAD_DELAY_MS } = {},
) {
  return downloadHistoryVolumes(exportResult, {
    filenamePrefix: 'chatgptbox-gemini-history',
    delayMs,
  })
}

function pickJsonFilesInternal({ multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json'
    input.multiple = multiple === true
    let settled = false
    let focusTimer = null

    const snapshotFiles = () => Array.from(input.files || [])

    const finish = (files = []) => {
      if (settled) return
      settled = true
      if (focusTimer !== null) {
        window.clearTimeout(focusTimer)
      }
      window.removeEventListener('focus', handleWindowFocus, true)
      input.removeEventListener('cancel', handleCancel)
      resolve(multiple ? files : files[0] || null)
    }

    const handleCancel = () => finish([])

    const handleWindowFocus = () => {
      focusTimer = window.setTimeout(() => {
        finish(snapshotFiles())
      }, 400)
    }

    input.onchange = () => finish(snapshotFiles())
    input.addEventListener('cancel', handleCancel)
    window.addEventListener('focus', handleWindowFocus, true)
    input.click()
  })
}

export function pickJsonFile() {
  return pickJsonFilesInternal({ multiple: false })
}

export function pickJsonFiles() {
  return pickJsonFilesInternal({ multiple: true })
}
