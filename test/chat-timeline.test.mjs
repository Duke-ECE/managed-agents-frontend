import assert from 'node:assert/strict'
import test from 'node:test'
import {
  appendToolEvent, describeTurnStatus, groupMessages, toolArgumentsDetail, toolStepView, transcriptToMessages,
} from '../src/lib/chat-timeline.ts'

const nextId = () => {
  let id = 0
  return () => ++id
}

function message(overrides) {
  return {
    id: 1, role: 'assistant', text: '', tools: [], done: true, error: null, usage: null, partial: false,
    ...overrides,
  }
}

test('transcript conversion folds tool pairs and renders the answer after them', () => {
  const messages = transcriptToMessages([
    { seq: 1, role: 'system', content_json: '{"content":"be concise"}' },
    { seq: 2, role: 'config', content_json: '{"llm":{"base_url":"https://llm.example","model":"m"}}' },
    { seq: 3, role: 'user', content_json: '{"content":"list files"}' },
    { seq: 4, role: 'assistant', content_json: '{"content":"done","usage":{"input_tokens":10,"output_tokens":5}}' },
    { seq: 5, role: 'tool_call', content_json: '{"tool":"bash","arguments_json":"{\\"command\\":\\"ls\\"}"}' },
    { seq: 6, role: 'tool_result', content_json: '{"tool":"bash","ok":true,"output":"file.txt"}' },
  ], nextId())
  assert.deepEqual(messages.map(m => m.role), ['user', 'tool', 'assistant'])
  assert.equal(messages[1].tools.length, 2)
  assert.equal(messages[1].done, true)
  assert.equal(messages[1].seq, 5)
  assert.equal(messages[2].seq, 4)
  assert.deepEqual(messages[2].usage, { input_tokens: 10, output_tokens: 5 })
})

test('a tool result only pairs with the matching previous call', () => {
  const start = [{ ...message({ id: 1, role: 'tool', done: false }), tools: [{ kind: 'tool_call', data: { tool: 'bash' } }] }]
  const mismatched = appendToolEvent(start, { kind: 'tool_result', data: { tool: 'read', ok: true } }, nextId())
  assert.equal(mismatched.length, 2)
  assert.equal(mismatched[1].done, true)
  const matched = appendToolEvent(start, { kind: 'tool_result', data: { tool: 'bash', ok: true } }, nextId())
  assert.equal(matched.length, 1)
  assert.equal(matched[0].tools.length, 2)
})

test('consecutive tool messages form one execution group', () => {
  const messages = [
    message({ id: 1, role: 'user' }),
    message({ id: 2, role: 'tool' }),
    message({ id: 3, role: 'tool' }),
    message({ id: 4, role: 'assistant' }),
    message({ id: 5, role: 'tool' }),
  ]
  assert.deepEqual(groupMessages(messages).map(group => group.map(m => m.id)), [[1], [2, 3], [4], [5]])
})

test('tool step view describes arguments, failure, starting, and unavailable results', () => {
  const call = { kind: 'tool_call', data: { tool: 'bash', arguments_json: '{"command":"curl https://example"}' } }
  const failed = toolStepView(message({
    role: 'tool',
    tools: [call, { kind: 'tool_result', data: { tool: 'bash', ok: false, error: 'timed out' } }],
  }), false)
  assert.equal(failed.tool, 'shell')
  assert.equal(failed.command, 'curl https://example')
  assert.equal(failed.argumentsDetail, 'curl https://example')
  assert.equal(failed.state, 'failed')
  assert.equal(failed.detail, 'timed out')

  const starting = toolStepView(message({ role: 'tool', done: false, tools: [call] }), true)
  assert.equal(starting.state, 'starting')
  assert.equal(starting.detail, 'Starting sandbox…')

  const unavailable = toolStepView(message({ role: 'tool', done: true, tools: [call] }), false)
  assert.equal(unavailable.state, 'unavailable')
  assert.equal(unavailable.detail, 'No saved result')
})

test('expanded arguments keep full content without the one-line summary cut', () => {
  const write = {
    kind: 'tool_call',
    data: { tool: 'write', arguments_json: JSON.stringify({ path: 'hello.cpp', content: '#include <iostream>\nint main() {}' }) },
  }
  assert.equal(toolArgumentsDetail(write), 'hello.cpp\n\n#include <iostream>\nint main() {}')

  const read = { kind: 'tool_call', data: { tool: 'read', arguments_json: '{"path":"/workspace/a.txt"}' } }
  assert.equal(toolArgumentsDetail(read), '/workspace/a.txt')

  const shell = { kind: 'tool_call', data: { tool: 'bash', arguments_json: '{"command":"echo hi \\"there\\""}' } }
  assert.equal(toolArgumentsDetail(shell), 'echo hi "there"')

  const extra = { kind: 'tool_call', data: { tool: 'bash', arguments_json: '{"command":"ls","timeout":10}' } }
  assert.equal(toolArgumentsDetail(extra), JSON.stringify({ command: 'ls', timeout: 10 }, null, 2))
  assert.equal(toolArgumentsDetail(undefined), '')
})

test('turn status reports streaming, tool progress, usage, and interruption', () => {
  const streaming = describeTurnStatus([message({ role: 'user' })], true, false)
  assert.deepEqual(streaming, { tone: 'info', text: 'Generating response…' })

  const sandbox = describeTurnStatus([message({ role: 'user' })], true, true)
  assert.deepEqual(sandbox, { tone: 'info', text: 'Starting sandbox…' })

  const working = describeTurnStatus([
    message({ id: 1, role: 'user' }),
    message({ id: 2, role: 'tool', done: false, tools: [{ kind: 'tool_call', data: { tool: 'read' } }] }),
  ], true, false)
  assert.deepEqual(working, { tone: 'info', text: 'Running 1 tool step…' })

  const done = describeTurnStatus([
    message({ id: 1, role: 'user' }),
    message({ id: 2, role: 'assistant', usage: { input_tokens: 7, output_tokens: 3 } }),
  ], false, false)
  assert.deepEqual(done, { tone: 'neutral', text: 'Last turn · ↑ 7 input · ↓ 3 output tokens' })

  const interrupted = describeTurnStatus([
    message({ role: 'assistant', partial: true, text: 'partial answer' }),
  ], false, false)
  assert.equal(interrupted?.tone, 'warn')
  assert.match(interrupted?.text ?? '', /not saved/)

  assert.equal(describeTurnStatus([message({ role: 'user' })], false, false), null)
})
