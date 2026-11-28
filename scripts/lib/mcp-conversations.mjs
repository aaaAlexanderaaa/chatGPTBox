export function createTurnCallLimiter(limit) {
  let active = 0
  return async (call) => {
    if (active >= limit) {
      const error = new Error(
        `ChatGPTBox MCP server allows at most ${limit} concurrent turns. No message was sent. Wait for an active turn to finish, then retry.`,
      )
      error.code = 'concurrency_limit'
      throw error
    }
    active++
    try {
      return await call()
    } finally {
      active--
    }
  }
}
