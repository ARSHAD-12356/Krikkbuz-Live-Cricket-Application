import type { ButtonHTMLAttributes, ReactNode } from 'react'

export function Button({ kind = 'solid', className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'solid' | 'quiet' }) {
  const look = kind === 'solid' ? 'bg-board text-plate hover:bg-board-deep' : 'border border-ink-soft/50 hover:bg-sight'
  return <button type="button" {...rest} className={`min-h-11 rounded-md px-4 font-semibold disabled:opacity-50 ${look} ${className}`} />
}

export function Problem({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="rounded-md border-l-4 border-cherry bg-plate p-3">
      <p>{children}</p>
      {onRetry && <Button kind="quiet" className="mt-3" onClick={onRetry}>Try again</Button>}
    </div>
  )
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="py-6 text-ink-soft">{children}</p>
export const Loading = ({ label }: { label: string }) => <p role="status" className="py-6 text-ink-soft">{label}</p>

export const inningsName = (innings: number) => (innings % 2 === 1 ? 'First innings' : 'Second innings')
