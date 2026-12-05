import { useEffect, useRef, useState } from 'react'
import { paceFrame } from './replyFade'

/* Pacing for a reply that is still arriving.
 *
 * Provider chunks land in bursts (a whole paragraph at once, then nothing for
 * 300 ms), and fading a burst in as one block reads as a flash, not as writing.
 * This hook turns the received text into the text that is allowed on screen:
 * it releases it a frame at a time, always ending on a word boundary, so a
 * word that has just faded in is never rewritten while it animates.
 *
 * The rate adapts to the backlog: a quiet stream releases a word a frame, a
 * burst releases ~15% of what is still owed per frame and catches up in a few
 * frames. Nothing runs while the reply is idle — the loop stops as soon as the
 * received text has been released, and is restarted by the next chunk.
 *
 * Which frame to draw is decided by `paceFrame` (src/replyFade.ts), so the
 * rules are tested without a DOM; this hook only owns the clock and the
 * scheduling. The text arrives in the effect's closure rather than a ref: a
 * chunk re-runs the effect, so the closure is always the newest buffer, and
 * nothing is written during render.
 */

/** A monotonic clock that also exists where the hook is rendered outside a
 *  browser (the module is imported by tests through no DOM at all). */
const now = (): number => (typeof performance === 'undefined' ? Date.now() : performance.now())

export type SmoothedStream = {
  /** The part of the reply that may be on screen. */
  text: string
  /** Character index where this frame's release begins, so the renderer can
   *  stagger exactly the words that arrived together. */
  from: number
}

export function useSmoothedStream(full: string, { pace, done = false, resume = false }: { pace: boolean; done?: boolean; resume?: boolean }): SmoothedStream {
  // Without pacing the text is shown as it arrives (no state, no frame); with
  // it, the first paint starts empty and the buffer fills in. `resume` is for a
  // reply that is mounted again while it is still arriving: what was already on
  // screen stays on screen, and only the words that arrive next are paced,
  // instead of replaying the whole reply from nothing.
  const [released, setReleased] = useState<SmoothedStream>(() => (pace && !resume ? { text: '', from: 0 } : { text: full, from: full.length }))
  const at = useRef(pace && !resume ? 0 : full.length)
  /** When the newest text arrived: the hold on an open word runs from here. */
  const arrivedAt = useRef(0)

  useEffect(() => {
    if (!pace) return
    let raf = 0
    let timer = 0
    arrivedAt.current = now()

    const step = () => {
      raf = 0
      timer = 0
      const frame = paceFrame(full, at.current, { done, holdFor: now() - arrivedAt.current })
      if (frame.kind === 'idle') return
      if (frame.kind === 'reset') {
        at.current = full.length
        setReleased({ text: full, from: 0 })
        return
      }
      if (frame.kind === 'wait') {
        // A timeout, not a frame: nothing is moving, and a frame callback would
        // buy nothing but another chance to be cancelled. The margin only makes
        // sure the hold has actually elapsed when the clock is coarse.
        timer = window.setTimeout(step, frame.ms + 16)
        return
      }
      const from = at.current
      at.current = frame.to
      setReleased({ text: full.slice(0, frame.to), from })
      if (frame.kind === 'release' && frame.more) raf = requestAnimationFrame(step)
    }

    if (at.current !== full.length) raf = requestAnimationFrame(step)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      if (timer) clearTimeout(timer)
    }
  }, [full, pace, done])

  return pace ? released : { text: full, from: full.length }
}
