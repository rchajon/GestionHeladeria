'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { createClient, createAdminClient } from '@/lib/supabase/server'

const optional = z.string().trim().max(200).optional().transform((v) => v || null)

const SignInSchema = z.object({
  email:    z.string().trim().pipe(z.email('El correo no es válido.')),
  password: z.string().min(1, 'Escribe tu contraseña.'),
})

const SignUpSchema = z.object({
  email:         z.string().trim().pipe(z.email('El correo no es válido.')),
  password:      z.string().min(8, 'La contraseña debe tener al menos 8 caracteres.'),
  full_name:     z.string().trim().min(2, 'Escribe tu nombre completo.').max(120),
  business_name: z.string().trim().min(2, 'Escribe el nombre del negocio.').max(120),
  tax_id:        optional,
  phone:         optional,
})

// Supabase responde en inglés; se traducen los casos que una persona puede resolver.
const AUTH_ERRORS: Record<string, string> = {
  invalid_credentials:        'El correo o la contraseña no son correctos.',
  email_not_confirmed:        'Confirma tu correo antes de entrar.',
  user_already_exists:        'Ya existe una cuenta con ese correo.',
  email_exists:               'Ya existe una cuenta con ese correo.',
  weak_password:              'La contraseña es muy débil. Usa una más larga.',
  over_request_rate_limit:    'Demasiados intentos. Espera unos minutos.',
  over_email_send_rate_limit: 'Demasiados intentos. Espera unos minutos.',
}

function authMessage(error: { code?: string; message: string }): string {
  const known = AUTH_ERRORS[error.code ?? '']
  if (!known) console.error('Error de autenticación', error)
  return known ?? 'No se pudo completar. Intenta de nuevo.'
}

/** Lo que vuelve al formulario cuando algo falla: el motivo y lo escrito, sin la contraseña. */
export type AuthFormState = { error: string; values: Record<string, string> } | null

function failed(formData: FormData, error: string): AuthFormState {
  const values = Object.fromEntries(
    [...formData].filter(([key, value]) => typeof value === 'string' && key !== 'password' && !key.startsWith('$')),
  ) as Record<string, string>
  return { error, values }
}

export async function signIn(_state: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const parsed = SignInSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return failed(formData, parsed.error.issues[0].message)

  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithPassword(parsed.data)
  if (error) return failed(formData, authMessage(error))

  revalidatePath('/', 'layout')
  redirect('/dashboard')
}

export async function signUp(_state: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const parsed = SignUpSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return failed(formData, parsed.error.issues[0].message)
  const { email, password, ...profile } = parsed.data

  const supabase = await createClient()
  const { data, error } = await supabase.auth.signUp({ email, password })
  if (error)      return failed(formData, authMessage(error))
  if (!data.user) return failed(formData, 'No se pudo crear la cuenta. Intenta de nuevo.')

  // Con confirmación de correo activa, Supabase no avisa que la cuenta ya existe:
  // devuelve un usuario sin identidades. No hay que crear ni borrar nada en ese caso.
  if (data.user.identities?.length === 0) {
    return failed(formData, 'Ya existe una cuenta con ese correo.')
  }

  // La persona todavía no tiene sesión, así que el perfil se crea con la llave del servidor.
  const admin = createAdminClient()
  const { error: profileError } = await admin
    .from('profiles')
    .insert({ id: data.user.id, email, ...profile, role: 'client' })

  if (profileError) {
    console.error('No se pudo crear el perfil', profileError)
    await admin.auth.admin.deleteUser(data.user.id)   // sin perfil, la cuenta quedaría inservible
    return failed(formData, 'No se pudo crear la cuenta. Intenta de nuevo.')
  }

  revalidatePath('/', 'layout')
  redirect('/dashboard')
}

export async function signOut(): Promise<void> {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect('/login')
}
