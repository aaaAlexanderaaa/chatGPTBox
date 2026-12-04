import {
  functionNode,
  identifier,
  member,
  terms,
  unboundCallee,
  mutates,
  mutatesScoped,
  isUndefinedExpression,
  ownsFactoryFunction,
  hasInvalidNetworkCalls,
  locationMember,
  hasSameOriginCredentialsCheck,
  isNotUndefinedComparison,
} from './runtime-fetch-ast.mjs'

const ALLOWED_TELEMETRY_PATHS = new Set(['/ces/v1/rgstr', '/ces/v1/%72gstr'])

export function hasCompatibleChatgptWebTelemetryRoute(source, moduleSource) {
  const fn = functionNode(source)
  const factory = functionNode(moduleSource)
  if (
    !fn ||
    fn.async ||
    fn.params.length !== 1 ||
    fn.params[0].type !== 'Identifier' ||
    fn.body?.body?.length !== 1 ||
    fn.body.body[0]?.type !== 'ReturnStatement' ||
    !factory?.body?.body
  ) {
    return false
  }
  const constants = new Map()
  for (const statement of factory.body.body) {
    if (statement.type !== 'VariableDeclaration') continue
    for (const entry of statement.declarations) {
      if (entry.id?.type === 'Identifier' && typeof entry.init?.value === 'string') {
        constants.set(entry.id.name, entry.init.value)
      }
    }
  }
  if (
    !ownsFactoryFunction(factory.body, moduleSource, source) ||
    hasInvalidNetworkCalls(factory.body) ||
    mutates(factory.body, new Set(constants.keys()), null, true)
  ) {
    return false
  }
  const param = fn.params[0].name
  const matchedPaths = new Set()
  const validChain = (node) => {
    if (isUndefinedExpression(node)) return matchedPaths.size > 0
    if (node?.type !== 'ConditionalExpression') return false
    const test = node.test
    if (test?.type !== 'BinaryExpression' || test.operator !== '===') return false
    const candidate = identifier(test.left, param)
      ? test.right
      : identifier(test.right, param)
      ? test.left
      : null
    const resolved =
      typeof candidate?.value === 'string'
        ? candidate.value
        : candidate?.type === 'Identifier' && candidate.name !== param
        ? constants.get(candidate.name)
        : null
    if (
      !resolved ||
      !ALLOWED_TELEMETRY_PATHS.has(resolved) ||
      typeof node.consequent?.value !== 'string' ||
      !node.consequent.value
    ) {
      return false
    }
    matchedPaths.add(resolved)
    return validChain(node.alternate)
  }
  return validChain(fn.body.body[0].argument) && matchedPaths.has('/ces/v1/rgstr')
}

export function hasCompatibleSplitTelemetryGuards(factoryBody, requestGuardName, routes) {
  const requestGuard = factoryBody.body.find(
    (node) => node.type === 'FunctionDeclaration' && identifier(node.id, requestGuardName),
  )
  if (
    !requestGuard ||
    requestGuard.async ||
    requestGuard.params.length !== 2 ||
    requestGuard.params.some((parameter) => parameter.type !== 'Identifier') ||
    requestGuard.body?.body?.length !== 1
  ) {
    return false
  }
  const [reqUrl, reqOptions] = requestGuard.params.map((parameter) => parameter.name)
  const reqCheck = requestGuard.body.body[0]
  const reqCall = reqCheck?.consequent?.argument
  if (
    reqCheck?.type !== 'IfStatement' ||
    reqCheck.alternate ||
    reqCheck.consequent?.type !== 'ReturnStatement' ||
    reqCall?.type !== 'CallExpression' ||
    reqCall.callee?.type !== 'Identifier' ||
    reqCall.arguments.length !== 1 ||
    !identifier(reqCall.arguments[0], reqUrl) ||
    mutates(requestGuard.body, new Set([reqUrl, reqOptions]), null, true)
  ) {
    return false
  }
  const urlGuardName = reqCall.callee.name
  const urlGuard = factoryBody.body.find(
    (node) => node.type === 'FunctionDeclaration' && identifier(node.id, urlGuardName),
  )
  const urlInit = urlGuard?.body?.body?.[0]
  const urlReturn = urlGuard?.body?.body?.[1]?.argument
  if (
    !urlGuard ||
    urlGuard.async ||
    urlGuard.params.length !== 1 ||
    urlGuard.params[0].type !== 'Identifier' ||
    urlGuard.body.body.length !== 2 ||
    urlInit?.type !== 'VariableDeclaration' ||
    urlInit.declarations.length !== 2 ||
    urlGuard.body.body[1]?.type !== 'ReturnStatement' ||
    urlReturn?.type !== 'ConditionalExpression' ||
    !isUndefinedExpression(urlReturn.alternate)
  ) {
    return false
  }
  const [parsedDecl, routeDecl] = urlInit.declarations
  const parsedUrlName = parsedDecl.id?.name
  const routeName = routeDecl.id?.name
  const routeCall = routeDecl.init
  const routeTerms = terms(urlReturn.test, '&&')
  const checksPost =
    reqCheck.test?.type === 'LogicalExpression' &&
    reqCheck.test.operator === '&&' &&
    reqCheck.test.left?.type === 'UnaryExpression' &&
    reqCheck.test.left.operator === '!' &&
    terms(reqCheck.test.left.argument, '||').some((term) => {
      if (term?.type !== 'BinaryExpression' || term.operator !== '!==') return false
      const call =
        term.left?.type === 'ChainExpression'
          ? term.left.expression
          : term.right?.type === 'ChainExpression'
          ? term.right.expression
          : null
      const literal = term.left?.value ?? term.right?.value
      return (
        literal === 'POST' &&
        call?.type === 'CallExpression' &&
        call.callee?.type === 'MemberExpression' &&
        (call.callee.computed ? call.callee.property?.value : call.callee.property?.name) ===
          'toUpperCase' &&
        member(call.callee.object, reqOptions, 'method')
      )
    })
  const protectedNames = new Set([
    requestGuardName,
    urlGuardName,
    ...routes.map((route) => route.object),
  ])
  return (
    checksPost &&
    !mutatesScoped(factoryBody, protectedNames) &&
    parsedUrlName &&
    parsedDecl.init?.type === 'NewExpression' &&
    identifier(parsedDecl.init.callee, 'URL') &&
    parsedDecl.init.arguments.length === 2 &&
    identifier(parsedDecl.init.arguments[0], urlGuard.params[0].name) &&
    locationMember(parsedDecl.init.arguments[1], 'href') &&
    routeName &&
    routeCall?.type === 'CallExpression' &&
    routes.some((route) => member(unboundCallee(routeCall.callee), route.object, route.property)) &&
    routeCall.arguments.length === 1 &&
    member(routeCall.arguments[0], parsedUrlName, 'pathname') &&
    routeTerms.length === 4 &&
    hasSameOriginCredentialsCheck(routeTerms, parsedUrlName) &&
    routeTerms.some((term) => isNotUndefinedComparison(term, routeName)) &&
    urlReturn.consequent?.type === 'ObjectExpression' &&
    !mutatesScoped(urlGuard.body, new Set([urlGuard.params[0].name, parsedUrlName, routeName]))
  )
}
