/**
 * Ruta de un comprobante dentro del almacenamiento.
 * Los pagos nuevos guardan la ruta; los anteriores guardaron la dirección pública completa.
 */
export function voucherPath(saved: string): string {
  const marca = '/vouchers/'
  const i = saved.startsWith('http') ? saved.indexOf(marca) : -1
  return i === -1 ? saved : decodeURIComponent(saved.slice(i + marca.length).split('?')[0])
}

const EXTENSIONES: Record<string, string> = {
  'image/jpeg':      'jpg',
  'image/png':       'png',
  'image/webp':      'webp',
  'application/pdf': 'pdf',
}

export const VOUCHER_TYPES     = Object.keys(EXTENSIONES)
export const VOUCHER_MAX_BYTES = 10 * 1024 * 1024

/** Nombre propio en vez del original: el almacenamiento rechaza tildes y otros símbolos. */
export function newVoucherPath(userId: string, mimeType: string): string {
  return `${userId}/${crypto.randomUUID()}.${EXTENSIONES[mimeType] ?? 'bin'}`
}
