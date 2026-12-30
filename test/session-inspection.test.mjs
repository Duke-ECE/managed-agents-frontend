import assert from 'node:assert/strict'
import test from 'node:test'
import {
  extractRecordedSessionContext, extractTurnContexts, hasInjectedContext, instructionStatusLabel,
  toolParametersText,
} from '../src/lib/session-context.ts'
import { trajectoryFromTranscript } from '../src/lib/session-trajectory.ts'

const T0 = '2026-12-29T10:00:00.000Z'
const T1 = '2026-12-29T10:00:01.000Z'
const T2 = '2026-12-29T10:00:02.000Z'
const T3 = '2026-12-29T10:00:03.000Z'
const T4 = '2026-12-29T10:00:04.000Z'
const T6 = '2026-12-29T10:00:06.000Z'

test('recorded context preserves system prompts, redacts config keys, and reads extra context', () => {
  const context = extractRecordedSessionContext([
    { seq: 1, role: 'system', content_json: '{"content":"first prompt"}', created_at: T0 },
    { seq: 2, role: 'config', content_json: '{"llm":{"api_key":"secret-key","base_url":"https://llm.example/v1","model":"m1"}}', created_at: T0 },
    { seq: 3, role: 'system', content_json: '{"content":"second prompt"}', created_at: T1 },
    { seq: 4, role: 'context', content_json: '{"label":"AGENTS.md","content":"workspace rules"}', created_at: T1 },
    { seq: 5, role: 'instructions', content_json: '{"content":"skill catalog"}', created_at: T2 },
  ])
  assert.deepEqual(context.systemPrompts.map(p => [p.content, p.update, p.createdAt]), [
    ['first prompt', false, T0],
    ['second prompt', true, T1],
  ])
  assert.deepEqual(context.modelConfigs, [{ model: 'm1', baseUrl: 'https://llm.example/v1', createdAt: T0 }])
  assert.deepEqual(context.extraContext.map(entry => entry.label), ['AGENTS.md', 'Instructions'])
  assert.equal(context.extraContext[0].content, 'workspace rules')
  assert.ok(!JSON.stringify(context).includes('secret-key'))
})

test('recorded context reads tool definitions and workspace instruction state', () => {
  const context = extractRecordedSessionContext([
    { seq: 1, role: 'tools', content_json: JSON.stringify({ tools: [
      { name: 'bash', description: 'Run a command', parameters: { type: 'object', properties: { command: { type: 'string' } } } },
      { name: 'read', description: 'Read a file', parameters: { type: 'object' } },
    ] }), created_at: T0 },
    { seq: 2, role: 'instructions', content_json: JSON.stringify({
      label: 'AGENTS.md', source: '/workspace/AGENTS.md', status: 'included',
      content: 'Follow the rules.', digest: 'abc', maxBytes: 1024, observedBytes: 17,
    }), created_at: T0 },
    { seq: 3, role: 'instructions', content_json: JSON.stringify({
      label: 'AGENTS.md', source: '/workspace/AGENTS.md', status: 'missing', content: '', maxBytes: 1024, observedBytes: 0,
    }), created_at: T1 },
    { seq: 4, role: 'tools', content_json: JSON.stringify({ tools: [
      { name: 'bash', description: 'Run a command (updated)', parameters: { type: 'object' } },
    ] }), created_at: T2 },
  ])
  assert.deepEqual(context.toolDefinitions.map(tool => [tool.name, tool.description, tool.createdAt]), [
    ['bash', 'Run a command (updated)', T2],
  ])
  assert.deepEqual(context.extraContext.map(entry => [entry.label, entry.status, entry.content]), [
    ['AGENTS.md', 'included', 'Follow the rules.'],
    ['AGENTS.md', 'missing', ''],
  ])
  assert.equal(context.extraContext[0].observedBytes, 17)
  assert.equal(instructionStatusLabel('included'), 'Injected')
  assert.equal(instructionStatusLabel('truncated'), 'Injected (truncated)')
  assert.equal(instructionStatusLabel('missing'), 'Not found')
  assert.match(toolParametersText({ type: 'object' }), /"type": "object"/)
})

test('per-turn context snapshots contain only that turn\'s recorded changes', () => {
  const contexts = extractTurnContexts([
    { seq: 1, role: 'system', content_json: JSON.stringify({ content: 'first prompt' }), created_at: T0 },
    { seq: 2, role: 'tools', content_json: JSON.stringify({ tools: [{ name: 'bash', description: 'Run a command', parameters: { type: 'object' } }] }), created_at: T0 },
    { seq: 3, role: 'instructions', content_json: JSON.stringify({ label: 'AGENTS.md', status: 'included', content: 'rules' }), created_at: T0 },
    { seq: 4, role: 'config', content_json: JSON.stringify({ llm: { api_key: 'secret', base_url: 'https://llm.example/v1', model: 'm1' } }), created_at: T0 },
    { seq: 5, role: 'user', content_json: JSON.stringify({ content: 'hi' }), created_at: T1 },
    { seq: 6, role: 'assistant', content_json: JSON.stringify({ content: 'hello' }), created_at: T2 },
    { seq: 7, role: 'instructions', content_json: JSON.stringify({ label: 'AGENTS.md', status: 'missing', content: '' }), created_at: T3 },
    { seq: 8, role: 'user', content_json: JSON.stringify({ content: 'again' }), created_at: T3 },
    { seq: 9, role: 'assistant', content_json: JSON.stringify({ content: 'welcome' }), created_at: T4 },
  ])
  const first = contexts.get(5)
  assert.equal(first.systemPrompt.content, 'first prompt')
  assert.equal(first.modelConfig.model, 'm1')
  assert.equal(first.modelConfig.baseUrl, 'https://llm.example/v1')
  assert.deepEqual(first.toolDefinitions.map(tool => tool.name), ['bash'])
  assert.deepEqual(first.contextEntries.map(entry => [entry.label, entry.status, entry.content]), [
    ['AGENTS.md', 'included', 'rules'],
  ])
  assert.ok(!JSON.stringify(first).includes('secret'))

  const second = contexts.get(8)
  // Unchanged base context is not repeated on the next turn.
  assert.equal(second.systemPrompt, undefined)
  assert.equal(second.modelConfig, undefined)
  assert.equal(second.toolDefinitions.length, 0)
  // Only the new instruction state was recorded for this turn.
  assert.deepEqual(second.contextEntries.map(entry => [entry.label, entry.status, entry.content]), [
    ['AGENTS.md', 'missing', ''],
  ])
  assert.equal(hasInjectedContext(second), false)

  assert.ok(hasInjectedContext(first))

  const unchanged = extractTurnContexts([
    { seq: 1, role: 'user', content_json: '{"content":"hi"}', created_at: T0 },
    { seq: 2, role: 'assistant', content_json: '{"content":"hello"}', created_at: T1 },
    { seq: 3, role: 'user', content_json: '{"content":"again"}', created_at: T2 },
  ])
  assert.equal(hasInjectedContext(unchanged.get(3)), false)
})

test('trajectory groups turns with tool steps and measured durations', () => {
  const turns = trajectoryFromTranscript([
    { seq: 1, role: 'user', content_json: '{"content":"list files"}', created_at: T0 },
    { seq: 2, role: 'assistant', content_json: '{"content":"done","usage":{"input_tokens":10,"output_tokens":5}}', created_at: T3 },
    { seq: 3, role: 'tool_call', content_json: '{"tool":"bash","arguments_json":"{\\"command\\":\\"ls\\"}"}', created_at: T1 },
    { seq: 4, role: 'tool_result', content_json: '{"tool":"bash","ok":true,"output":"ok"}', created_at: T2 },
    { seq: 5, role: 'user', content_json: '{"content":"thanks"}', created_at: T4 },
    { seq: 6, role: 'assistant', content_json: '{"content":"welcome"}', created_at: T6 },
  ])
  assert.equal(turns.length, 2)
  assert.equal(turns[0].user?.text, 'list files')
  assert.equal(turns[0].assistant?.text, 'done')
  assert.deepEqual(turns[0].tools.map(tool => [tool.tool, tool.command, tool.state]), [['shell', 'ls', 'succeeded']])
  assert.equal(turns[0].tools[0].durationMs, 1000)
  assert.equal(turns[0].durationMs, 3000)
  assert.equal(turns[1].tools.length, 0)
  assert.equal(turns[1].durationMs, 2000)
})

test('trajectory omits durations when a legacy transcript has no distinct timestamps', () => {
  const turns = trajectoryFromTranscript([
    { seq: 1, role: 'user', content_json: '{"content":"hi"}', created_at: T0 },
    { seq: 2, role: 'assistant', content_json: '{"content":"hello"}', created_at: T0 },
  ])
  assert.equal(turns.length, 1)
  assert.equal(turns[0].durationMs, undefined)
})

test('trajectory carries the per-turn injected context', () => {
  const turns = trajectoryFromTranscript([
    { seq: 1, role: 'system', content_json: '{"content":"base prompt"}', created_at: T0 },
    { seq: 2, role: 'instructions', content_json: '{"label":"AGENTS.md","status":"included","content":"rules"}', created_at: T0 },
    { seq: 3, role: 'config', content_json: '{"llm":{"base_url":"https://llm.example/v1","model":"m1"}}', created_at: T0 },
    { seq: 4, role: 'user', content_json: '{"content":"hi"}', created_at: T0 },
    { seq: 5, role: 'assistant', content_json: '{"content":"hello"}', created_at: T3 },
  ])
  assert.equal(turns.length, 1)
  assert.equal(turns[0].context.systemPrompt.content, 'base prompt')
  assert.equal(turns[0].context.modelConfig.model, 'm1')
  assert.equal(turns[0].context.contextEntries[0].status, 'included')
})
