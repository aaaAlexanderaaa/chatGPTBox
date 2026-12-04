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

export function hasDynamicCode(node) {
  let found = false
  visit(node, (entry) => {
    if (
      entry.type === 'WithStatement' ||
      entry.type === 'ImportExpression' ||
      (entry.type === 'CallExpression' && identifier(entry.callee, 'eval')) ||
      (entry.type === 'NewExpression' && identifier(entry.callee, 'Function'))
    )
      found = true
  })
  return found
}

export function shadowsGlobalFetch(node) {
  let found = false
  visit(node, (entry) => {
    const names = new Set()
    if (/Function/.test(entry.type)) {
      collectPatternNames(entry.id, names)
      for (const parameter of entry.params) collectPatternNames(parameter, names)
    } else if (entry.type === 'VariableDeclarator' || entry.type === 'ClassDeclaration') {
      collectPatternNames(entry.id, names)
    } else if (entry.type === 'CatchClause') collectPatternNames(entry.param, names)
    const target =
      entry.type === 'AssignmentExpression'
        ? entry.left
        : entry.type === 'UpdateExpression'
        ? entry.argument
        : null
    if (
      names.has('fetch') ||
      identifier(target, 'fetch') ||
      ['window', 'globalThis', 'self'].some((name) => member(target, name, 'fetch'))
    )
      found = true
  })
  return found
}

export function identifier(node, name) {
  return node?.type === 'Identifier' && node.name === name
}

export function member(node, object, property) {
  return (
    node?.type === 'MemberExpression' &&
    identifier(node.object, object) &&
    (node.computed ? node.property?.value : node.property?.name) === property
  )
}

export function terms(node, operator) {
  return node?.type === 'LogicalExpression' && node.operator === operator
    ? [...terms(node.left, operator), ...terms(node.right, operator)]
    : [node]
}

export function declaration(statement) {
  return statement?.type === 'VariableDeclaration' && statement.declarations.length === 1
    ? statement.declarations[0]
    : null
}

export function unboundCallee(node) {
  return node?.type === 'SequenceExpression' &&
    node.expressions.length === 2 &&
    node.expressions[0].value === 0
    ? node.expressions[1]
    : node
}

export function mutates(node, names, allowed = null, descendFunctions = false) {
  let changed = false
  visit(
    node,
    (entry) => {
      if (entry === allowed) return
      let target =
        entry.type === 'AssignmentExpression'
          ? entry.left
          : entry.type === 'UpdateExpression'
          ? entry.argument
          : null
      while (target?.type === 'MemberExpression') target = target.object
      if (target?.type === 'Identifier' && names.has(target.name)) changed = true
    },
    descendFunctions,
  )
  return changed
}

function collectPatternNames(pattern, out) {
  if (!pattern || typeof pattern !== 'object') return
  if (pattern.type === 'Identifier') out.add(pattern.name)
  else if (pattern.type === 'AssignmentPattern') collectPatternNames(pattern.left, out)
  else if (pattern.type === 'RestElement') collectPatternNames(pattern.argument, out)
  else if (pattern.type === 'ArrayPattern') {
    for (const element of pattern.elements) collectPatternNames(element, out)
  } else if (pattern.type === 'ObjectPattern') {
    for (const prop of pattern.properties) {
      collectPatternNames(prop.type === 'RestElement' ? prop.argument : prop.value, out)
    }
  }
}

function collectHoistedVarNames(node, out) {
  visit(
    node,
    (entry) => {
      if (entry.type === 'VariableDeclaration' && entry.kind === 'var') {
        for (const decl of entry.declarations) collectPatternNames(decl.id, out)
      } else if (entry.type === 'FunctionDeclaration' && entry.id) {
        out.add(entry.id.name)
      }
    },
    false,
  )
}

function collectBlockLexicalNames(block, out) {
  for (const statement of block.body || []) {
    if (statement.type === 'VariableDeclaration' && statement.kind !== 'var') {
      for (const decl of statement.declarations) collectPatternNames(decl.id, out)
    } else if (statement.type === 'FunctionDeclaration' && statement.id) {
      out.add(statement.id.name)
    } else if (statement.type === 'ClassDeclaration' && statement.id) {
      out.add(statement.id.name)
    }
  }
}

export function mutatesScoped(
  node,
  names,
  { allowed = null, initializers = null, before = Infinity } = {},
) {
  let changed = false
  function walk(entry, activeNames, isRoot = false) {
    if (!entry || typeof entry !== 'object' || changed) return
    if (Array.isArray(entry)) {
      for (const child of entry) walk(child, activeNames, false)
      return
    }
    if (typeof entry.type !== 'string' || entry.start >= before) return
    if (entry !== allowed) {
      if (
        initializers &&
        entry.type === 'VariableDeclarator' &&
        entry.init &&
        !initializers.has(entry)
      ) {
        const initialized = new Set()
        collectPatternNames(entry.id, initialized)
        if ([...initialized].some((name) => activeNames.has(name))) {
          changed = true
          return
        }
      }
      let target =
        entry.type === 'AssignmentExpression'
          ? entry.left
          : entry.type === 'UpdateExpression'
          ? entry.argument
          : null
      while (target?.type === 'MemberExpression') target = target.object
      if (target?.type === 'Identifier' && activeNames.has(target.name)) {
        changed = true
        return
      }
    }
    let nextNames = activeNames
    if (!isRoot && /Function/.test(entry.type)) {
      const shadowed = new Set()
      for (const param of entry.params || []) collectPatternNames(param, shadowed)
      if (entry.body) collectHoistedVarNames(entry.body, shadowed)
      if (shadowed.size) {
        nextNames = new Set([...activeNames].filter((name) => !shadowed.has(name)))
      }
    } else if (!isRoot && entry.type === 'BlockStatement') {
      const shadowed = new Set()
      collectBlockLexicalNames(entry, shadowed)
      if (shadowed.size) {
        nextNames = new Set([...activeNames].filter((name) => !shadowed.has(name)))
      }
    } else if (entry.type === 'CatchClause' && entry.param) {
      const shadowed = new Set()
      collectPatternNames(entry.param, shadowed)
      if (shadowed.size) {
        nextNames = new Set([...activeNames].filter((name) => !shadowed.has(name)))
      }
    }
    for (const value of Object.values(entry)) {
      if (value && typeof value === 'object') walk(value, nextNames, false)
    }
  }
  walk(node, new Set(names), true)
  return changed
}

export function isUndefinedExpression(node) {
  return (
    (node?.type === 'UnaryExpression' && node.operator === 'void' && node.argument?.value === 0) ||
    identifier(node, 'undefined')
  )
}

export function isEmptyReturn(node) {
  return node?.type === 'ReturnStatement' && !node.argument
}

export function ownsFactoryFunction(factoryBody, moduleSource, source) {
  let owns = false
  visit(factoryBody, (node) => {
    if (
      ['FunctionDeclaration', 'FunctionExpression'].includes(node.type) &&
      moduleSource.slice(node.start - 1, node.end - 1) === source
    ) {
      owns = true
    }
  })
  return owns
}

export function hasInvalidNetworkCalls(factoryBody) {
  let invalid = false
  visit(factoryBody, (node) => {
    if (
      node.type === 'CallExpression' &&
      (identifier(node.callee, 'fetch') ||
        (node.callee?.type === 'MemberExpression' &&
          ['fetch', 'sendBeacon'].includes(node.callee.property?.name)))
    ) {
      invalid = true
    }
  })
  return invalid
}

export function equalProperty(node, object, property, value) {
  return (
    node?.type === 'BinaryExpression' &&
    node.operator === '===' &&
    ((member(node.left, object, property) && node.right?.value === value) ||
      (member(node.right, object, property) && node.left?.value === value))
  )
}

export function locationMember(node, property) {
  return (
    node?.type === 'MemberExpression' &&
    member(node.object, 'window', 'location') &&
    (node.computed ? node.property?.value : node.property?.name) === property
  )
}

export function hasSameOriginCredentialsCheck(routeTerms, parsedUrlName) {
  return (
    routeTerms.some((term) => equalProperty(term, parsedUrlName, 'username', '')) &&
    routeTerms.some((term) => equalProperty(term, parsedUrlName, 'password', '')) &&
    routeTerms.some(
      (term) =>
        term.type === 'BinaryExpression' &&
        term.operator === '===' &&
        ((member(term.left, parsedUrlName, 'origin') && locationMember(term.right, 'origin')) ||
          (member(term.right, parsedUrlName, 'origin') && locationMember(term.left, 'origin'))),
    )
  )
}

export function isNotUndefinedComparison(term, name) {
  return (
    term?.type === 'BinaryExpression' &&
    term.operator === '!==' &&
    ((identifier(term.left, name) && isUndefinedExpression(term.right)) ||
      (identifier(term.right, name) && isUndefinedExpression(term.left)))
  )
}

export function isSimpleSetup(statement, allowInitCalls = false) {
  if (statement?.type !== 'VariableDeclaration') return false
  let invalid = false
  if (!allowInitCalls) {
    visit(statement, (node) => {
      if (/^(?:Call|New|Assignment|Update|Await|Yield)Expression$/.test(node.type)) invalid = true
    })
  }
  return !invalid
}

export function checkAttemptAndSettled(
  attempt,
  settled,
  response,
  send,
  urlArgNode,
  options,
  guardedNames,
) {
  const assignment = attempt?.block?.body?.[0]?.expression
  const fetched = assignment?.right?.argument
  const thrown = attempt?.handler?.body?.body?.[0]
  return (
    attempt?.type === 'TryStatement' &&
    !attempt.finalizer &&
    attempt.block.body.length === 1 &&
    assignment?.type === 'AssignmentExpression' &&
    assignment.operator === '=' &&
    identifier(assignment.left, response) &&
    assignment.right?.type === 'AwaitExpression' &&
    fetched?.type === 'CallExpression' &&
    identifier(fetched.callee, send) &&
    fetched.arguments.length === 2 &&
    urlArgNode(fetched.arguments[0]) &&
    identifier(fetched.arguments[1], options) &&
    attempt.handler?.param?.type === 'Identifier' &&
    attempt.handler.body.body.length === 1 &&
    !mutates(attempt.handler.body, new Set([...guardedNames, attempt.handler.param.name])) &&
    thrown.type === 'ThrowStatement' &&
    thrown.argument?.type === 'SequenceExpression' &&
    identifier(thrown.argument.expressions.at(-1), attempt.handler.param.name) &&
    settled?.type === 'ReturnStatement' &&
    settled.argument?.type === 'SequenceExpression' &&
    identifier(settled.argument.expressions.at(-1), response)
  )
}
