'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { databaseMessage } from '@/lib/database-error'
import { createClient } from '@/lib/supabase/server'
import type { ActionResult } from '@/lib/database.types'

const AdjustmentSchema = z.object({
  product_id:    z.uuid('Selecciona un producto.'),
  movement_type: z.enum(['in', 'out', 'adjustment'], 'Selecciona el tipo de movimiento.'),
  quantity:      z.coerce.number('Escribe la cantidad.').int('La cantidad debe ser un número entero.').min(0, 'La cantidad no puede ser negativa.'),
  notes:         z.string().max(300, 'Las notas son demasiado largas.').optional(),
})

/** Entrada, salida o conteo físico. Queda en el historial con la existencia anterior y la nueva. */
export async function addInventoryAdjustment(formData: FormData): Promise<ActionResult> {
  const parsed = AdjustmentSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message }

  const supabase = await createClient()
  const { error } = await supabase.rpc('adjust_stock', {
    p_product_id: parsed.data.product_id,
    p_type:       parsed.data.movement_type,
    p_quantity:   parsed.data.quantity,
    p_notes:      parsed.data.notes ?? null,
  })
  if (error) return { success: false, error: databaseMessage(error, 'No se pudo registrar el movimiento.') }

  revalidatePath('/dashboard')
  revalidatePath('/dashboard/inventory')
  revalidatePath('/dashboard/products')
  return { success: true, data: null }
}
