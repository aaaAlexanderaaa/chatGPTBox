import {
  functionNode,
  visit,
  identifier,
  member,
  terms,
  unboundCallee,
  hasDynamicCode,
  mutatesScoped,
  shadowsGlobalFetch,
} from './runtime-fetch-ast.mjs'

export { functionNode, visit } from './runtime-fetch-ast.mjs'
export { getChatgptWebFetchWrappers } from './runtime-fetch-wrapper.mjs'

// Only expressions that execute on every path to the first request can prove
// identity/assertion checks. In particular, a loop body or an if branch cannot.
function eager(node, callback) {
  if (!node || typeof node !== 'object' || /Function/.test(node.type || '')) return
  callback(node)
  if (node.type === 'IfStatement' || node.type === 'ConditionalExpression') {
    eager(node.test, callback)
  } else if (node.type === 'LogicalExpression') {
    eager(node.left, callback)
  } else if (node.type === 'ForOfStatement' || node.type === 'ForInStatement') {
    eager(node.right, callback)
  } else if (/^(?:For|While|DoWhile|Switch|Try)Statement$/.test(node.type)) {
    // No evidence is inferred from paths that may not execute or may catch errors.
  } else {
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach((child) => eager(child, callback))
      else if (value && typeof value === 'object') eager(value, callback)
    }
  }
}

export function hasCompatibleChatgptWebNativeFetch(source, wrappers = []) {
  const fn = functionNode(source)
  if (
    !fn?.async ||
    fn.params.length < 4 ||
    fn.params.slice(0, 4).some((parameter) => parameter.type !== 'Identifier') ||
    hasDynamicCode(fn) ||
    shadowsGlobalFetch(fn)
  )
    return false
  const options = fn.params[1].name
  const assertion = fn.params[3].name
  const nodes = []
  visit(fn.body, (node) => nodes.push(node), false)
  const isRequest = (node) =>
    node?.type === 'CallExpression' &&
    (identifier(node.callee, 'fetch') ||
      wrappers.some((wrapper) =>
        member(unboundCallee(node.callee), wrapper.object, wrapper.property),
      ))
  const calls = nodes.filter(isRequest)
  const first = nodes.find(
    (node) =>
      node.type === 'VariableDeclarator' &&
      node.id?.type === 'Identifier' &&
      node.init?.type === 'AwaitExpression' &&
      isRequest(node.init.argument),
  )
  if (
    !first ||
    calls[0] !== first.init.argument ||
    !fn.body.body.some((statement) => statement.declarations?.includes(first))
  )
    return false
  const response = first.id.name
  const flag = nodes.find(
    (node) =>
      node.type === 'VariableDeclarator' &&
      terms(node.init, '||').some(
        (term) =>
          term?.type === 'BinaryExpression' &&
          term.operator === '===' &&
          ((term.left?.value === 'never' && member(term.right, options, 'retry')) ||
            (term.right?.value === 'never' && member(term.left, options, 'retry'))),
      ),
  )
  if (!flag?.id?.name || !fn.body.body.some((statement) => statement.declarations?.includes(flag)))
    return false
  const stop = fn.body.body.find(
    (node) =>
      node.type === 'IfStatement' &&
      node.start > first.end &&
      terms(node.test, '||').some((term) => identifier(term, flag.id.name)) &&
      node.consequent?.type === 'ReturnStatement' &&
      identifier(node.consequent.argument, response),
  )
  if (
    !stop ||
    flag.end > stop.start ||
    calls.slice(1).some((call) => call.start < stop.end) ||
    mutatesScoped(fn.body, new Set([options, flag.id.name, response]), {
      initializers: new Set([first, flag]),
      before: stop.end,
    })
  )
    return false
  const requestCallees = new Set(calls.map((call) => unboundCallee(call.callee)))
  let escapedRequest = false
  for (const statement of fn.body.body.filter((entry) => entry.start < stop.end)) {
    // Includes nested callbacks and aliases: the request must occur at one of
    // the verified call sites, not in a closure skipped by outer-flow analysis.
    visit(statement, (node) => {
      if (
        (identifier(node, 'fetch') ||
          ['window', 'globalThis', 'self'].some((name) => member(node, name, 'fetch')) ||
          wrappers.some((wrapper) => member(node, wrapper.object, wrapper.property))) &&
        !requestCallees.has(node)
      )
        escapedRequest = true
    })
  }
  if (escapedRequest) return false
  const before = []
  for (const statement of fn.body.body) {
    if (statement.start > first.start) break
    eager(statement, (node) => {
      if (node.start < first.start) before.push(node)
    })
  }
  const checksIdentity = before.some(
    (node) =>
      node.type === 'CallExpression' &&
      node.arguments.some((argument) => member(argument, options, 'expectedIdentity')),
  )
  const callsAssertion = before.some(
    (node) => node.type === 'CallExpression' && identifier(node.callee, assertion),
  )
  const input = first.init.argument.arguments[1]
  const inputObject =
    input?.type === 'ObjectExpression'
      ? input
      : before.find(
          (node) => node.type === 'VariableDeclarator' && identifier(node.id, input?.name),
        )?.init
  if (
    nodes.some(
      (node) =>
        node.start < first.start &&
        node.type === 'AssignmentExpression' &&
        ((input?.type === 'Identifier' &&
          (identifier(node.left, input.name) || member(node.left, input.name, 'signal'))) ||
          identifier(node.left, assertion)),
    )
  )
    return false
  const passesSignal = inputObject?.properties?.some(
    (node) =>
      node.type === 'Property' &&
      (node.key.name || node.key.value) === 'signal' &&
      member(node.value, options, 'signal'),
  )
  return checksIdentity && callsAssertion && !!passesSignal
}
