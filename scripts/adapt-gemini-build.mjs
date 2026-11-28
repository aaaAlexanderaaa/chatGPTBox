/* eslint-env node */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { GEMINI_NATIVE_CONTRACTS } from '../src/services/clients/gemini-web/native-profiles.mjs'
import { discoverStructuralGeminiContract } from '../src/services/clients/gemini-web/structural-contract.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const MAX_BYTES = 8 * 1024 * 1024

function validatePublicUrl(raw) {
  const url = new URL(raw)
  const decodedPath = decodeURIComponent(url.pathname)
  const version = url.pathname.match(/\/k=([^/]+)\//)?.[1]
  if (
    url.origin !== 'https://gemini.gstatic.com' ||
    url.username ||
    url.password ||
    url.hash ||
    /(?:^|\/)\.\.?(?:\/|$)/.test(decodedPath) ||
    (!url.pathname.startsWith('/_/js/') &&
      !url.pathname.startsWith('/_/mss/boq-gemini-web-uiserver/_/js/')) ||
    (url.search && !/^\?wli=BardChatUi\.[a-zA-Z0-9_.%:-]{1,200}$/.test(url.search)) ||
    !version ||
    !/^boq-gemini-web-uiserver\.BardChatUi\.[a-zA-Z0-9_.-]{1,180}$/.test(version)
  )
    throw new Error(`Refused non-public or invalid Gemini bundle URL: ${raw}`)
  return { url: url.href, version }
}

async function fetchPublicSource(raw) {
  const { url, version } = validatePublicUrl(raw)
  const response = await fetch(url, {
    method: 'GET',
    credentials: 'omit',
    redirect: 'error',
  })
  if (!response.ok || (response.url && response.url !== url))
    throw new Error(`Failed to fetch public bundle (${response.status}): ${url}`)
  const text = await response.text()
  return { text, version, label: url }
}

async function loadInputs(inputs, explicitVersion) {
  const loaded = []
  let totalBytes = 0
  let inferredVersion = explicitVersion || ''
  for (const input of inputs) {
    let item
    if (/^https?:\/\//.test(input)) {
      item = await fetchPublicSource(input)
      if (inferredVersion && inferredVersion !== item.version)
        throw new Error(`Mismatched versions: ${inferredVersion} vs ${item.version}`)
      inferredVersion = item.version
    } else {
      const text = await fs.readFile(input, 'utf8')
      item = { text, version: inferredVersion, label: input }
    }
    totalBytes += Buffer.byteLength(item.text, 'utf8')
    if (totalBytes > MAX_BYTES) throw new Error('Public code exceeds the 8 MiB inspection limit.')
    loaded.push(item)
  }
  if (!inferredVersion)
    throw new Error('Pass public gemini.gstatic.com URLs or supply --version <exact-version>.')
  loaded.sort((a, b) => a.text.length - b.text.length)
  return { version: inferredVersion, sources: loaded.map((item) => item.text) }
}

function formatNodeTypesBlock(nodeTypes) {
  if (!nodeTypes) return []
  return [
    '    nodeTypes: {',
    ...Object.entries(nodeTypes).map(([k, v]) =>
      Array.isArray(v) ? `      ${k}: [${v.join(', ')}],` : `      ${k}: ${v},`,
    ),
    '    },',
  ]
}

function formatContractBlock(contract) {
  const kv = (obj, indent) =>
    Object.entries(obj)
      .map(([k, v]) => `${indent}${k}: '${v}',`)
      .join('\n')
  return [
    '  {',
    `    version: '${contract.version}',`,
    `    viewMap: '${contract.viewMap}',`,
    `    inputClass: '${contract.inputClass}',`,
    `    serviceClass: '${contract.serviceClass}',`,
    `    prepareFunction: '${contract.prepareFunction}',`,
    `    attestationFunction: '${contract.attestationFunction}',`,
    ...(contract.thinkingSetter ? [`    thinkingSetter: '${contract.thinkingSetter}',`] : []),
    `    dictationIndicator: '${contract.dictationIndicator}',`,
    ...(contract.history ? ['    history: {', kv(contract.history, '      '), '    },'] : []),
    '    fields: {',
    kv(contract.fields, '      '),
    '    },',
    ...formatNodeTypesBlock(contract.nodeTypes),
    '    modelDescription: GEMINI_WEB_MODEL_DESCRIPTION,',
    '    thinkingLevel: GEMINI_WEB_THINKING_LEVEL,',
    '  },',
  ].join('\n')
}

function diffContract(next, previous) {
  if (!previous) return []
  const changes = []
  for (const key of [
    'viewMap',
    'inputClass',
    'serviceClass',
    'prepareFunction',
    'attestationFunction',
    'thinkingSetter',
  ]) {
    if (next[key] !== previous[key]) changes.push(`${key}: ${previous[key]} -> ${next[key]}`)
  }
  if (next.history) {
    for (const [key, val] of Object.entries(next.history)) {
      if (val !== previous.history?.[key])
        changes.push(`history.${key}: ${previous.history?.[key]} -> ${val}`)
    }
  }
  for (const [key, val] of Object.entries(next.fields)) {
    if (val !== previous.fields?.[key])
      changes.push(`fields.${key}: ${previous.fields?.[key]} -> ${val}`)
  }
  if (next.nodeTypes && JSON.stringify(next.nodeTypes) !== JSON.stringify(previous.nodeTypes)) {
    for (const [key, val] of Object.entries(next.nodeTypes)) {
      if (JSON.stringify(val) !== JSON.stringify(previous.nodeTypes?.[key]))
        changes.push(
          `nodeTypes.${key}: ${JSON.stringify(previous.nodeTypes?.[key])} -> ${JSON.stringify(
            val,
          )}`,
        )
    }
  }
  return changes
}

async function applyUpdates(contract) {
  const profilesPath = path.join(root, 'src/services/clients/gemini-web/native-profiles.mjs')
  const text = await fs.readFile(profilesPath, 'utf8')
  if (text.includes(`version: '${contract.version}'`)) {
    console.log(
      `Profile ${contract.version} already present in ${path.relative(root, profilesPath)}`,
    )
    return
  }
  const marker = 'export const GEMINI_NATIVE_CONTRACTS = Object.freeze([\n'
  const idx = text.indexOf(marker)
  if (idx < 0) throw new Error('Could not find GEMINI_NATIVE_CONTRACTS anchor.')
  const updated =
    text.slice(0, idx + marker.length) +
    formatContractBlock(contract) +
    '\n' +
    text.slice(idx + marker.length)
  await fs.writeFile(profilesPath, updated, 'utf8')
  console.log(`Updated ${path.relative(root, profilesPath)}`)
}

export async function runAdaptCli(argv) {
  const write = argv.includes('--write')
  const versionFlag = argv.indexOf('--version')
  const explicitVersion = versionFlag >= 0 ? argv[versionFlag + 1] : ''
  const inputs = argv.filter(
    (arg, i) => !arg.startsWith('--') && (versionFlag < 0 || i !== versionFlag + 1),
  )
  if (inputs.length < 2) {
    throw new Error(
      'Usage: node scripts/adapt-gemini-build.mjs <m=_b URL|file> <m=vLefie URL|file> [--version <k>] [--write]',
    )
  }

  const { version, sources } = await loadInputs(inputs, explicitVersion)
  const { contract, reason } = await discoverStructuralGeminiContract(sources, version, {
    returnDetails: true,
  })
  if (!contract) throw new Error(`Structural verification failed: ${reason}`)

  const previous = GEMINI_NATIVE_CONTRACTS[0]
  const changes = diffContract(contract, previous)

  console.log(`Version: ${contract.version}`)
  console.log(`Changed symbols vs ${previous?.version || 'none'}: ${changes.length}`)
  for (const line of changes) console.log(`  - ${line}`)

  if (write) {
    await applyUpdates(contract)
    console.log('\nNext steps:')
    console.log(
      '  1. npm run lint && npm test -- tests/gemini-native-runtime.test.mjs tests/gemini-structural-contract.test.mjs',
    )
    console.log('  2. npm run build:extension:fast')
    console.log('  3. Reload ChatGPTBox and click "Check Gemini page".')
  } else {
    console.log(
      '\nDry run complete (no files modified). Re-run with --write to update repository files.',
    )
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runAdaptCli(process.argv.slice(2)).catch((error) => {
    console.error(error?.message || error)
    process.exitCode = 1
  })
}
