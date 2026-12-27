import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { como, crearProducto, crearUsuario, leerScripts, uno, type Conexion } from './apoyo/base'

// Necesita varias conexiones a la vez, así que usa un servidor real:
//   DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
// La base se crea y se borra aquí mismo.
const servidor = process.env.DATABASE_URL

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const COCO = id(901)
const MORA = id(902)

describe.skipIf(!servidor)('varias personas al mismo tiempo', () => {
  const nombre = `helados_prueba_${process.pid}`
  let admin: pg.Client
  let grupo: pg.Pool

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: servidor })
    await admin.connect()
    await admin.query(`create database ${nombre}`)

    const direccion = new URL(servidor!)
    direccion.pathname = `/${nombre}`
    grupo = new pg.Pool({ connectionString: direccion.toString(), max: 12 })
    for (const { sql } of leerScripts()) await grupo.query(sql)
    for (let i = 1; i <= 10; i++) await crearUsuario(grupo, id(i), `cliente${i}@prueba.test`)
  })

  afterAll(async () => {
    await grupo?.end()
    await admin?.query(`drop database if exists ${nombre}`)
    await admin?.end()
  })

  async function conConexion<T>(accion: (c: Conexion) => Promise<T>): Promise<T> {
    const c = await grupo.connect()
    try { return await accion(c) } finally { c.release() }
  }

  const pedir = (usuario: string, items: unknown[]) =>
    conConexion((c) => como(c, usuario, (s) => uno<string>(s, 'select public.create_order($1::jsonb)', [JSON.stringify(items)])))

  it('diez clientes por la última bolsa: solo uno la compra', async () => {
    await crearProducto(grupo, COCO, 'Coco', 1)
    const intentos = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) => pedir(id(i + 1), [{ product_id: COCO, quantity: 1 }])),
    )
    expect(intentos.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await uno(grupo, 'select stock from public.products where id = $1', [COCO])).toBe(0)
  })

  it('cinco cobros del mismo pedido: solo uno pasa', async () => {
    await grupo.query('update public.products set stock = 5 where id = $1', [COCO])
    const pedido = await pedir(id(1), [{ product_id: COCO, quantity: 1 }])
    const cobros = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        conConexion((c) =>
          como(c, null, (s) => uno(s, `select public.record_card_payment($1, $2, true, '4242', 'A', '{}')`, [pedido, id(1)]), 'service_role'))),
    )
    expect(cobros.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await uno(grupo, 'select count(*)::int from public.payments where order_id = $1', [pedido])).toBe(1)
  })

  it('pedidos con los mismos productos en distinto orden no se bloquean entre sí', async () => {
    await grupo.query('update public.products set stock = 100 where id = $1', [COCO])
    await crearProducto(grupo, MORA, 'Mora', 100)
    const intentos = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) => {
        const renglones = [{ product_id: COCO, quantity: 1 }, { product_id: MORA, quantity: 1 }]
        return pedir(id(i + 1), i % 2 ? renglones : renglones.reverse())
      }),
    )
    expect(intentos.filter((r) => r.status === 'rejected')).toEqual([])
    expect(await uno(grupo, 'select stock from public.products where id = $1', [COCO])).toBe(90)
  })
})
