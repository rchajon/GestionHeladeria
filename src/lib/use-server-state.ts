import { useState } from 'react'

/**
 * Estado que la pantalla puede cambiar mientras tanto, pero que vuelve a los datos
 * del servidor cuando llegan nuevos (por ejemplo, después de router.refresh()).
 */
export function useServerState<T>(serverValue: T) {
  const [lastServerValue, setLastServerValue] = useState(serverValue)
  const [value, setValue] = useState(serverValue)

  if (serverValue !== lastServerValue) {
    setLastServerValue(serverValue)
    setValue(serverValue)
  }

  return [value, setValue] as const
}
