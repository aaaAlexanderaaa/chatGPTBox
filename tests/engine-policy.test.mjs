import { describe, expect, it } from 'vitest'
import { WEB_ENGINE_DEFINITIONS, findEngineDefinition } from '../src/engines/catalog.mjs'
import {
  ENGINE_EXPOSURE_VERSION,
  assertEngineAdmission,
  assertRunAccess,
  effectiveEngineOperations,
  migrateEngineExposure,
} from '../src/engines/policy.mjs'
import { EngineOperation as Op } from '../src/engines/contract.mjs'

const chatgptDef = findEngineDefinition('chatgptweb')
const grokDef = findEngineDefinition('grokweb')
const geminiDef = findEngineDefinition('geminiweb')

describe('engine external policy', () => {
  it('does not turn private management methods into API capabilities through an edited grant', () => {
    const operation = 'chatgptweb.conversation.delete'
    const config = {
      chatgptWebEnabled: true,
      engineExposure: { chatgptweb: { externalEnabled: true, operations: [operation] } },
    }
    expect(() =>
      assertEngineAdmission(config, WEB_ENGINE_DEFINITIONS[0], operation, {
        kind: 'api',
        principal: 'gateway-api',
      }),
    ).toThrow(/internal/)
    expect(() =>
      assertEngineAdmission(config, WEB_ENGINE_DEFINITIONS[0], operation, {
        kind: 'extension',
        principal: 'settings',
      }),
    ).not.toThrow()
  })
  it('uses the same external toggle for API and MCP across all implemented operations', () => {
    const config = {
      apiServerEnabled: true,
      chatgptWebEnabled: true,
      grokWebEnabled: true,
      geminiWebEnabled: true,
    }
    Object.assign(config, migrateEngineExposure(config))
    expect(config.engineExposure.chatgptweb).toEqual({
      externalEnabled: true,
    })
    expect(config.engineExposure.chatgptweb).not.toHaveProperty('mcpEnabled')
    expect(config.engineExposure.grokweb).toEqual({ externalEnabled: true })
    expect(config.engineExposure.geminiweb).toEqual({ externalEnabled: true })
    expect(() =>
      assertEngineAdmission(config, grokDef, Op.ReadConversation, {
        kind: 'api',
        principal: 'gateway-api',
      }),
    ).not.toThrow()
    expect(() =>
      assertEngineAdmission(config, grokDef, Op.Generate, {
        kind: 'mcp',
        principal: 'gateway-api',
      }),
    ).not.toThrow()
    expect(() =>
      assertEngineAdmission(config, geminiDef, Op.ReadConversation, {
        kind: 'api',
        principal: 'gateway-api',
      }),
    ).not.toThrow()
    expect(() =>
      assertEngineAdmission(config, geminiDef, Op.Generate, {
        kind: 'mcp',
        principal: 'gateway-api',
      }),
    ).not.toThrow()
    expect(() =>
      assertEngineAdmission(config, chatgptDef, Op.Generate, {
        kind: 'api',
        principal: 'gateway-api',
      }),
    ).not.toThrow()
  })

  it('does not recreate a grant after a user disables it or a model check changes', () => {
    const config = {
      apiServerEnabled: true,
      grokWebEnabled: true,
      geminiWebEnabled: true,
      ...migrateEngineExposure({ apiServerEnabled: false }),
    }
    config.engineExposure.grokweb.externalEnabled = false
    config.engineExposure.geminiweb.externalEnabled = false
    const next = migrateEngineExposure(config)
    expect(next.engineExposure.grokweb.externalEnabled).toBe(false)
    expect(next.engineExposure.geminiweb.externalEnabled).toBe(false)
  })

  it('fails closed for malformed current grants and disabled engines', () => {
    const config = {
      engineExposureVersion: ENGINE_EXPOSURE_VERSION,
      engineExposure: {
        grokweb: { externalEnabled: 'true', operations: [Op.Generate] },
        geminiweb: { externalEnabled: 'true', operations: [Op.Generate] },
      },
      grokWebEnabled: true,
      geminiWebEnabled: true,
    }
    expect(() =>
      assertEngineAdmission(config, grokDef, Op.Generate, {
        kind: 'api',
        principal: 'gateway-api',
      }),
    ).toThrow(/disabled/)
    expect(() =>
      assertEngineAdmission(config, geminiDef, Op.Generate, {
        kind: 'api',
        principal: 'gateway-api',
      }),
    ).toThrow(/disabled/)
    Object.assign(
      config,
      migrateEngineExposure({ apiServerEnabled: true, grokWebEnabled: true, geminiWebEnabled: true }),
    )
    config.grokWebEnabled = false
    config.geminiWebEnabled = false
    expect(() =>
      assertEngineAdmission(config, grokDef, Op.Generate, {
        kind: 'api',
        principal: 'gateway-api',
      }),
    ).toThrow(/Grok Web is disabled/)
    expect(() =>
      assertEngineAdmission(config, geminiDef, Op.Generate, {
        kind: 'api',
        principal: 'gateway-api',
      }),
    ).toThrow(/Gemini Web is disabled/)
  })

  it('does not widen a restricted v1 operation list to full history access during migration', () => {
    const restricted = migrateEngineExposure({
      engineExposureVersion: 1,
      chatgptWebEnabled: true,
      geminiWebEnabled: true,
      engineExposure: {
        chatgptweb: { externalEnabled: true, operations: [Op.Generate] },
        geminiweb: {
          externalEnabled: true,
          operations: [Op.Generate, Op.Append, Op.ListConversations, Op.ReadConversation],
        },
      },
    })
    expect(restricted.engineExposureVersion).toBe(ENGINE_EXPOSURE_VERSION)
    expect(restricted.engineExposure.chatgptweb).toEqual({ externalEnabled: false })
    expect(restricted.engineExposure.geminiweb).toEqual({ externalEnabled: true })
  })

  it('does not accept a body-provided surface as an authenticated caller', () => {
    const config = { apiServerEnabled: true, ...migrateEngineExposure({ apiServerEnabled: true }) }
    expect(() =>
      assertEngineAdmission(config, WEB_ENGINE_DEFINITIONS[0], Op.Generate, {
        surface: 'extension',
      }),
    ).toThrow(/authenticated/)
    expect(() =>
      assertRunAccess({ principal: 'gateway-api' }, { kind: 'extension', principal: 'content:1' }),
    ).toThrow(/different/)
    expect(() =>
      assertRunAccess({ principal: 'gateway-api' }, { kind: 'mcp', principal: 'gateway-api' }),
    ).not.toThrow()
  })

  it('denies privileged history and extension operations to non-admin content callers while keeping admin extension pages and page-card ops working', () => {
    const config = {
      chatgptWebEnabled: true,
      grokWebEnabled: true,
      geminiWebEnabled: true,
    }
    const contentCaller = { kind: 'extension', principal: 'content:12:0', admin: false }
    const adminCaller = { kind: 'extension', principal: 'extension', admin: true }

    for (const def of [chatgptDef, grokDef, geminiDef]) {
      for (const privilegedOp of [Op.ListConversations, Op.ReadConversation]) {
        expect(() => assertEngineAdmission(config, def, privilegedOp, contentCaller)).toThrow(
          /extension page/i,
        )
        expect(() => assertEngineAdmission(config, def, privilegedOp, adminCaller)).not.toThrow()
      }
      // Page chat over CONVERSATION_CHAT_PORT remains allowed for enabled engines
      expect(() => assertEngineAdmission(config, def, Op.Generate, contentCaller)).not.toThrow()
      expect(() => assertEngineAdmission(config, def, Op.Append, contentCaller)).not.toThrow()
    }

    for (const privilegedChatgptOp of [
      'chatgptweb.history.sync',
      'chatgptweb.projects.list',
      'chatgptweb.attachments.upload',
    ]) {
      expect(() =>
        assertEngineAdmission(config, chatgptDef, privilegedChatgptOp, contentCaller),
      ).toThrow(/extension page/i)
      expect(() =>
        assertEngineAdmission(config, chatgptDef, privilegedChatgptOp, adminCaller),
      ).not.toThrow()
    }

    // Low-privilege page-card ops stay allowed on ChatGPT Web, denied on unimplemented Grok Web
    expect(() =>
      assertEngineAdmission(config, chatgptDef, 'chatgptweb.conversation.delete', contentCaller),
    ).not.toThrow()
    expect(() =>
      assertEngineAdmission(config, chatgptDef, 'chatgptweb.message.feedback', contentCaller),
    ).not.toThrow()
    expect(() =>
      assertEngineAdmission(config, grokDef, 'chatgptweb.conversation.delete', contentCaller),
    ).toThrow(/extension page/i)

    expect(effectiveEngineOperations(config, grokDef, contentCaller)).toEqual([
      Op.Generate,
      Op.Append,
    ])
    expect(effectiveEngineOperations(config, grokDef, adminCaller)).toEqual(
      expect.arrayContaining([
        Op.Generate,
        Op.Append,
        Op.ReadConversation,
        Op.ListConversations,
      ]),
    )
  })
})
