import { parse } from 'acorn'

export function functionNode(source) {
  try {
    const node = parse(`(${source})`, { ecmaVersion: 'latest' }).body[0].expression
    return ['FunctionExpression', 'ArrowFunctionExpression'].includes(node.type) ? node : null
  } catch {
    try {
      return parse(`({${source}})`, { ecmaVersion: 'latest' }).body[0].expression.properties[0]
        .value
    } catch {
      return null
    }
  }
}

export function visit(node, callback, descendFunctions = true) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    node.forEach((child) => visit(child, callback, descendFunctions))
    return
  }
  if (typeof node.type !== 'string') return
  callback(node)
  if (!descendFunctions && /Function/.test(node.type)) return
  for (const value of Object.values(node)) {
    if (value && typeof value === 'object') visit(value, callback, descendFunctions)
  }
}

function identifier(node, name) {
  return node?.type === 'Identifier' && node.name === name
}

function member(node, object, property) {
  return (
    node?.type === 'MemberExpression' &&
    identifier(node.object, object) &&
    (node.computed ? node.property?.value : node.property?.name) === property
  )
}

function terms(node, operator) {
  return node?.type === 'LogicalExpression' && node.operator === operator
    ? [...terms(node.left, operator), ...terms(node.right, operator)]
    : [node]
}

function unboundCallee(node) {
  return node?.type === 'SequenceExpression' &&
    node.expressions.length === 2 &&
    node.expressions[0].value === 0
    ? node.expressions[1]
    : node
}

function hasDynamicCode(node) {
  let found = false
  visit(node, (entry) => {
    if (found) return
    if (
      entry.type === 'WithStatement' ||
      entry.type === 'ImportExpression' ||
      (entry.type === 'CallExpression' && identifier(entry.callee, 'eval')) ||
      (entry.type === 'NewExpression' && identifier(entry.callee, 'Function'))
    ) {
      found = true
    }
  })
  return found
}

// Recognize imported fetch wrappers (such as ChatGPT's request-tracking helper)
// without pinning OpenAI's internal telemetry implementation details.
export function getChatgptWebFetchWrappers(module, modules) {
  const factory = functionNode(module.source)
  const loader = factory?.params?.[2]?.name
  if (!loader) return []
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
    const dependency = modules.find((entry) => entry.id === binding.init.arguments[0].value)
    if (!dependency) return []
    return Object.entries(dependency.functions || {})
      .filter(([, source]) => {
        const fn = functionNode(source)
        if (!fn || fn.params.length < 2 || hasDynamicCode(fn)) return false
        let referencesFetch = false
        visit(fn.body, (node) => {
          if (node.type === 'Identifier' && node.name === 'fetch') referencesFetch = true
        })
        return referencesFetch
      })
      .map(([name, source]) => ({
        object: binding.id.name,
        property: name,
        module: dependency.id,
        export: name,
        source,
      }))
  })
}

// Only expressions that execute on every path to the first request confirm
// pre-request identity and assertion checks.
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
    // Skip conditional/loop/try bodies.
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
    hasDynamicCode(fn)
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
  if (!first || calls[0] !== first.init.argument) return false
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
  if (!flag?.id?.name) return false
  const stop = fn.body.body.find(
    (node) =>
      node.type === 'IfStatement' &&
      node.start > first.end &&
      terms(node.test, '||').some((term) => identifier(term, flag.id.name)) &&
      node.consequent?.type === 'ReturnStatement' &&
      identifier(node.consequent.argument, response),
  )
  if (!stop || flag.end > stop.start || calls.slice(1).some((call) => call.start < stop.end)) {
    return false
  }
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
  const passesSignal = inputObject?.properties?.some(
    (node) =>
      node.type === 'Property' &&
      (node.key.name || node.key.value) === 'signal' &&
      member(node.value, options, 'signal'),
  )
  return checksIdentity && callsAssertion && !!passesSignal
}
