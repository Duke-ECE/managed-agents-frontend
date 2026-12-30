import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle, Check, FileUp, FolderUp, Loader2, Plus, SendHorizontal, Square, X,
} from 'lucide-react'
import { Button } from '../../components/ui/button'
import {
  ApiError,
  createUploadBatch,
  deleteUploadBatch,
  uploadBatchFile,
} from '../../lib/chat-api'
import {
  DEFAULT_UPLOAD_PROMPT,
  UPLOAD_MAX_BATCH_BYTES,
  UPLOAD_MAX_FILES,
  UPLOAD_MAX_FILE_BYTES,
  formatFileSize,
  validUploadPath,
  type ComposerUpload,
  type SendResult,
} from '../../lib/project-attachments'
import { cn } from '../../utils/format'

type UploadStatus = 'queued' | 'uploading' | 'staged' | 'failed'

interface QueueFile {
  path: string
  file: File
  size: number
  itemId?: string
  status: UploadStatus
  progress: number
  error?: string
  /** The batch no longer exists or was bound elsewhere; retry must recreate it. */
  staleBatch?: boolean
}

function uploadPath(file: File): string {
  return (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError'
}

function validateQueue(files: Pick<QueueFile, 'path' | 'size'>[]): string | null {
  if (files.length === 0) return 'Choose files to upload.'
  if (files.length > UPLOAD_MAX_FILES) return `A batch can contain at most ${UPLOAD_MAX_FILES} files.`
  let total = 0
  const paths = new Set<string>()
  for (const file of files) {
    if (!validUploadPath(file.path)) return `“${file.path}” is not a supported relative path.`
    if (file.size > UPLOAD_MAX_FILE_BYTES) {
      return `“${file.path}” is ${formatFileSize(file.size)}; the limit is ${formatFileSize(UPLOAD_MAX_FILE_BYTES)} per file.`
    }
    const key = file.path.toLowerCase()
    if (paths.has(key)) return `Duplicate path: ${file.path}`
    paths.add(key)
    total += file.size
  }
  if (total > UPLOAD_MAX_BATCH_BYTES) {
    return `The batch is ${formatFileSize(total)}; the limit is ${formatFileSize(UPLOAD_MAX_BATCH_BYTES)}.`
  }
  for (const key of paths) {
    let parent = key.includes('/') ? key.slice(0, key.lastIndexOf('/')) : ''
    while (parent) {
      if (paths.has(parent)) return `“${parent}” is both a file and a folder.`
      parent = parent.includes('/') ? parent.slice(0, parent.lastIndexOf('/')) : ''
    }
  }
  return null
}

export default function Composer({
  ready,
  streaming,
  placeholder,
  onSend,
  onStop,
  context,
  uploadsEnabled = false,
  uploadsAllowed = false,
  uploadBlockedReason = '',
}: {
  ready: boolean
  streaming: boolean
  placeholder: string
  onSend: (content: string, upload?: ComposerUpload) => Promise<SendResult>
  onStop: () => void
  context?: ReactNode
  uploadsEnabled?: boolean
  uploadsAllowed?: boolean
  uploadBlockedReason?: string
}) {
  const [input, setInput] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [files, setFiles] = useState<QueueFile[]>([])
  const filesRef = useRef<QueueFile[]>([])
  const batchIdRef = useRef<string | null>(null)
  const [uploadBusy, setUploadBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const replaceFiles = useCallback((next: QueueFile[]) => {
    filesRef.current = next
    setFiles(next)
  }, [])

  const updateFile = useCallback((path: string, patch: Partial<QueueFile>) => {
    const next = filesRef.current.map((file) => (file.path === path ? { ...file, ...patch } : file))
    filesRef.current = next
    setFiles(next)
  }, [])

  const setBatch = useCallback((id: string | null) => {
    batchIdRef.current = id
  }, [])

  useEffect(() => () => { abortRef.current?.abort() }, [])

  useEffect(() => {
    const node = folderInputRef.current
    if (!node) return
    node.setAttribute('webkitdirectory', '')
    node.setAttribute('directory', '')
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setMenuOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  const uploadItems = useCallback(async (id: string, items: QueueFile[]) => {
    const pending = [...items]
    const controller = new AbortController()
    abortRef.current = controller
    const worker = async () => {
      for (;;) {
        const item = pending.shift()
        if (!item?.itemId) return
        updateFile(item.path, { status: 'uploading', progress: 0, error: undefined, staleBatch: false })
        try {
          await uploadBatchFile(id, item.itemId, item.file, {
            signal: controller.signal,
            onProgress: (loaded) => updateFile(item.path, { progress: Math.min(item.size, loaded) }),
          })
          updateFile(item.path, { status: 'staged', progress: item.size, error: undefined, staleBatch: false })
        } catch (err) {
          if (isAbortError(err)) return
          const stale = err instanceof ApiError && (err.status === 404 || err.status === 409)
          updateFile(item.path, { status: 'failed', error: errorMessage(err), staleBatch: stale })
        }
      }
    }
    await Promise.all([worker(), worker(), worker()])
    if (abortRef.current === controller) abortRef.current = null
  }, [updateFile])

  const createAndUpload = useCallback(async (next: QueueFile[]) => {
    if (uploadBusy || sending) return
    setUploadBusy(true)
    setUploadError(null)
    try {
      if (batchIdRef.current) {
        try {
          await deleteUploadBatch(batchIdRef.current)
        } catch (err) {
          if (err instanceof ApiError && err.status === 409) {
            setUploadError('These files are already attached to a sent turn; retry sending that message.')
          } else {
            setUploadError(errorMessage(err))
          }
          return
        }
        setBatch(null)
      }
      if (next.length === 0) {
        replaceFiles([])
        return
      }
      let batch
      try {
        batch = await createUploadBatch(next.map(({ path, size }) => ({ path, size })))
      } catch (err) {
        const message = errorMessage(err)
        setUploadError(message)
        replaceFiles(next.map((file) => ({ ...file, status: 'failed', progress: 0, error: message, staleBatch: true })))
        return
      }
      setBatch(batch.id)
      const byPath = new Map(batch.files.map((item) => [item.path, item]))
      const mapped = next.map((file) => ({
        ...file,
        itemId: byPath.get(file.path)?.id,
        status: 'queued' as const,
        progress: 0,
        error: undefined,
        staleBatch: false,
      }))
      replaceFiles(mapped)
      await uploadItems(batch.id, mapped.filter((file) => file.itemId))
    } finally {
      setUploadBusy(false)
    }
  }, [replaceFiles, sending, setBatch, updateFile, uploadBusy, uploadItems])

  const chooseFiles = useCallback((chosen: File[]) => {
    if (!uploadsEnabled || !uploadsAllowed) {
      setUploadError(uploadBlockedReason || 'Uploads are unavailable for this chat.')
      return
    }
    if (uploadBusy || sending || chosen.length === 0) return
    const incoming: QueueFile[] = chosen.map((file) => ({
      path: uploadPath(file),
      file,
      size: file.size,
      status: 'queued',
      progress: 0,
    }))
    const merged = [...filesRef.current.map((file) => ({
      path: file.path,
      file: file.file,
      size: file.size,
      status: 'queued' as const,
      progress: 0,
    })), ...incoming]
    const validation = validateQueue(merged)
    if (validation) {
      setUploadError(validation)
      return
    }
    replaceFiles(merged)
    void createAndUpload(merged)
  }, [createAndUpload, replaceFiles, sending, uploadBusy, uploadBlockedReason, uploadsAllowed, uploadsEnabled])

  const removeFile = useCallback((path: string) => {
    if (uploadBusy || sending) return
    const next = filesRef.current.filter((file) => file.path !== path)
    void createAndUpload(next)
  }, [createAndUpload, sending, uploadBusy])

  const clearFiles = useCallback(() => {
    if (uploadBusy || sending) return
    void createAndUpload([])
  }, [createAndUpload, sending, uploadBusy])

  const retryFailed = useCallback(() => {
    if (uploadBusy || sending) return
    const failed = filesRef.current.filter((file) => file.status === 'failed')
    if (failed.length === 0) return
    if (!batchIdRef.current || failed.some((file) => file.staleBatch || !file.itemId)) {
      const next = filesRef.current.map((file) => ({
        path: file.path,
        file: file.file,
        size: file.size,
        status: 'queued' as const,
        progress: 0,
      }))
      void createAndUpload(next)
      return
    }
    setUploadError(null)
    setUploadBusy(true)
    void uploadItems(batchIdRef.current, failed).finally(() => setUploadBusy(false))
  }, [createAndUpload, sending, uploadBusy, uploadItems])

  const hasUploads = uploadsEnabled && files.length > 0
  const allStaged = hasUploads && files.every((file) => file.status === 'staged')
  const failedCount = files.filter((file) => file.status === 'failed').length
  const uploadsBlocked = hasUploads && !uploadsAllowed
  const canSubmit = ready && !streaming && !sending && !uploadBusy && !uploadsBlocked &&
    (input.trim().length > 0 || allStaged) &&
    (!hasUploads || allStaged)
  const totalSize = files.reduce((sum, file) => sum + file.size, 0)
  const commonRoot = files.length > 0 &&
    files.every((file) => file.path.includes('/') && file.path.split('/')[0] === files[0].path.split('/')[0])
    ? files[0].path.split('/')[0]
    : ''
  const uploadDisabled = !uploadsAllowed || !ready || uploadBusy || sending
  const uploadTitle = !uploadsAllowed
    ? uploadBlockedReason || 'Uploads are unavailable for this chat.'
    : !ready
      ? 'Choose an agent first.'
      : uploadBusy
        ? 'Uploading…'
        : 'Upload files or a folder'

  const submit = async () => {
    if (!ready || streaming || sending) return
    const current = filesRef.current
    const uploading = uploadBusy || current.some((file) => file.status === 'queued' || file.status === 'uploading')
    const failed = current.some((file) => file.status === 'failed')
    if (uploadsEnabled && current.length > 0) {
      if (!uploadsAllowed) {
        setUploadError(uploadBlockedReason || 'Uploads are unavailable for this chat.')
        return
      }
      if (uploading || failed || !batchIdRef.current) {
        setUploadError(failed ? 'Retry or remove the failed uploads before sending.' : 'Wait for the uploads to finish.')
        return
      }
    }
    const hasBatch = uploadsEnabled && current.length > 0
    const text = input.trim() || (hasBatch ? DEFAULT_UPLOAD_PROMPT : '')
    if (!text) return
    const upload: ComposerUpload | undefined = hasBatch && batchIdRef.current
      ? {
          batchId: batchIdRef.current,
          attachments: current.map((file) => ({
            name: file.path,
            path: `/workspace/uploads/${batchIdRef.current}/${file.path}`,
            size: file.size,
          })),
        }
      : undefined
    setSending(true)
    setUploadError(null)
    try {
      const result = await onSend(text, upload)
      if (result.accepted) {
        setInput('')
        replaceFiles([])
        setBatch(null)
      } else if (result.error) {
        setUploadError(result.error)
      }
    } catch (err) {
      setUploadError(errorMessage(err))
    } finally {
      setSending(false)
    }
  }

  const onFileInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    chooseFiles(chosen)
  }

  const busy = uploadBusy || sending

  return (
    <div className="pt-3">
      <div className="rounded-2xl border border-ink-700 bg-ink-900 px-3 pb-2.5 pt-3 transition-colors focus-within:border-accent">
        {uploadsEnabled && !uploadsAllowed && (
          <p className="mb-2 text-[11px] text-ink-500">{uploadBlockedReason || 'Uploads are unavailable for this chat.'}</p>
        )}
        {hasUploads && (
          <div className="mb-2 rounded-xl border border-ink-700/70 bg-ink-850/40 p-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-400">
              <span className="font-medium text-ink-200">
                {commonRoot ? `${commonRoot} · ` : ''}{files.length} {files.length === 1 ? 'file' : 'files'} · {formatFileSize(totalSize)}
              </span>
              <span className="text-ink-500">
                {allStaged ? 'Ready' : failedCount > 0 ? `${failedCount} failed` : 'Uploading…'}
              </span>
              <div className="ml-auto flex items-center gap-1">
                {failedCount > 0 && (
                  <Button type="button" variant="outline" size="xs" disabled={busy} onClick={retryFailed}>
                    Retry failed
                  </Button>
                )}
                <button
                  type="button"
                  aria-label="Remove all files"
                  title="Remove all files"
                  disabled={busy}
                  onClick={clearFiles}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-ink-500 transition-colors hover:bg-ink-500/[0.10] hover:text-ink-200 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
            <ul className="mt-1.5 space-y-1" aria-label="Selected files">
              {files.map((file) => {
                const percent = file.size > 0 ? Math.min(100, Math.round((file.progress / file.size) * 100)) : 100
                return (
                  <li key={file.path} className="flex min-w-0 items-center gap-2 text-[11px]">
                    {file.status === 'uploading' ? (
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin text-ink-400" aria-label="Uploading" />
                    ) : file.status === 'staged' ? (
                      <Check className="h-3 w-3 shrink-0 text-good" aria-label="Ready" />
                    ) : file.status === 'failed' ? (
                      <AlertTriangle className="h-3 w-3 shrink-0 text-bad" aria-label="Failed" />
                    ) : (
                      <span className="h-3 w-3 shrink-0 rounded-full border border-ink-600" aria-hidden="true" />
                    )}
                    <span className="min-w-0 flex-1 truncate text-ink-300" title={file.path}>{file.path}</span>
                    <span className={cn('shrink-0 text-[10px]', file.status === 'failed' ? 'text-bad' : 'text-ink-500')}>
                      {file.status === 'uploading'
                        ? `${percent}%`
                        : file.status === 'failed'
                          ? file.error || 'Failed'
                          : file.status === 'staged'
                            ? formatFileSize(file.size)
                            : 'Waiting'}
                    </span>
                    {file.status === 'uploading' && (
                      <span className="sr-only" role="progressbar" aria-label={`Uploading ${file.path}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} />
                    )}
                    <button
                      type="button"
                      aria-label={`Remove ${file.path}`}
                      title="Remove file"
                      disabled={busy}
                      onClick={() => removeFile(file.path)}
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-500 transition-colors hover:bg-ink-500/[0.10] hover:text-ink-200 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        {uploadError && (
          <p role="alert" className="mb-2 rounded-lg border border-bad-line bg-bad-soft px-2.5 py-1.5 text-[11px] text-bad">
            {uploadError}
          </p>
        )}
        <textarea
          rows={2}
          value={input}
          aria-label="Message"
          data-focus-ring="container"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void submit()
            }
          }}
          placeholder={placeholder}
          disabled={!ready}
          className="w-full resize-none border-0 bg-transparent px-1 text-[14px] leading-relaxed text-ink-100 placeholder:text-ink-500 focus:outline-none disabled:opacity-50"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {uploadsEnabled && (
            <div className="relative">
              <Button
                ref={triggerRef}
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={uploadDisabled}
                aria-label="Upload files to this project"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                title={uploadTitle}
                onClick={() => setMenuOpen((open) => !open)}
              >
                <Plus className="h-4 w-4" />
              </Button>
              {menuOpen && (
                <div
                  ref={menuRef}
                  role="menu"
                  aria-label="Upload to project"
                  className="absolute bottom-full left-0 z-30 mb-1 w-44 rounded-xl border border-ink-700 bg-ink-900 p-1 text-[12px] text-ink-200 shadow-float"
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={busy}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-ink-500/[0.08] disabled:opacity-40"
                    onClick={() => { setMenuOpen(false); fileInputRef.current?.click() }}
                  >
                    <FileUp className="h-3.5 w-3.5 text-ink-400" aria-hidden="true" /> Upload files
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={busy}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-ink-500/[0.08] disabled:opacity-40"
                    onClick={() => { setMenuOpen(false); folderInputRef.current?.click() }}
                  >
                    <FolderUp className="h-3.5 w-3.5 text-ink-400" aria-hidden="true" /> Upload folder
                  </button>
                </div>
              )}
            </div>
          )}
          {context}
          <div className="ml-auto flex items-center gap-2">
            {streaming ? (
              <Button
                variant="outline"
                size="icon"
                onClick={onStop}
                aria-label="Stop"
                title="Stop"
                className="rounded-full"
              >
                <Square className="h-3.5 w-3.5" />
              </Button>
            ) : (
              <Button
                size="icon"
                onClick={() => void submit()}
                disabled={!canSubmit}
                aria-label="Send"
                title="Send (Enter)"
                className="rounded-full"
              >
                <SendHorizontal className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          tabIndex={-1}
          aria-hidden="true"
          className="hidden"
          onChange={onFileInput}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          tabIndex={-1}
          aria-hidden="true"
          className="hidden"
          onChange={onFileInput}
        />
      </div>
    </div>
  )
}
