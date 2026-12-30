import type { TranscriptMessage } from '../../lib/chat-api'

export function transcriptWindow(turns: TranscriptMessage[]) {
  const sequences = new Set(turns.map(turn => turn.seq))

  return {
    turns,
    get beforeSeq() {
      return this.turns[0]?.seq
    },
    prepend(page: TranscriptMessage[]) {
      const older = page.filter(turn => {
        if (sequences.has(turn.seq)) return false
        sequences.add(turn.seq)
        return true
      })
      if (!older.length) return false
      this.turns = [...older, ...this.turns]
      return true
    },
  }
}
