import {
  functionNode,
  visit,
  identifier,
  member,
  terms,
  declaration,
  unboundCallee,
  ownsFactoryFunction,
  hasDynamicCode,
  shadowsGlobalFetch,
  mutatesScoped,
} from './runtime-fetch-ast.mjs'
import { hasCompatibleChatgptWebTelemetryRoute } from './runtime-fetch-telemetry.mjs'
import { hasCompatibleChatgptWebFetchDelegate } from './runtime-fetch-delegate.mjs'

export function hasCompatibleChatgptWebFetchWrapper(source, moduleSource, delegates = []) {
  const fn = functionNode(source)
  const factory = functionNode(moduleSource)
  if (!fn || !factory || hasDynamicCode(factory) || shadowsGlobalFetch(factory)) return false
  // A direct forwarding wrapper has no setup, callbacks, loops or error handler.
  const forwarded = fn.body?.body?.length === 1 && fn.body.body[0]
  const call = forwarded?.argument
  if (
    fn.async &&
    fn.params.length >= 2 &&
    fn.params.every((param) => param.type === 'Identifier' && param.name !== 'fetch') &&
    forwarded.type === 'ReturnStatement' &&
    call?.type === 'CallExpression' &&
    identifier(call.callee, 'fetch') &&
    call.arguments.length === 2 &&
    call.arguments.every((arg, index) => identifier(arg, fn.params[index].name)) &&
    ownsFactoryFunction(factory.body, moduleSource, source)
  )
    return true
  if (
    !fn?.async ||
    fn.params.length !== 3 ||
    fn.params.some((parameter) => parameter.type !== 'Identifier') ||
    fn.body?.body?.length !== 2 ||
    !factory?.body?.body
  )
    return false
  const metadata = declaration(fn.body.body[0])
  if (
    metadata?.id?.type !== 'Identifier' ||
    metadata.init?.type !== 'ObjectExpression' ||
    metadata.init.properties.length !== 2 ||
    metadata.init.properties.some(
      (property) =>
        property.type !== 'Property' ||
        property.computed ||
        property.kind !== 'init' ||
        !['Identifier', 'Literal'].includes(property.value.type),
    )
  )
    return false
  const properties = Object.fromEntries(
    metadata.init.properties.map((property) => [
      property.key.name || property.key.value,
      property.value,
    ]),
  )
  if (
    properties.cloudflareJsdStateAtRequestStart?.type !== 'Identifier' ||
    !identifier(properties.requestAttempt, fn.params[2].name)
  )
    return false
  const attempt = fn.body.body[1]
  if (
    attempt.type !== 'TryStatement' ||
    attempt.finalizer ||
    attempt.block.body.length !== 2 ||
    attempt.handler?.param?.type !== 'Identifier' ||
    attempt.handler.body.body.length !== 1
  )
    return false
  const response = declaration(attempt.block.body[0])
  const request = response?.init?.argument
  if (
    response?.id?.type !== 'Identifier' ||
    response.init.type !== 'AwaitExpression' ||
    request?.type !== 'CallExpression' ||
    !(
      (identifier(request.callee, 'fetch') && request.arguments.length === 2) ||
      (delegates.some((delegate) =>
        member(unboundCallee(request.callee), delegate.object, delegate.property),
      ) &&
        request.arguments.length === 4 &&
        identifier(request.arguments[2], 'fetch') &&
        identifier(request.arguments[3], fn.params[2].name))
    ) ||
    !request.arguments
      .slice(0, 2)
      .every((argument, index) => identifier(argument, fn.params[index].name))
  )
    return false
  const returned = attempt.block.body[1]
  const sequence = returned.argument?.expressions
  const tracking = sequence?.[0]
  const store = tracking?.callee?.object?.name
  const tracks = (node, value) =>
    node?.type === 'CallExpression' &&
    member(node.callee, store, 'set') &&
    node.arguments.length === 2 &&
    identifier(node.arguments[0], value) &&
    identifier(node.arguments[1], metadata.id.name)
  if (
    returned.type !== 'ReturnStatement' ||
    returned.argument?.type !== 'SequenceExpression' ||
    sequence.length !== 2 ||
    !identifier(sequence[1], response.id.name) ||
    !store ||
    !tracks(tracking, response.id.name)
  )
    return false
  const thrown = attempt.handler.body.body[0]
  const error = attempt.handler.param.name
  const guards = terms(thrown.argument?.expressions?.[0], '&&')
  if (
    thrown.type !== 'ThrowStatement' ||
    thrown.argument?.type !== 'SequenceExpression' ||
    thrown.argument.expressions.length !== 2 ||
    !identifier(thrown.argument.expressions[1], error) ||
    guards.length !== 3 ||
    !['!=', '!=='].includes(guards[0]?.operator) ||
    !(
      (guards[0].left?.value === null && identifier(guards[0].right, error)) ||
      (guards[0].right?.value === null && identifier(guards[0].left, error))
    ) ||
    !['==', '==='].includes(guards[1]?.operator) ||
    !(
      (guards[1].left?.value === 'object' &&
        guards[1].right?.operator === 'typeof' &&
        identifier(guards[1].right.argument, error)) ||
      (guards[1].right?.value === 'object' &&
        guards[1].left?.operator === 'typeof' &&
        identifier(guards[1].left.argument, error))
    ) ||
    !tracks(guards[2], error)
  )
    return false
  const privateStore = factory.body.body
    .flatMap((node) => node.declarations || [])
    .find((node) => identifier(node.id, store))
  let changed = false
  let ownsFunction = false
  visit(factory.body, (node) => {
    if (
      (node.type === 'AssignmentExpression' &&
        (identifier(node.left, store) || node.left?.object?.name === store)) ||
      (node.type === 'UpdateExpression' && identifier(node.argument, store))
    )
      changed = true
    if (
      ['FunctionDeclaration', 'FunctionExpression'].includes(node.type) &&
      moduleSource.slice(node.start - 1, node.end - 1) === source
    )
      ownsFunction = true
  })
  return (
    ownsFunction &&
    !changed &&
    privateStore?.init?.type === 'NewExpression' &&
    identifier(privateStore.init.callee, 'WeakMap') &&
    privateStore.init.arguments.length === 0
  )
}

export function getChatgptWebFetchWrappers(module, modules) {
  return importedFunctions(module, modules, (dependency) => {
    const delegates = importedFunctions(dependency, modules, (delegate) => {
      const routes = importedFunctions(delegate, modules, (routeModule) =>
        Object.entries(routeModule.functions || {}).filter(([, source]) =>
          hasCompatibleChatgptWebTelemetryRoute(source, routeModule.source),
        ),
      )
      return Object.entries(delegate.functions || {})
        .filter(([, source]) =>
          hasCompatibleChatgptWebFetchDelegate(source, delegate.source, routes),
        )
        .map(([name, source]) => [name, source, routes])
    })
    return Object.entries(dependency.functions || {})
      .filter(([, source]) =>
        hasCompatibleChatgptWebFetchWrapper(source, dependency.source, delegates),
      )
      .map(([name, source]) => [name, source, delegates])
  })
}

function importedFunctions(module, modules, select) {
  const factory = functionNode(module.source)
  const loader = factory?.params?.[2]?.name
  if (!loader || hasDynamicCode(factory)) return []
  const bindings = (factory.body?.body || [])
    .flatMap((node) => node.declarations || [])
    .filter(
      (node) =>
        node.id?.type === 'Identifier' &&
        node.init?.type === 'CallExpression' &&
        identifier(node.init.callee, loader) &&
        node.init.arguments.length === 1 &&
        typeof node.init.arguments[0].value === 'string',
    )
  return bindings.flatMap((binding) => {
    if (mutatesScoped(factory.body, new Set([binding.id.name]))) return []
    const dependency = modules.find((entry) => entry.id === binding.init.arguments[0].value)
    if (!dependency) return []
    return select(dependency).map(([name, source, delegates]) => ({
      object: binding.id.name,
      property: name,
      module: dependency.id,
      export: name,
      source,
      moduleSource: dependency.source,
      ...(delegates?.length ? { delegates } : {}),
    }))
  })
}
