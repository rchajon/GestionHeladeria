'use server'

import { revalidatePath } from 'next/cache'
import { databaseMessage } from '@/lib/database-error'
import { createClient } from '@/lib/supabase/server'
import type { ActionResult, CreateProductionPayload } from '@/lib/database.types'

export async function registerProduction(
  payload: CreateProductionPayload,
): Promise<ActionResult<{ production_id: string }>> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('register_production', {
    p_product_id:  payload.product_id,
    p_quantity:    payload.quantity,
    p_produced_at: payload.produced_at,
    p_notes:       payload.batch_notes ?? null,
  })
  if (error) return { success: false, error: databaseMessage(error, 'No se pudo registrar la producción.') }

  revalidatePath('/dashboard')
  revalidatePath('/dashboard/production')
  revalidatePath('/dashboard/inventory')
  revalidatePath('/dashboard/products')
  return { success: true, data: { production_id: data as string } }
}
