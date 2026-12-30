/** One file imported into the project from a staged upload batch. */
export interface ProjectAttachment {
  name: string
  path: string
  size: number
}

export const UPLOAD_MAX_FILES = 200
export const UPLOAD_MAX_FILE_BYTES = 1 << 20
export const UPLOAD_MAX_BATCH_BYTES = 100 << 20
export const DEFAULT_UPLOAD_PROMPT = 'List the uploaded project files.'

export interface ComposerUpload {
  batchId: string
  attachments: ProjectAttachment[]
}

export interface SendResult {
  accepted: boolean
  error?: string
}

/** Accept structured attachment metadata and the legacy plain-path form. */
export function parseProjectAttachments(value: unknown): ProjectAttachment[] {
  if (!Array.isArray(value)) return []
  const attachments: ProjectAttachment[] = []
  for (const item of value) {
    if (typeof item === 'string') {
      attachments.push({ name: item.startsWith('/workspace/uploads/') ? item.slice('/workspace/uploads/'.length) : item, path: item, size: 0 })
      continue
    }
    if (!item || typeof item !== 'object') return []
    const raw = item as { name?: unknown; path?: unknown; size?: unknown }
    if (typeof raw.path !== 'string' || !raw.path.startsWith('/workspace/uploads/') ||
      raw.path.split('/').some((part) => part === '.' || part === '..')) return []
    const name = typeof raw.name === 'string' && raw.name
      ? raw.name
      : raw.path.slice('/workspace/uploads/'.length)
    const size = typeof raw.size === 'number' && Number.isFinite(raw.size) && raw.size >= 0 ? raw.size : 0
    attachments.push({ name, path: raw.path, size })
  }
  return attachments
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

export function validUploadPath(path: string): boolean {
  if (!path || path.startsWith('/') || path.includes('\\')) return false
  const parts = path.split('/')
  if (parts.length > 16 || path.length > 512) return false
  return parts.every((part) =>
    part.length > 0 && part.length <= 120 &&
    part.trim() === part && part !== '.' && part !== '..' &&
    !part.endsWith('.') && part.toLowerCase() !== '.git' &&
    /^[\p{L}\p{N} _().@+\[\],#&=~-]+$/u.test(part))
}
