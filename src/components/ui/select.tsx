import type { ReactNode } from 'react'
import * as SelectPrimitive from '@radix-ui/react-select'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/utils/format'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
  description?: string
}

/**
 * App select primitive. The trigger and portal content use the same neutral
 * surfaces as the other popovers instead of the browser's native blue
 * highlight, and the selected row is marked with a check rather than a filled
 * selection color.
 */
export function Select({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder,
  className,
  menuClassName,
  leadingIcon,
  disabled,
  title,
  side = 'bottom',
  align = 'start',
}: {
  value: string
  options: readonly SelectOption[]
  onChange: (value: string) => void
  ariaLabel?: string
  placeholder?: string
  className?: string
  menuClassName?: string
  leadingIcon?: ReactNode
  disabled?: boolean
  title?: string
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
}) {
  return (
    <SelectPrimitive.Root value={value} onValueChange={onChange} disabled={disabled}>
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        title={title}
        className={cn(
          'inline-flex h-9 min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-ink-700 bg-ink-850 px-3 text-[12px] text-ink-100 transition-colors hover:border-ink-500 data-[state=open]:border-accent disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
      >
        {leadingIcon && (
          <span className="flex shrink-0 items-center" aria-hidden="true">
            {leadingIcon}
          </span>
        )}
        <SelectPrimitive.Value
          placeholder={placeholder}
          className="min-w-0 flex-1 truncate text-left"
        />
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-400" aria-hidden="true" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          style={{ minWidth: 'max(8rem, var(--radix-select-trigger-width))' }}
          className={cn(
            'z-50 max-h-72 min-w-0 overflow-hidden rounded-xl border border-ink-700 bg-ink-900 p-1 text-[12px] text-ink-100 shadow-float',
            menuClassName,
          )}
        >
          <SelectPrimitive.Viewport className="max-h-72 overflow-y-auto">
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                textValue={option.label}
                className="relative flex w-full cursor-pointer select-none items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-ink-300 outline-none transition-colors data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-ink-500/[0.08] data-[highlighted]:text-ink-100 data-[state=checked]:bg-ink-800 data-[state=checked]:text-ink-100"
              >
                <span className="min-w-0 flex-1">
                  <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                  {option.description && (
                    <span className="mt-0.5 block text-[11px] leading-snug text-ink-500">
                      {option.description}
                    </span>
                  )}
                </span>
                <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                  <SelectPrimitive.ItemIndicator>
                    <Check className="h-3.5 w-3.5 text-accent-fg" aria-hidden="true" />
                  </SelectPrimitive.ItemIndicator>
                </span>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}
