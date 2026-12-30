import { AlertTriangle, Boxes, Loader2 } from 'lucide-react'
import type { ChatMessage } from '../../lib/chat-timeline'
import Markdown from './Markdown'
import AttachmentChips from './AttachmentChips'

function SandboxBootDots() {
  return (
    <span className="inline-flex items-center gap-0.5" aria-hidden="true">
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          className="h-1 w-1 rounded-full bg-info animate-sandbox-boot"
          style={{ animationDelay: `${index * 0.15}s` }}
        />
      ))}
    </span>
  )
}

function SandboxStarting({ announce = false }: { announce?: boolean }) {
  return (
    <span
      role={announce ? 'status' : undefined}
      className="inline-flex items-center gap-2"
    >
      <span className="flex h-7 w-7 items-center justify-center rounded-md border border-info-line bg-info-soft">
        <Boxes className="h-4 w-4 text-info animate-sandbox-float" aria-hidden="true" />
      </span>
      <span className="flex items-center gap-1 text-[13px] text-info">
        Starting sandbox
        <SandboxBootDots />
      </span>
    </span>
  )
}

export default function MessageBubble({ msg, sandboxStarting }: {
  msg: ChatMessage
  sandboxStarting: boolean
}) {
  if (msg.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="flex max-w-[82%] min-w-0 flex-col items-end gap-2 rounded-2xl bg-accent/15 px-4 py-3">
          <AttachmentChips attachments={msg.attachments} />
          {msg.text && <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-ink-100">{msg.text}</p>}
        </div>
      </div>
    )
  }

  if (!msg.text && msg.done && !msg.error) return null

  return (
    <div className="max-w-[800px] py-1">
      <div className="text-ink-100">
        {msg.text && <Markdown text={msg.text} />}
        {!msg.text && !msg.done && !msg.error && (
          sandboxStarting ? (
            <SandboxStarting announce />
          ) : (
            <p className="flex items-center gap-2 text-[13px] text-ink-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> thinking…
            </p>
          )
        )}
        {msg.error && (
          <div className="mt-1 flex items-start gap-1.5 rounded-lg border border-bad-line bg-bad-soft px-2.5 py-1.5 text-[12px] text-bad">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{msg.error}</span>
          </div>
        )}
      </div>
    </div>
  )
}
