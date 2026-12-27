'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/ui/label'
import { signUp } from '@/actions/auth'

export function RegisterForm() {
  const [state, formAction, pending] = useActionState(signUp, null)
  const values = state?.values

  return (
    <form action={formAction} className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Nombre completo" required>
          <Input name="full_name" placeholder="Juan Pérez" autoComplete="name" defaultValue={values?.full_name} required />
        </FormField>
        <FormField label="Teléfono">
          <Input name="phone" type="tel" placeholder="5555 5555" autoComplete="tel" defaultValue={values?.phone} />
        </FormField>
      </div>

      <FormField label="Nombre del negocio" required>
        <Input name="business_name" placeholder="Tienda La Esquina" autoComplete="organization" defaultValue={values?.business_name} required />
      </FormField>

      <FormField label="NIT">
        <Input name="tax_id" placeholder="1234567-8" defaultValue={values?.tax_id} />
      </FormField>

      <FormField label="Correo electrónico" required>
        <Input name="email" type="email" placeholder="contacto@negocio.com" autoComplete="email" defaultValue={values?.email} required />
      </FormField>

      <FormField label="Contraseña" required>
        <Input name="password" type="password" placeholder="Mínimo 8 caracteres" autoComplete="new-password" minLength={8} required />
      </FormField>

      {state && (
        <div role="alert" className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-400">
          {state.error}
        </div>
      )}

      <Button type="submit" loading={pending} size="lg" className="w-full mt-2">
        Crear Cuenta
      </Button>

      <p className="text-center text-sm text-slate-500">
        ¿Ya tienes cuenta?{' '}
        <a href="/login" className="text-cyan-400 hover:text-cyan-300 transition font-medium">
          Iniciar Sesión
        </a>
      </p>
    </form>
  )
}
