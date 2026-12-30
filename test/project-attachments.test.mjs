import assert from 'node:assert/strict'
import test from 'node:test'
import { transcriptToMessages, turnAttachments } from '../src/lib/chat-timeline.ts'
import {
  formatFileSize, parseProjectAttachments, validUploadPath,
} from '../src/lib/project-attachments.ts'

test('parseProjectAttachments keeps structured metadata and legacy paths', () => {
  assert.deepEqual(parseProjectAttachments([
    { name: 'notes/readme.md', path: '/workspace/uploads/b1/notes/readme.md', size: 7 },
  ]), [{ name: 'notes/readme.md', path: '/workspace/uploads/b1/notes/readme.md', size: 7 }])
  assert.deepEqual(parseProjectAttachments(['/workspace/uploads/b1/note.txt']), [
    { name: 'b1/note.txt', path: '/workspace/uploads/b1/note.txt', size: 0 },
  ])
  assert.deepEqual(parseProjectAttachments([{ path: '/etc/passwd' }]), [])
  assert.deepEqual(parseProjectAttachments([{ path: '/workspace/uploads/../secret' }]), [])
})

test('transcriptToMessages restores user attachments', () => {
  const attachments = [{ name: 'note.txt', path: '/workspace/uploads/b1/note.txt', size: 3 }]
  const turns = [{
    seq: 1,
    role: 'user',
    content_json: JSON.stringify({ content: 'read this', attachments }),
    created_at: '2026-12-30T00:00:00Z',
  }]
  const messages = transcriptToMessages(turns, () => 1)
  assert.equal(messages.length, 1)
  assert.equal(messages[0].text, 'read this')
  assert.deepEqual(messages[0].attachments, attachments)
})

test('turnAttachments ignores malformed metadata', () => {
  assert.deepEqual(turnAttachments('{"content":"hi","attachments":"bad"}'), [])
  assert.deepEqual(turnAttachments('not json'), [])
})

test('validUploadPath rejects unsafe relative paths', () => {
  for (const path of ['', '/absolute', '../escape', 'a/../b', '.git/config', 'a//b', 'a\\b', 'dir/file.']) {
    assert.equal(validUploadPath(path), false, path)
  }
  for (const path of ['note.txt', '资料/nested/data.bin', 'folder/sub dir/file (1).txt']) {
    assert.equal(validUploadPath(path), true, path)
  }
})

test('formatFileSize uses readable units', () => {
  assert.equal(formatFileSize(0), '0 B')
  assert.equal(formatFileSize(1024), '1.0 KiB')
  assert.equal(formatFileSize(1 << 20), '1.0 MiB')
})
