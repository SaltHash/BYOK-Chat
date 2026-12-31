import { Clock, Plus } from 'lucide-react'
import { useS } from '../store'
import { cx } from './ui'

export function NewChatButton({ start, className }: { start: (temporary: boolean) => void; className?: string }) {
  const temporary = useS(s => !!s.prefs.temporaryByDefault)
  const Main = temporary ? Clock : Plus
  const Other = temporary ? Plus : Clock
  const label = temporary ? 'New temporary chat' : 'New chat'
  const alternate = temporary ? 'New regular chat' : 'New temporary chat'
  return (
    <div className={cx('flex items-center rounded-xl bg-surf text-tx ring-1 ring-inset ring-bor', className)}>
      <button type="button" title={label} aria-label={label} onClick={() => start(temporary)}
        className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-l-xl px-3 text-sm font-medium transition-colors hover:bg-hov active:bg-mu/20">
        <Main size={17} className="shrink-0" />
        <span className="truncate">{temporary ? 'Temporary chat' : 'New chat'}</span>
      </button>
      <span className="h-4 w-px bg-bor" />
      <button type="button" title={alternate} aria-label={alternate} onClick={() => start(!temporary)}
        className="grid size-10 shrink-0 place-items-center rounded-r-xl text-mu transition-colors hover:bg-hov hover:text-tx active:bg-mu/20">
        <Other size={17} />
      </button>
    </div>
  )
}
