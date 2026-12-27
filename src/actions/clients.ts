'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { databaseMessage } from '@/lib/database-error'
import { createClient } from '@/lib/supabase/server'
import type { ActionResult } from '@/lib/database.types'

const optional = z.string().trim().max(200).optional().transform((v) => v || null)

const ProfileSchema = z.object({
  full_name:     z.string().trim().min(2, 'Escribe el nombre completo.').max(120),
  business_name: z.string().trim().min(2, 'Escribe el nombre del negocio.').max(120),
  phone:         optional,
  tax_id:        optional,
  address:       optional,
})

export async function updateClientProfile(id: string, formData: FormData): Promise<ActionResult> {
  const parsed = ProfileSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message }

  return saveProfile(id, parsed.data)
}

export async function toggleClientStatus(id: string, isActive: boolean): Promise<ActionResult> {
  return saveProfile(id, { is_active: isActive })
}

async function saveProfile(id: string, changes: Record<string, unknown>): Promise<ActionResult> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('profiles').update(changes).eq('id', id).select('id')
  if (error)        return { success: false, error: databaseMessage(error, 'No se pudieron guardar los datos.') }
  if (!data.length) return { success: false, error: 'No tienes permiso para cambiar estos datos.' }

  revalidatePath('/dashboard/clients')
  revalidatePath('/dashboard/profile')
  return { success: true, data: null }
}
