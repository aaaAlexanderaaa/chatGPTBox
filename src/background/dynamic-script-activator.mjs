// Shared MV3 dynamic content-script activator used by opt-in document_start
// native ChatGPT scripts (paste review and model-lock URL hint).
// Ensures serialized registration/unregistration and spec reconciliation.

export function createDynamicScriptActivator(browser, { script, enabledKey, onSyncError } = {}) {
  let queue = Promise.resolve()

  const supported = () =>
    browser.runtime?.getManifest?.().manifest_version === 3 &&
    typeof browser.scripting?.registerContentScripts === 'function'

  const serial = (task) => {
    const result = queue.then(task, task)
    queue = result.catch(() => {})
    return result
  }

  const registered = () => browser.scripting.getRegisteredContentScripts({ ids: [script.id] })

  const matchesSpec = (item) =>
    item?.id === script.id &&
    item.runAt === script.runAt &&
    item.allFrames === script.allFrames &&
    item.persistAcrossSessions === script.persistAcrossSessions &&
    JSON.stringify(item.matches) === JSON.stringify(script.matches) &&
    JSON.stringify(item.js) === JSON.stringify(script.js)

  const ensure = async (enabled) => {
    const current = await registered()
    if (!enabled) {
      if (current.length) {
        await browser.scripting.unregisterContentScripts({ ids: [script.id] })
      }
    } else if (!current.length) {
      await browser.scripting.registerContentScripts([{ ...script }])
    } else if (!matchesSpec(current[0])) {
      if (typeof browser.scripting.updateContentScripts === 'function') {
        await browser.scripting.updateContentScripts([{ ...script }])
      } else {
        await browser.scripting.unregisterContentScripts({ ids: [script.id] })
        await browser.scripting.registerContentScripts([{ ...script }])
      }
    }
  }

  const sync = () =>
    serial(async () => {
      if (!supported()) return
      try {
        const config = await browser.storage.local.get({ [enabledKey]: false })
        await ensure(config[enabledKey] === true)
        return config[enabledKey] === true
      } catch (error) {
        if (onSyncError) return onSyncError(error)
        throw error
      }
    })

  const start = (reconcile = sync) => {
    if (!supported()) return () => {}
    const trigger = () => {
      void reconcile().catch(() => {})
    }
    const changed = (changes, area) => {
      if (area === 'local' && enabledKey in changes) trigger()
    }
    browser.storage.onChanged.addListener(changed)
    trigger()
    return () => browser.storage.onChanged.removeListener(changed)
  }

  return { supported, serial, registered, ensure, sync, start }
}
