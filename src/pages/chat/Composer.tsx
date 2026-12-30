import { useState, type ReactNode } from 'react'
import { SendHorizontal, Square } from 'lucide-react'
import { Button } from '../../components/ui/button'

export default function Composer({
  ready,
  streaming,
  placeholder,
  onSend,
  onStop,
  context,
}: {
  ready: boolean
  streaming: boolean
  placeholder: string
  onSend: (content: string) => void
  onStop: () => void
  context?: ReactNode
}) {
  const [input, setInput] = useState('')

  const submit = () => {
    if (!ready || streaming || !input.trim()) return
    onSend(input)
    setInput('')
  }

  return (
    <div className="pt-3">
      <div className="rounded-2xl border border-ink-700 bg-ink-900 px-3 pb-2.5 pt-3 transition-colors focus-within:border-accent">
        <textarea
          rows={2}
          value={input}
          aria-label="Message"
          data-focus-ring="container"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
          placeholder={placeholder}
          disabled={!ready}
          className="w-full resize-none border-0 bg-transparent px-1 text-[14px] leading-relaxed text-ink-100 placeholder:text-ink-500 focus:outline-none disabled:opacity-50"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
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
                onClick={submit}
                disabled={!ready || !input.trim()}
                aria-label="Send"
                title="Send (Enter)"
                className="rounded-full"
              >
                <SendHorizontal className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
