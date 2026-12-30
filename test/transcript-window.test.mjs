import assert from 'node:assert/strict'
import { test } from 'node:test'
import { transcriptWindow } from '../src/pages/chat/transcript-window.ts'

test('prepends only unseen transcript rows and advances the cursor', () => {
  const row = seq => ({ seq })
  const window = transcriptWindow([row(3), row(4)])

  assert.equal(window.beforeSeq, 3)
  assert.equal(window.prepend([row(1), row(2), row(2), row(3)]), true)
  assert.deepEqual(window.turns.map(turn => turn.seq), [1, 2, 3, 4])
  assert.equal(window.beforeSeq, 1)
  assert.equal(window.prepend([row(1), row(2)]), false)
})
