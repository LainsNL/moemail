import { useCallback, useEffect, useRef } from "react"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useThrottle<T extends (...args: any[]) => void>(
  fn: T,
  delay: number
): T {
  const lastRun = useRef(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fnRef = useRef(fn)
  const lastArgsRef = useRef<Parameters<T> | null>(null)

  useEffect(() => {
    fnRef.current = fn
  }, [fn])

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
      }
    }
  }, [])

  return useCallback(
    ((...args: Parameters<T>) => {
      const now = Date.now()
      const elapsed = now - lastRun.current
      lastArgsRef.current = args

      if (elapsed >= delay) {
        if (timerRef.current) {
          clearTimeout(timerRef.current)
          timerRef.current = null
        }
        lastRun.current = now
        fnRef.current(...args)
        return
      }

      // 冷却期内保留末尾一次调用（如快速滑到底部），避免触底翻页事件被丢弃
      if (!timerRef.current) {
        timerRef.current = setTimeout(() => {
          timerRef.current = null
          lastRun.current = Date.now()
          if (lastArgsRef.current) {
            fnRef.current(...lastArgsRef.current)
          }
        }, delay - elapsed)
      }
    }) as T,
    [delay]
  )
}
