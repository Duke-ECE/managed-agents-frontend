import assert from 'node:assert/strict'
import test from 'node:test'
import { sessionViewFromSearch, sessionViewSearch } from '../src/lib/session-view.ts'

test('session view defaults to chat and accepts trajectory', () => {
  assert.equal(sessionViewFromSearch(new URLSearchParams('')), 'chat')
  assert.equal(sessionViewFromSearch(new URLSearchParams('view=trajectory')), 'trajectory')
  assert.equal(sessionViewFromSearch(new URLSearchParams('view=other')), 'chat')
})

test('switching session views keeps unrelated query parameters', () => {
  assert.equal(sessionViewSearch(new URLSearchParams('foo=1'), 'trajectory'), '?foo=1&view=trajectory')
  assert.equal(
    sessionViewSearch(new URLSearchParams('foo=1&view=trajectory'), 'chat'),
    '?foo=1',
  )
  assert.equal(sessionViewSearch(new URLSearchParams('view=trajectory'), 'chat'), '')
})
