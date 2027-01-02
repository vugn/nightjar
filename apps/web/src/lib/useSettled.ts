import { useEffect, useState } from 'react'

/** False for a moment after `key` changes, then true. Gives the camera time to show a change before it moves on. */
export function useSettled(key: string | undefined, ms: number) {
  const [done, setDone] = useState<string>()
  useEffect(() => {
    if (key === undefined) return
    const timer = setTimeout(() => setDone(key), ms)
    return () => clearTimeout(timer)
  }, [key, ms])
  return key !== undefined && done === key
}
