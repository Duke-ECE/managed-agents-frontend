import assert from 'node:assert/strict'
import { test } from 'node:test'
import { consumeChatStream } from '../src/lib/chat-stream.ts'

const encoder = new TextEncoder()

function streamOf(chunks) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
}

test('parses chat frames when CRLF and Chinese characters split across reads', async () => {
  const payload = [
    ': heartbeat',
    '',
    'event: text_delta',
    'data: {"delta":"你好"}',
    '',
    'event: tool_result',
    'data: {"tool":"read",',
    'data: "ok":false}',
    '',
    'event: done',
    'data: {"output_tokens":2}',
    '',
    '',
  ].join('\r\n')
  const bytes = encoder.encode(payload)
  const body = streamOf(Array.from(bytes, (_, index) => bytes.subarray(index, index + 1)))
  const events = []

  await consumeChatStream(body, (...event) => events.push(event))

  assert.deepEqual(events, [
    ['text_delta', { delta: '你好' }],
    ['tool_result', { tool: 'read', ok: false }],
    ['done', { output_tokens: 2 }],
  ])
  assert.equal(body.locked, false)
})

test('reports an interrupted stream after delivering partial text', async () => {
  const body = streamOf([encoder.encode('event: text_delta\ndata: {"delta":"partial"}\n\n')])
  const events = []

  await assert.rejects(consumeChatStream(body, (...event) => events.push(event)), /ended before completion/)

  assert.deepEqual(events, [['text_delta', { delta: 'partial' }]])
  assert.equal(body.locked, false)
})

test('delivers a server error as the terminal event and cancels the unread body', async () => {
  let cancelled = false
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('event: error\ndata: {"message":"sandbox unavailable"}\n\n'))
    },
    cancel() {
      cancelled = true
    },
  })
  const events = []

  await consumeChatStream(body, (...event) => events.push(event))

  assert.deepEqual(events, [['error', { message: 'sandbox unavailable' }]])
  assert.equal(cancelled, true)
  assert.equal(body.locked, false)
})

test('preserves a fetch abort so chat can treat user cancellation separately', async () => {
  let controller
  const body = new ReadableStream({ start(value) { controller = value } })
  const abort = new DOMException('cancelled', 'AbortError')
  const reading = consumeChatStream(body, () => assert.fail('unexpected event'))
  controller.error(abort)

  await assert.rejects(reading, (error) => error === abort)
  assert.equal(body.locked, false)
})

test('matches the shared SSE contract', { skip: !process.env.POLYAGENT_SSE_FIXTURE }, async () => {
  const { readFile } = await import('node:fs/promises')
  const { stream, events } = JSON.parse(await readFile(process.env.POLYAGENT_SSE_FIXTURE, 'utf8'))
  const bytes = encoder.encode(stream)
  const received = []
  await consumeChatStream(
    streamOf(Array.from(bytes, byte => Uint8Array.of(byte))),
    (...event) => received.push(event),
  )
  assert.deepEqual(received, events)
})
