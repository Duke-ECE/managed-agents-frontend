import { Paperclip } from 'lucide-react'
import { formatFileSize, type ProjectAttachment } from '../../lib/project-attachments'
import { cn } from '../../utils/format'

/** Read-only list of project files attached to a user turn. */
export default function AttachmentChips({
  attachments,
  className,
}: {
  attachments?: ProjectAttachment[]
  className?: string
}) {
  if (!attachments || attachments.length === 0) return null
  return (
    <ul
      aria-label="Attached project files"
      className={cn('flex max-w-full flex-wrap gap-1.5', className)}
    >
      {attachments.map((file) => (
        <li
          key={file.path}
          title={file.path}
          className="flex max-w-full min-w-0 items-center gap-1 rounded-md border border-ink-700/80 bg-ink-900/70 px-1.5 py-0.5 text-[10px] text-ink-300"
        >
          <Paperclip className="h-3 w-3 shrink-0 text-ink-500" aria-hidden="true" />
          <span className="truncate">{file.name}</span>
          {file.size > 0 && <span className="shrink-0 text-ink-500">{formatFileSize(file.size)}</span>}
        </li>
      ))}
    </ul>
  )
}
