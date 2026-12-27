/**
 * Las funciones de la base rechazan con un mensaje escrito para el usuario.
 * Estos son los códigos que usan; cualquier otro es una falla técnica y no se muestra.
 */
const CODIGOS_CON_MENSAJE = new Set(['22023', '23505', '23514', '42501', '55000', 'P0002'])

interface DatabaseError {
  code?:   string
  message: string
}

export function databaseMessage(error: DatabaseError, fallback: string): string {
  const permisoDePostgres = /permission denied|row-level security|duplicate key|violates/i.test(error.message)
  if (error.code && CODIGOS_CON_MENSAJE.has(error.code) && !permisoDePostgres) return error.message

  console.error(fallback, error)
  return fallback
}
