'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { databaseMessage } from '@/lib/database-error'
import { createClient } from '@/lib/supabase/server'
import type { ActionResult, CreateOrderPayload, OrderStatus } from '@/lib/database.types'

// Las reglas (existencia, precio, quién puede y en qué orden) viven en la base:
// supabase/03_permisos_y_operaciones.sql. Aquí solo se revisa la forma de los datos.

const CreateOrderSchema = z.object({
  notes:         z.string().max(500, 'Las notas son demasiado largas.').optional(),
  delivery_date: z.iso.date('La fecha de entrega no es válida.').optional(),
  items: z
    .array(z.object({
      product_id: z.uuid('Producto inválido.'),
      quantity:   z.number().int().positive('La cantidad debe ser mayor a cero.'),
    }))
    .min(1, 'Agrega al menos un producto.'),
})

export async function createOrder(payload: CreateOrderPayload): Promise<ActionResult<{ order_id: string }>> {
  const parsed = CreateOrderSchema.safeParse(payload)
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('create_order', {
    p_items:         parsed.data.items,
    p_notes:         parsed.data.notes ?? null,
    p_delivery_date: parsed.data.delivery_date ?? null,
  })
  if (error) return { success: false, error: databaseMessage(error, 'No se pudo crear el pedido. Intenta de nuevo.') }

  revalidateOrders()
  return { success: true, data: { order_id: data as string } }
}

export async function cancelOrder(orderId: string): Promise<ActionResult> {
  const supabase = await createClient()
  const { error } = await supabase.rpc('cancel_order', { p_order_id: orderId })
  if (error) return { success: false, error: databaseMessage(error, 'No se pudo cancelar el pedido.') }

  revalidateOrders()
  return { success: true, data: null }
}

export async function updateOrderStatus(
  orderId:   string,
  newStatus: OrderStatus,
  notes?:    string,
): Promise<ActionResult> {
  const supabase = await createClient()
  const { error } = await supabase.rpc('change_order_status', {
    p_order_id: orderId,
    p_status:   newStatus,
    p_notes:    notes ?? null,
  })
  if (error) return { success: false, error: databaseMessage(error, 'No se pudo cambiar el estado del pedido.') }

  revalidateOrders()
  return { success: true, data: null }
}

function revalidateOrders() {
  revalidatePath('/dashboard')
  revalidatePath('/dashboard/orders')
  revalidatePath('/dashboard/payments')
  revalidatePath('/dashboard/deliveries')
  revalidatePath('/dashboard/inventory')
  revalidatePath('/dashboard/products')
}
