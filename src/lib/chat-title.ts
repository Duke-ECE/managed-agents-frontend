export function chatTitle(sessionId: string, stored?: string | null, inferred?: string | null): string {
  return stored?.trim() || inferred?.trim() || `Session ${sessionId.slice(-6)}`
}
