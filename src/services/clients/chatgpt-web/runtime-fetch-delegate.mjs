import {
  functionNode,
  visit,
  identifier,
  member,
  terms,
  declaration,
  mutates,
  mutatesScoped,
  isUndefinedExpression,
  isEmptyReturn,
  ownsFactoryFunction,
  hasInvalidNetworkCalls,
  equalProperty,
  locationMember,
  hasSameOriginCredentialsCheck,
  isSimpleSetup,
  checkAttemptAndSettled,
} from './runtime-fetch-ast.mjs'
import { hasCompatibleSplitTelemetryGuards } from './runtime-fetch-telemetry.mjs'

function hasCompatibleFirstRequestGate(node, stable, send) {
  let innerMutation = false
  visit(
    node,
    (entry) => {
      if (entry.type === 'FunctionExpression' || entry.type === 'ArrowFunctionExpression') {
        const paramNames = new Set(entry.params.map((parameter) => parameter.name).filter(Boolean))
        if (mutatesScoped(entry.body, paramNames)) innerMutation = true
      }
      if (entry.type === 'CallExpression' && identifier(entry.callee, send)) innerMutation = true
    },
    true,
  )
  return !innerMutation && !mutatesScoped(node, stable)
}

function hasCompatibleChatgptWebSplitFetchDelegate(source, moduleSource, routes = []) {
  if (!routes.length) return false
  const fn = functionNode(source)
  const factory = functionNode(moduleSource)
  if (
    !fn?.async ||
    fn.params.length !== 3 ||
    fn.params.some((parameter) => parameter.type !== 'Identifier') ||
    ![5, 6].includes(fn.body?.body?.length) ||
    !factory?.body?.body
  ) {
    return false
  }
  const [url, options, send] = fn.params.map((parameter) => parameter.name)
  const [setup, gateStatement, ...restStatements] = fn.body.body
  const [firstRequestGate, skipped, metadata, attempt, settled] =
    fn.body.body.length === 6
      ? [gateStatement, ...restStatements]
      : [null, gateStatement, ...restStatements]
  if (setup.type !== 'VariableDeclaration' || setup.declarations.length !== 4) return false
  const [responseDecl, attemptDecl, configDecl, diagDecl] = setup.declarations
  const response = responseDecl.id?.name
  const configuration = configDecl.id?.name
  const diagnostic = diagDecl.id?.name
  const gateInit = diagDecl.init
  const gate = gateInit?.consequent?.callee
  if (
    !response ||
    responseDecl.init ||
    attemptDecl.id?.type !== 'Identifier' ||
    !isSimpleSetup({ type: 'VariableDeclaration', declarations: [attemptDecl] }) ||
    !configuration ||
    configDecl.init?.type !== 'Identifier' ||
    !diagnostic ||
    gateInit?.type !== 'ConditionalExpression' ||
    !identifier(gateInit.test, configuration) ||
    !isUndefinedExpression(gateInit.alternate) ||
    gateInit.consequent?.type !== 'CallExpression' ||
    gate?.type !== 'FunctionExpression' ||
    gate.async ||
    gate.params.length !== 3 ||
    gate.params.some((parameter) => parameter.type !== 'Identifier') ||
    gateInit.consequent.arguments.length !== 3 ||
    !gateInit.consequent.arguments.every((argument, index) =>
      identifier(argument, [configuration, url, options][index]),
    )
  ) {
    return false
  }
  const guard = gate.body?.body?.[0]
  const guarded = guard?.block?.body
  const parsed = declaration(guarded?.[1])
  const routeGuard = guarded?.[2]
  if (
    gate.body.body.length !== 1 ||
    guard.type !== 'TryStatement' ||
    guard.finalizer ||
    guard.handler?.body?.body?.length !== 1 ||
    !isEmptyReturn(guard.handler.body.body[0]) ||
    guarded?.[0]?.type !== 'IfStatement' ||
    guarded[0].alternate ||
    !isEmptyReturn(guarded[0].consequent) ||
    parsed?.id?.type !== 'Identifier' ||
    parsed.init?.type !== 'CallExpression' ||
    parsed.init.callee?.type !== 'Identifier' ||
    parsed.init.arguments.length !== 2 ||
    !identifier(parsed.init.arguments[0], gate.params[1].name) ||
    !identifier(parsed.init.arguments[1], gate.params[2].name) ||
    routeGuard?.type !== 'IfStatement' ||
    routeGuard.alternate ||
    !isEmptyReturn(routeGuard.consequent) ||
    routeGuard.test?.type !== 'LogicalExpression' ||
    routeGuard.test.operator !== '||' ||
    routeGuard.test.left?.type !== 'UnaryExpression' ||
    routeGuard.test.left.operator !== '!' ||
    !identifier(routeGuard.test.left.argument, parsed.id.name)
  ) {
    return false
  }
  if (!hasCompatibleSplitTelemetryGuards(factory.body, parsed.init.callee.name, routes)) {
    return false
  }
  const forwards = (node) =>
    node?.type === 'CallExpression' &&
    identifier(node.callee, send) &&
    node.arguments.length === 2 &&
    identifier(node.arguments[0], url) &&
    identifier(node.arguments[1], options)
  const isSkippedTest = (test) =>
    test?.type === 'LogicalExpression' &&
    test.operator === '||' &&
    test.left?.type === 'UnaryExpression' &&
    test.left.operator === '!' &&
    test.right?.type === 'UnaryExpression' &&
    test.right.operator === '!' &&
    ((identifier(test.left.argument, configuration) &&
      identifier(test.right.argument, diagnostic)) ||
      (identifier(test.left.argument, diagnostic) &&
        identifier(test.right.argument, configuration)))
  const skippedTest =
    !firstRequestGate && skipped?.test?.type === 'SequenceExpression'
      ? skipped.test.expressions.at(-1)
      : skipped?.test
  const gateExpressions =
    !firstRequestGate && skipped?.test?.type === 'SequenceExpression'
      ? skipped.test.expressions.slice(0, -1)
      : firstRequestGate
      ? [firstRequestGate]
      : []
  const validGate = firstRequestGate
    ? firstRequestGate.type === 'IfStatement' &&
      !firstRequestGate.alternate &&
      firstRequestGate.consequent?.type === 'EmptyStatement'
    : skipped?.test?.type === 'SequenceExpression' && skipped.test.expressions.length >= 2
  const skippedCheck =
    skipped?.type === 'IfStatement' &&
    !skipped.alternate &&
    isSkippedTest(skippedTest) &&
    skipped.consequent?.type === 'ReturnStatement' &&
    forwards(skipped.consequent.argument)
  if (
    !validGate ||
    !skippedCheck ||
    declaration(metadata)?.init?.type !== 'ArrowFunctionExpression'
  ) {
    return false
  }
  const directSendCalls = []
  const nestedSendCalls = []
  visit(
    fn.body,
    (node) => {
      if (node.type === 'CallExpression' && identifier(node.callee, send))
        directSendCalls.push(node)
    },
    false,
  )
  for (const statement of fn.body.body) {
    visit(
      statement,
      (node) => {
        if (
          node !== statement &&
          (node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression')
        ) {
          const shadowed = new Set(node.params.map((parameter) => parameter.name))
          if (!shadowed.has(send)) {
            visit(node.body, (inner) => {
              if (inner.type === 'CallExpression' && identifier(inner.callee, send)) {
                nestedSendCalls.push(inner)
              }
            })
          }
        }
      },
      true,
    )
  }
  const assignment = attempt?.block?.body?.[0]?.expression
  const stable = new Set([url, options, send, configuration, diagnostic, response])
  const shadows = new Set(gate.params.map((parameter) => parameter.name))
  const gateProtected = new Set([
    ...[url, options, send].filter((name) => !shadows.has(name)),
    gate.params[1].name,
    gate.params[2].name,
  ])
  return (
    ownsFactoryFunction(factory.body, moduleSource, source) &&
    !hasInvalidNetworkCalls(factory.body) &&
    directSendCalls.length === 2 &&
    nestedSendCalls.length === 0 &&
    !mutates(fn.body, stable, assignment, false) &&
    gateExpressions.every((entry) => hasCompatibleFirstRequestGate(entry, stable, send)) &&
    !mutatesScoped(metadata, stable) &&
    !mutatesScoped(settled, stable) &&
    !mutatesScoped(gate.body, gateProtected) &&
    checkAttemptAndSettled(
      attempt,
      settled,
      response,
      send,
      (node) => member(node, diagnostic, 'url'),
      options,
      [...stable],
    ) &&
    !mutatesScoped(attempt.handler.body, new Set([...stable, attempt.handler.param.name]))
  )
}

// The October 31 frontend delegates tracking to a diagnostics helper. Its
// decorated branch is restricted to the site's /ces/v1/rgstr telemetry URL;
// other requests return the supplied fetch(url, options) directly. Recognize
// that branch boundary and the single attempt, rather than accepting any helper
// merely because the caller passes fetch as an argument.
export function hasCompatibleChatgptWebFetchDelegate(source, moduleSource, routes = []) {
  if (hasCompatibleChatgptWebSplitFetchDelegate(source, moduleSource, routes)) return true
  const fn = functionNode(source)
  const factory = functionNode(moduleSource)
  if (
    !fn?.async ||
    fn.params.length !== 3 ||
    fn.params.some((parameter) => parameter.type !== 'Identifier') ||
    fn.body?.body?.length !== 7 ||
    !factory?.body?.body
  )
    return false
  const [url, options, send] = fn.params.map((parameter) => parameter.name)
  const [setup, inactive, decorate, skipped, metadata, attempt, settled] = fn.body.body
  const response = setup.declarations?.[0]?.id?.name
  const configuration = setup.declarations?.[2]?.id?.name
  const decoration = declaration(decorate)
  const diagnostic = decoration?.id?.name
  const gate = decoration?.init?.callee
  const forwards = (node) =>
    node?.type === 'CallExpression' &&
    identifier(node.callee, send) &&
    node.arguments.length === 2 &&
    identifier(node.arguments[0], url) &&
    identifier(node.arguments[1], options)
  const fallback = (node, condition) =>
    node?.type === 'IfStatement' &&
    !node.alternate &&
    node.test?.type === 'UnaryExpression' &&
    node.test.operator === '!' &&
    identifier(node.test.argument, condition) &&
    node.consequent?.type === 'ReturnStatement' &&
    forwards(node.consequent.argument)
  if (
    !isSimpleSetup(setup) ||
    setup.declarations.length !== 3 ||
    !response ||
    setup.declarations[0].init ||
    !configuration ||
    setup.declarations[2].init?.type !== 'Identifier' ||
    !fallback(inactive, configuration) ||
    !diagnostic ||
    gate?.type !== 'FunctionExpression' ||
    gate.async ||
    gate.params.length !== 3 ||
    gate.params.some((parameter) => parameter.type !== 'Identifier') ||
    decoration.init.arguments.length !== 3 ||
    !decoration.init.arguments.every((argument, index) =>
      identifier(argument, [configuration, url, options][index]),
    ) ||
    !fallback(skipped, diagnostic) ||
    declaration(metadata)?.init?.type !== 'ArrowFunctionExpression'
  )
    return false
  const guard = gate.body?.body?.[0]
  const guarded = guard?.block?.body
  const parsed = declaration(guarded?.[1])
  const routeGuard = guarded?.[2]
  const parser = factory.body.body.find(
    (node) => node.type === 'FunctionDeclaration' && identifier(parsed?.init?.callee, node.id.name),
  )
  const parsedUrl = parser?.body?.body?.[0]?.declarations?.[0]
  const result = parser?.body?.body?.[1]?.argument
  const route = terms(result?.test, '&&')
  if (
    gate.body.body.length !== 1 ||
    guard.type !== 'TryStatement' ||
    guard.finalizer ||
    guard.handler?.body?.body?.length !== 1 ||
    !isEmptyReturn(guard.handler.body.body[0]) ||
    guarded?.[0]?.type !== 'IfStatement' ||
    guarded[0].alternate ||
    !isEmptyReturn(guarded[0].consequent) ||
    parsed?.id?.type !== 'Identifier' ||
    parsed.init?.arguments?.length !== 1 ||
    !identifier(parsed.init.arguments[0], gate.params[1].name) ||
    routeGuard?.type !== 'IfStatement' ||
    routeGuard.alternate ||
    !isEmptyReturn(routeGuard.consequent) ||
    routeGuard.test?.type !== 'LogicalExpression' ||
    routeGuard.test.operator !== '||' ||
    routeGuard.test.left?.operator !== '!' ||
    !identifier(routeGuard.test.left.argument, parsed.id.name) ||
    parser?.async ||
    parser?.params?.length !== 1 ||
    parser.params[0].type !== 'Identifier' ||
    parser.body.body.length !== 2 ||
    parsedUrl?.id?.type !== 'Identifier' ||
    parsedUrl.init?.type !== 'NewExpression' ||
    !identifier(parsedUrl.init.callee, 'URL') ||
    parsedUrl.init.arguments.length !== 2 ||
    !identifier(parsedUrl.init.arguments[0], parser.params[0].name) ||
    !locationMember(parsedUrl.init.arguments[1], 'href') ||
    parser.body.body[0].declarations.length !== 1 ||
    parser.body.body[1].type !== 'ReturnStatement' ||
    result?.type !== 'ConditionalExpression' ||
    !identifier(result.consequent, parsedUrl.id.name) ||
    !isUndefinedExpression(result.alternate) ||
    route.length !== 4 ||
    !route.some((term) => equalProperty(term, parsedUrl.id.name, 'pathname', '/ces/v1/rgstr')) ||
    !hasSameOriginCredentialsCheck(route, parsedUrl.id.name)
  )
    return false
  const calls = []
  visit(fn.body, (node) => {
    if (node.type === 'CallExpression' && identifier(node.callee, send)) calls.push(node)
  })
  const assignment = attempt.block?.body?.[0]?.expression
  const stable = new Set([url, options, send, configuration, diagnostic, response])
  const shadows = gate.params.map((parameter) => parameter.name)
  return (
    ownsFactoryFunction(factory.body, moduleSource, source) &&
    !hasInvalidNetworkCalls(factory.body) &&
    !mutates(fn.body, stable, assignment) &&
    !mutates(
      gate.body,
      new Set([
        ...[url, options, send].filter((name) => !shadows.includes(name)),
        gate.params[1].name,
        gate.params[2].name,
      ]),
    ) &&
    calls.length === 3 &&
    checkAttemptAndSettled(
      attempt,
      settled,
      response,
      send,
      (node) => member(node, diagnostic, 'url'),
      options,
      [attempt.handler?.param?.name],
    )
  )
}

// Recognize the reviewed tracking wrapper by its behavior, with synthetic/local
// names allowed. Its only call that can do I/O must be fetch(url, options), once.
// Metadata uses a private WeakMap; the original response/error is returned/thrown.
