'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/ui/label'
import { signIn } from '@/actions/auth'

export function LoginForm() {
  // Con action, el formulario se envía por POST aunque la página no haya terminado de cargar.
  // Con onSubmit, en ese momento el navegador ponía la contraseña en la dirección.
  const [state, formAction, pending] = useActionState(signIn, null)

  return (
    <form action={formAction} className="space-y-4">
      <FormField label="Correo electrónico" required>
        <Input
          id="email"
          name="email"
          type="email"
          placeholder="tu@empresa.com"
          autoComplete="email"
          defaultValue={state?.values.email}
          required
        />
      </FormField>

      <FormField label="Contraseña" required>
        <Input
          id="password"
          name="password"
          type="password"
          placeholder="••••••••"
          autoComplete="current-password"
          required
        />
      </FormField>

      {state && (
        <div role="alert" className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-400">
          {state.error}
        </div>
      )}

      <Button type="submit" loading={pending} size="lg" className="w-full mt-2">
        Iniciar Sesión
      </Button>

      <p className="text-center text-sm text-slate-500">
        ¿Sin cuenta?{' '}
        <a href="/register" className="text-cyan-400 hover:text-cyan-300 transition font-medium">
          Registrarse
        </a>
      </p>
    </form>
  )
}
