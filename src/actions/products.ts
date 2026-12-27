'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { databaseMessage } from '@/lib/database-error'
import { createClient } from '@/lib/supabase/server'
import type { ActionResult } from '@/lib/database.types'

const ProductSchema = z.object({
  name:           z.string().trim().min(2, 'Escribe el nombre del producto.'),
  description:    z.string().trim().optional().transform((v) => v || null),
  flavor:         z.string().trim().min(1, 'Escribe el sabor.'),
  price_per_unit: z.coerce.number('Escribe el precio.').positive('El precio debe ser mayor a cero.'),
  unit_label:     z.string().trim().min(1, 'Escribe la unidad.'),
  min_stock:      z.coerce.number('Escribe el stock mínimo.').int().min(0, 'El stock mínimo no puede ser negativo.'),
})

const NewProductSchema = ProductSchema.extend({
  stock: z.coerce.number('Escribe el stock inicial.').int().min(0, 'El stock no puede ser negativo.'),
})

export async function createProduct(formData: FormData): Promise<ActionResult<{ id: string }>> {
  const parsed = NewProductSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message }

  const supabase = await createClient()
  const { data, error } = await supabase.from('products').insert(parsed.data).select('id').single()
  if (error) return { success: false, error: databaseMessage(error, 'No se pudo crear el producto.') }

  revalidateProducts()
  return { success: true, data: { id: (data as { id: string }).id } }
}

/** No cambia la existencia: esa se mueve desde Inventario o Producción, para que quede registrada. */
export async function updateProduct(id: string, formData: FormData): Promise<ActionResult> {
  const parsed = ProductSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message }

  return saveProduct(id, parsed.data)
}

export async function toggleProductStatus(id: string, isActive: boolean): Promise<ActionResult> {
  return saveProduct(id, { is_active: isActive })
}

async function saveProduct(id: string, changes: Record<string, unknown>): Promise<ActionResult> {
  const supabase = await createClient()
  // Con .select() se sabe si la fila cambió: sin permiso, Supabase no da error, solo no toca nada.
  const { data, error } = await supabase.from('products').update(changes).eq('id', id).select('id')
  if (error)        return { success: false, error: databaseMessage(error, 'No se pudo guardar el producto.') }
  if (!data.length) return { success: false, error: 'No tienes permiso para cambiar este producto.' }

  revalidateProducts()
  return { success: true, data: null }
}

function revalidateProducts() {
  revalidatePath('/dashboard')
  revalidatePath('/dashboard/products')
  revalidatePath('/dashboard/inventory')
  revalidatePath('/dashboard/orders')
}
