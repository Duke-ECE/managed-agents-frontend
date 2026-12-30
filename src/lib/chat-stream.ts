// Parse a single SSE frame ("event: x\ndata: {...}") into { event, data }.
function parseFrame(frame: string): { event: string; data: unknown } | null {
  let event = 'message'
  const dataLines: string[] = []
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) {
      event = line.slice('event:'.length).trim()
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice('data:'.length).replace(/^ /, ''))
    }
  }
  if (dataLines.length === 0) return null
  const raw = dataLines.join('\n')
  let data: unknown = raw
  try {
    data = JSON.parse(raw)
  } catch {
    // keep the raw string if it is not JSON
  }
  return { event, data }
}

export async function consumeChatStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: string, data: unknown) => void,
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  function dispatch(frame: string): boolean {
    const parsed = parseFrame(frame)
    if (!parsed) return false

    onEvent(parsed.event, parsed.data)
    return parsed.event === 'done' || parsed.event === 'error'
  }

  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      // Keep a trailing CR until the next read tells us whether it is part of CRLF.
      buffer = buffer.replace(/\r\n|\r(?=[\s\S])/g, '\n')
      if (done) buffer = buffer.replace(/\r$/, '\n')

      const frames = buffer.split('\n\n')
      buffer = frames.pop() ?? ''
      for (const frame of frames) {
        if (dispatch(frame)) return
      }

      if (done) {
        if (dispatch(buffer)) return
        throw new Error('Chat stream ended before completion.')
      }
    }
  } finally {
    try {
      await reader.cancel()
    } catch {
      // The stream may already have failed or been aborted by fetch.
    }
    reader.releaseLock()
  }
}
