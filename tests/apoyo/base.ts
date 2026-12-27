import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const raiz = join(import.meta.dirname, '..', '..')

/** Los mismos archivos que se ejecutan en Supabase, en su orden. */
export function leerScripts(): { nombre: string; sql: string }[] {
  const carpeta = join(raiz, 'supabase')
  return [
    { nombre: 'apoyo', sql: readFileSync(join(import.meta.dirname, 'supabase.sql'), 'utf8') },
    ...readdirSync(carpeta)
      .filter((archivo) => archivo.endsWith('.sql'))
      .sort()
      .map((archivo) => ({ nombre: archivo, sql: readFileSync(join(carpeta, archivo), 'utf8') })),
  ]
}

export type Fila = Record<string, unknown>

/** Lo que comparten PGlite y un servidor real, para usar las mismas ayudas con los dos. */
export interface Conexion {
  query(sql: string, parametros?: unknown[]): Promise<{ rows: Fila[] }>
}

export type Rol = 'authenticated' | 'service_role'

/** Ejecuta como lo haría Supabase: con el rol y el usuario de la sesión, y con sus permisos. */
export async function como<T>(
  db: Conexion,
  usuario: string | null,
  accion: (db: Conexion) => Promise<T>,
  rol: Rol = 'authenticated',
): Promise<T> {
  await db.query('begin')
  try {
    await db.query(`set local role ${rol}`)
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [
      usuario ? JSON.stringify({ sub: usuario }) : '',
    ])
    const resultado = await accion(db)
    await db.query('commit')
    return resultado
  } catch (error) {
    await db.query('rollback')
    throw error
  }
}

export async function crearUsuario(
  db: Conexion,
  id: string,
  correo: string,
  rol: 'admin' | 'client' = 'client',
): Promise<string> {
  await db.query('insert into auth.users (id, email) values ($1, $2)', [id, correo])
  await db.query(
    'insert into public.profiles (id, email, full_name, role) values ($1, $2, $3, $4)',
    [id, correo, correo.split('@')[0], rol],
  )
  return id
}

export async function crearProducto(
  db: Conexion,
  id: string,
  nombre: string,
  existencia: number,
  precio = 50,
): Promise<string> {
  await db.query(
    `insert into public.products (id, name, flavor, price_per_unit, unit_label, stock)
     values ($1, $2, $2, $3, 'bolsa x10', $4)`,
    [id, nombre, precio, existencia],
  )
  return id
}

export async function uno<T = unknown>(db: Conexion, sql: string, parametros: unknown[] = []): Promise<T> {
  const { rows } = await db.query(sql, parametros)
  return (rows[0] ? Object.values(rows[0])[0] : undefined) as T
}
