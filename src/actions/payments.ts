'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { databaseMessage } from '@/lib/database-error'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import type { ActionResult } from '@/lib/database.types'

// ─── Pasarela simulada ────────────────────────────────────────────────────────
interface GatewayResult {
  approved:       boolean
  code:           string
  message:        string
  transaction_id: string
  processed_at:   string
}

/** Rechaza las tarjetas que terminan en 0000 o 9999, para poder probar los dos casos. */
function simulateCardPayment(cardNumber: string): GatewayResult {
  const last4    = cardNumber.slice(-4)
  const declined = last4 === '0000' || last4 === '9999'

  return {
    approved:       !declined,
    code:           declined ? 'DECLINED' : 'APPROVED',
    message:        declined ? 'Fondos insuficientes o tarjeta rechazada.' : 'Pago aprobado.',
    transaction_id: `TXN-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    processed_at:   new Date().toISOString(),
  }
}

// ─── Pago con tarjeta ─────────────────────────────────────────────────────────
const CardSchema = z.object({
  order_id:    z.uuid('Selecciona un pedido.'),
  card_number: z.string().transform((v) => v.replace(/\s/g, '')).pipe(z.string().regex(/^\d{13,19}$/, 'El número de tarjeta no es válido.')),
  card_holder: z.string().trim().min(3, 'Escribe el nombre del titular.').max(100),
  expiry:      z.string().regex(/^(0[1-9]|1[0-2])\/\d{2}$/, 'La fecha de vencimiento va como MM/AA.'),
  cvv:         z.string().regex(/^\d{3,4}$/, 'El CVV no es válido.'),
})

export async function processCardPayment(payload: z.input<typeof CardSchema>): Promise<ActionResult<GatewayResult>> {
  const parsed = CardSchema.safeParse(payload)
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message }
  const card = parsed.data

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Inicia sesión de nuevo.' }

  const result = simulateCardPayment(card.card_number)

  // Con la llave del servidor: si el navegador pudiera registrar este resultado,
  // cualquiera marcaría su pedido como pagado. La base revisa que el pedido sea suyo.
  const { error } = await createAdminClient().rpc('record_card_payment', {
    p_order_id:         card.order_id,
    p_user_id:          user.id,
    p_approved:         result.approved,
    p_card_last4:       card.card_number.slice(-4),
    p_card_holder:      card.card_holder,
    p_gateway_response: result,
  })
  if (error) return { success: false, error: databaseMessage(error, 'No se pudo registrar el pago.') }

  revalidatePayments()
  return { success: true, data: result }
}

// ─── Transferencia ────────────────────────────────────────────────────────────
export async function submitTransferVoucher(payload: {
  order_id:     string
  reference:    string
  voucher_path: string
}): Promise<ActionResult<{ payment_id: string }>> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('submit_transfer', {
    p_order_id:     payload.order_id,
    p_reference:    payload.reference,
    p_voucher_path: payload.voucher_path,
  })
  if (error) return { success: false, error: databaseMessage(error, 'No se pudo enviar el comprobante.') }

  revalidatePayments()
  return { success: true, data: { payment_id: data as string } }
}

export async function reviewTransferPayment(
  paymentId:   string,
  decision:    'approved' | 'rejected',
  adminNotes?: string,
): Promise<ActionResult> {
  const supabase = await createClient()
  const { error } = await supabase.rpc('review_transfer', {
    p_payment_id: paymentId,
    p_approved:   decision === 'approved',
    p_notes:      adminNotes ?? null,
  })
  if (error) return { success: false, error: databaseMessage(error, 'No se pudo revisar el pago.') }

  revalidatePayments()
  return { success: true, data: null }
}

function revalidatePayments() {
  revalidatePath('/dashboard')
  revalidatePath('/dashboard/orders')
  revalidatePath('/dashboard/payments')
  revalidatePath('/dashboard/deliveries')
}
