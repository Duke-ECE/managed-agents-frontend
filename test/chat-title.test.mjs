import { equal } from 'node:assert/strict'
import { test } from 'node:test'
import { chatTitle } from '../src/lib/chat-title.ts'

test('blank stored titles use the inferred title or the same session label', () => {
  for (const stored of ['', '   ', null, undefined]) {
    equal(chatTitle('sess-abcdef', stored, '关键词'), '关键词')
    equal(chatTitle('sess-abcdef', stored, '   '), 'Session abcdef')
  }
  equal(chatTitle('sess-abcdef', '真实标题', '关键词'), '真实标题')
})
