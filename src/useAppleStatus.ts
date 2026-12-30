import { useEffect, useState } from 'react'
import { appleStatus, type AppleStatus } from './native'

/** Whether Apple's on-device model can be used. Checked again on return, since people turn it on in Settings. */
export function useAppleStatus() {
  const [status, setStatus] = useState<AppleStatus>('unsupported')
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible') void appleStatus().then(setStatus)
    }
    check()
    document.addEventListener('visibilitychange', check)
    return () => document.removeEventListener('visibilitychange', check)
  }, [])
  return status
}
