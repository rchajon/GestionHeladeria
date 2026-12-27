import { describe, expect, it, vi } from 'vitest'
import { databaseMessage } from '@/lib/database-error'
import { formatDate } from '@/lib/utils'
import { newVoucherPath, voucherPath } from '@/lib/voucher'

describe('formatDate', () => {
  it('una fecha de entrega se muestra el día que se eligió', () => {
    expect(formatDate('2026-05-20')).toMatch(/^20 .*may.* 2026$/)
  })

  it('una hora se muestra en la zona de Guatemala', () => {
    expect(formatDate('2026-05-21T03:00:00Z')).toMatch(/^20 .*may.* 2026$/)
  })
})

describe('voucherPath', () => {
  it('deja igual una ruta y convierte las direcciones públicas de antes', () => {
    expect(voucherPath('abc/recibo.jpg')).toBe('abc/recibo.jpg')
    expect(voucherPath('https://x.supabase.co/storage/v1/object/public/vouchers/abc/mi%20recibo.jpg'))
      .toBe('abc/mi recibo.jpg')
  })

  it('el nombre nuevo no depende del archivo original', () => {
    expect(newVoucherPath('abc', 'application/pdf')).toMatch(/^abc\/[0-9a-f-]{36}\.pdf$/)
  })
})

describe('databaseMessage', () => {
  it('muestra los mensajes de las reglas y oculta las fallas técnicas', () => {
    const consola = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(databaseMessage({ code: '55000', message: 'Este pago ya fue revisado.' }, 'Falló.')).toBe('Este pago ya fue revisado.')
    expect(databaseMessage({ code: '42501', message: 'permission denied for table products' }, 'Falló.')).toBe('Falló.')
    expect(databaseMessage({ code: '08006', message: 'connection failure' }, 'Falló.')).toBe('Falló.')
    consola.mockRestore()
  })
})
