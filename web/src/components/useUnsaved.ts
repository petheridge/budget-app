import { useEffect, useRef } from 'react'
import { useData } from '../lib/data'

/**
 * For a new row or card, which shows its own message when it can't be saved. If its
 * screen is left (tapping Back saves it on the way out), that message goes with it, so
 * this says so in the app's own message instead, whether the save fails before or after.
 */
export function useUnsaved() {
  const { report } = useData()
  // The name of what couldn't be saved, while it's still on screen to try again.
  const unsaved = useRef('')
  const mounted = useRef(false)

  const tell = (name: string) => report(`add “${name}”`, Promise.reject(new Error('Not saved')))
  const tellRef = useRef(tell)
  tellRef.current = tell

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (unsaved.current) tellRef.current(unsaved.current)
    }
  }, [])

  return {
    failed(name: string) {
      if (mounted.current) unsaved.current = name
      else tell(name)
    },
    /** When trying again, or when it's been discarded on purpose. */
    clear() {
      unsaved.current = ''
    },
  }
}
