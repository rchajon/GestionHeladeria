import { PGlite } from '@electric-sql/pglite'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { como, crearProducto, crearUsuario, leerScripts, uno, type Conexion } from './apoyo/base'

const ADMIN  = '00000000-0000-0000-0000-0000000000a1'
const ANA    = '00000000-0000-0000-0000-0000000000c1'
const BETO   = '00000000-0000-0000-0000-0000000000c2'
const COCO   = '00000000-0000-0000-0000-0000000000b1'
const MORA   = '00000000-0000-0000-0000-0000000000b2'

let pglite: PGlite
let db: Conexion

beforeAll(async () => {
  pglite = await PGlite.create({ extensions: { uuid_ossp } })
  for (const { sql } of leerScripts()) await pglite.exec(sql)
  db = pglite as unknown as Conexion
})

afterAll(() => pglite.close())

beforeEach(async () => {
  await pglite.exec(`
    truncate storage.objects;
    truncate auth.users, public.products cascade;
  `)
  await crearUsuario(db, ADMIN, 'admin@prueba.test', 'admin')
  await crearUsuario(db, ANA, 'ana@prueba.test')
  await crearUsuario(db, BETO, 'beto@prueba.test')
  await crearProducto(db, COCO, 'Coco', 10, 50)
  await crearProducto(db, MORA, 'Mora', 4, 60)
})

const existencia = (id: string) => uno<number>(db, 'select stock from public.products where id = $1', [id])
const estado     = (id: string) => uno<string>(db, 'select status from public.orders where id = $1', [id])

const pedir = (usuario: string, items: { product_id: string; quantity: number }[]) =>
  como(db, usuario, (c) => uno<string>(c, 'select public.create_order($1::jsonb)', [JSON.stringify(items)]))

const pagarConTarjeta = (pedido: string, usuario: string, aprobado: boolean) =>
  como(
    db,
    null,
    (c) => uno<string>(c, `select public.record_card_payment($1, $2, $3, '4242', 'ANA', '{}'::jsonb)`, [pedido, usuario, aprobado]),
    'service_role',
  )

const transferir = (pedido: string, usuario: string, ruta = `${usuario}/comprobante.jpg`) =>
  como(db, usuario, (c) => uno<string>(c, `select public.submit_transfer($1, 'REF-1', $2)`, [pedido, ruta]))

describe('perfiles', () => {
  it('un cliente no puede nombrarse administrador', async () => {
    await expect(
      como(db, ANA, (c) => c.query(`update public.profiles set role = 'admin' where id = $1`, [ANA])),
    ).rejects.toThrow('No puedes cambiar tu rol')
    expect(await uno(db, 'select role from public.profiles where id = $1', [ANA])).toBe('client')
  })

  it('una cuenta desactivada no puede reactivarse sola', async () => {
    await db.query('update public.profiles set is_active = false where id = $1', [ANA])
    await expect(
      como(db, ANA, (c) => c.query('update public.profiles set is_active = true where id = $1', [ANA])),
    ).rejects.toThrow('No puedes cambiar')
  })

  it('nadie puede crear su perfil como administrador', async () => {
    const nuevo = '00000000-0000-0000-0000-0000000000c9'
    await db.query('insert into auth.users values ($1, $2)', [nuevo, 'nuevo@prueba.test'])
    await expect(
      como(db, nuevo, (c) =>
        c.query(`insert into public.profiles (id, email, full_name, role) values ($1, 'nuevo@prueba.test', 'Nuevo', 'admin')`, [nuevo])),
    ).rejects.toThrow('row-level security')
  })

  it('un cliente sí puede editar sus datos, pero no los de otro', async () => {
    await como(db, ANA, (c) => c.query(`update public.profiles set phone = '5555-0000'`))
    expect(await uno(db, 'select phone from public.profiles where id = $1', [ANA])).toBe('5555-0000')
    expect(await uno(db, 'select phone from public.profiles where id = $1', [BETO])).toBeNull()
  })

  it('el administrador puede desactivar una cuenta', async () => {
    await como(db, ADMIN, (c) => c.query('update public.profiles set is_active = false where id = $1', [ANA]))
    expect(await uno(db, 'select is_active from public.profiles where id = $1', [ANA])).toBe(false)
  })
})

describe('pedidos', () => {
  it('descuenta la existencia, usa el precio de la base y deja el movimiento', async () => {
    const pedido = await pedir(ANA, [{ product_id: COCO, quantity: 3 }, { product_id: MORA, quantity: 1 }])

    expect(await existencia(COCO)).toBe(7)
    expect(await existencia(MORA)).toBe(3)
    expect(Number(await uno(db, 'select total_amount from public.orders where id = $1', [pedido]))).toBe(210)
    expect(await estado(pedido)).toBe('awaiting_payment')

    const { rows } = await db.query(
      `select stock_before, stock_after, created_by from public.inventory_movements
        where reference_id = $1 and product_id = $2`, [pedido, COCO])
    expect(rows).toEqual([{ stock_before: 10, stock_after: 7, created_by: ANA }])
  })

  it('si falta un producto no queda nada a medias', async () => {
    await expect(
      pedir(ANA, [{ product_id: COCO, quantity: 2 }, { product_id: MORA, quantity: 5 }]),
    ).rejects.toThrow('No hay existencia suficiente de "Mora". Quedan 4.')

    expect(await existencia(COCO)).toBe(10)
    expect(await uno(db, 'select count(*)::int from public.orders')).toBe(0)
  })

  it('suma los renglones repetidos antes de comparar con la existencia', async () => {
    await expect(
      pedir(ANA, [{ product_id: MORA, quantity: 3 }, { product_id: MORA, quantity: 3 }]),
    ).rejects.toThrow('No hay existencia suficiente')
  })

  it.each([0, -2])('rechaza una cantidad de %i', async (quantity) => {
    await expect(pedir(ANA, [{ product_id: COCO, quantity }])).rejects.toThrow('mayor a cero')
  })

  it('una cuenta desactivada no puede pedir', async () => {
    await db.query('update public.profiles set is_active = false where id = $1', [ANA])
    await expect(pedir(ANA, [{ product_id: COCO, quantity: 1 }])).rejects.toThrow('no está activa')
  })

  it('el cliente no puede escribir en sus pedidos por fuera de las funciones', async () => {
    const pedido = await pedir(ANA, [{ product_id: COCO, quantity: 1 }])

    await como(db, ANA, (c) => c.query(`update public.orders set status = 'paid', total_amount = 1`))
    expect(await estado(pedido)).toBe('awaiting_payment')

    await expect(
      como(db, ANA, (c) => c.query(`insert into public.orders (client_id, status) values ($1, 'paid')`, [ANA])),
    ).rejects.toThrow('row-level security')
  })

  it('cada cliente ve solo lo suyo', async () => {
    await pedir(ANA, [{ product_id: COCO, quantity: 1 }])
    const cuantos = (u: string) => como(db, u, (c) => uno<number>(c, 'select count(*)::int from public.orders'))
    expect(await cuantos(ANA)).toBe(1)
    expect(await cuantos(BETO)).toBe(0)
    expect(await cuantos(ADMIN)).toBe(1)
  })
})

describe('cancelar', () => {
  const cancelar = (pedido: string, usuario: string) =>
    como(db, usuario, (c) => c.query('select public.cancel_order($1)', [pedido]))

  it('regresa la existencia una sola vez', async () => {
    const pedido = await pedir(ANA, [{ product_id: COCO, quantity: 4 }])
    await cancelar(pedido, ANA)
    expect(await existencia(COCO)).toBe(10)

    await expect(cancelar(pedido, ANA)).rejects.toThrow('ya no se puede cancelar')
    expect(await existencia(COCO)).toBe(10)
  })

  it('no se puede cancelar un pedido ajeno ni uno pagado', async () => {
    const pedido = await pedir(ANA, [{ product_id: COCO, quantity: 1 }])
    await expect(cancelar(pedido, BETO)).rejects.toThrow('Pedido no encontrado')

    await pagarConTarjeta(pedido, ANA, true)
    await expect(cancelar(pedido, ANA)).rejects.toThrow('ya no se puede cancelar')
  })

  it('rechaza el comprobante que estaba en revisión', async () => {
    const pedido = await pedir(ANA, [{ product_id: COCO, quantity: 1 }])
    const pago   = await transferir(pedido, ANA)
    await cancelar(pedido, ANA)

    expect(await uno(db, 'select status from public.payments where id = $1', [pago])).toBe('rejected')
    await expect(
      como(db, ADMIN, (c) => c.query('select public.review_transfer($1, true)', [pago])),
    ).rejects.toThrow('ya fue revisado')
    expect(await estado(pedido)).toBe('cancelled')
  })
})

describe('pagos', () => {
  it('el cliente no puede registrar un pago aprobado por su cuenta', async () => {
    const pedido = await pedir(ANA, [{ product_id: COCO, quantity: 1 }])

    await expect(
      como(db, ANA, (c) =>
        c.query(`insert into public.payments (order_id, client_id, method, amount, status) values ($1, $2, 'card', 1, 'approved')`, [pedido, ANA])),
    ).rejects.toThrow('row-level security')

    await expect(
      como(db, ANA, (c) => c.query(`select public.record_card_payment($1, $2, true, '4242', 'ANA', '{}')`, [pedido, ANA])),
    ).rejects.toThrow('permission denied')
    expect(await estado(pedido)).toBe('awaiting_payment')
  })

  it('cobra el total del pedido y no lo cobra dos veces', async () => {
    const pedido = await pedir(ANA, [{ product_id: COCO, quantity: 2 }])
    const pago   = await pagarConTarjeta(pedido, ANA, true)

    expect(Number(await uno(db, 'select amount from public.payments where id = $1', [pago]))).toBe(100)
    expect(await estado(pedido)).toBe('paid')
    await expect(pagarConTarjeta(pedido, ANA, true)).rejects.toThrow('no está pendiente de pago')
  })

  it('una tarjeta rechazada queda registrada y el pedido sigue pendiente', async () => {
    const pedido = await pedir(ANA, [{ product_id: COCO, quantity: 1 }])
    const pago   = await pagarConTarjeta(pedido, ANA, false)
    expect(await uno(db, 'select status from public.payments where id = $1', [pago])).toBe('rejected')
    expect(await estado(pedido)).toBe('awaiting_payment')
  })

  it('no se puede pagar el pedido de otro cliente', async () => {
    const pedido = await pedir(ANA, [{ product_id: COCO, quantity: 1 }])
    await expect(pagarConTarjeta(pedido, BETO, true)).rejects.toThrow('Pedido no encontrado')
    await expect(transferir(pedido, BETO)).rejects.toThrow('Pedido no encontrado')
  })

  it('acepta un solo comprobante en revisión y solo de la carpeta propia', async () => {
    const pedido = await pedir(ANA, [{ product_id: COCO, quantity: 1 }])
    await expect(transferir(pedido, ANA, `${BETO}/comprobante.jpg`)).rejects.toThrow('El comprobante no es válido')

    await transferir(pedido, ANA)
    await expect(transferir(pedido, ANA)).rejects.toThrow('Ya hay un comprobante en revisión')
  })

  it('solo el administrador aprueba, y al aprobar el pedido queda pagado', async () => {
    const pedido  = await pedir(ANA, [{ product_id: COCO, quantity: 1 }])
    const pago    = await transferir(pedido, ANA)
    const revisar = (u: string) => como(db, u, (c) => c.query('select public.review_transfer($1, true)', [pago]))

    await expect(revisar(ANA)).rejects.toThrow('Solo un administrador')
    await revisar(ADMIN)
    expect(await estado(pedido)).toBe('paid')
    expect(await uno(db, 'select reviewed_by from public.payments where id = $1', [pago])).toBe(ADMIN)
  })
})

describe('entregas', () => {
  const cambiar = (pedido: string, usuario: string, nuevo: string, nota: string | null = null) =>
    como(db, usuario, (c) => c.query('select public.change_order_status($1, $2, $3)', [pedido, nuevo, nota]))

  it('no se entrega un pedido sin pagar', async () => {
    const pedido = await pedir(ANA, [{ product_id: COCO, quantity: 1 }])
    await expect(cambiar(pedido, ADMIN, 'delivered')).rejects.toThrow('no puede pasar a ese estado')
    await expect(cambiar(pedido, ADMIN, 'paid')).rejects.toThrow('no puede pasar a ese estado')
  })

  it('avanza en orden y guarda la nota de entrega', async () => {
    const pedido = await pedir(ANA, [{ product_id: COCO, quantity: 1 }])
    await pagarConTarjeta(pedido, ANA, true)
    await expect(cambiar(pedido, ANA, 'delivered')).rejects.toThrow('Solo un administrador')

    await cambiar(pedido, ADMIN, 'in_delivery')
    await cambiar(pedido, ADMIN, 'delivered', 'Recibió la recepcionista')
    expect(await estado(pedido)).toBe('delivered')

    const { rows } = await db.query('select notes from public.delivery_events where order_id = $1 order by created_at', [pedido])
    expect(rows.map((r) => r.notes)).toEqual(['Pedido enviado', 'Recibió la recepcionista'])
  })
})

describe('inventario y producción', () => {
  it('solo el administrador produce y ajusta', async () => {
    const producir = (u: string) => como(db, u, (c) => c.query('select public.register_production($1, 20)', [COCO]))
    await expect(producir(ANA)).rejects.toThrow('Solo un administrador')
    await producir(ADMIN)
    expect(await existencia(COCO)).toBe(30)
    await expect(
      como(db, ANA, (c) => c.query(`select public.adjust_stock($1, 'in', 5)`, [COCO])),
    ).rejects.toThrow('Solo un administrador')
  })

  it('un conteo puede dejar la existencia en cero, una salida no puede dejarla negativa', async () => {
    const ajustar = (tipo: string, cantidad: number) =>
      como(db, ADMIN, (c) => c.query('select public.adjust_stock($1, $2, $3)', [COCO, tipo, cantidad]))
    await expect(ajustar('out', 11)).rejects.toThrow('No hay existencia suficiente')
    await expect(ajustar('in', 0)).rejects.toThrow('mayor a cero')
    await ajustar('adjustment', 0)
    expect(await existencia(COCO)).toBe(0)
  })

  it('el administrador cambia el precio, pero no la existencia a mano', async () => {
    await como(db, ADMIN, (c) => c.query('update public.products set price_per_unit = 55 where id = $1', [COCO]))
    await expect(
      como(db, ADMIN, (c) => c.query('update public.products set stock = 999 where id = $1', [COCO])),
    ).rejects.toThrow('permission denied')
  })

  it('cambiar el precio no cambia los pedidos anteriores', async () => {
    const pedido = await pedir(ANA, [{ product_id: COCO, quantity: 1 }])
    await como(db, ADMIN, (c) => c.query('update public.products set price_per_unit = 99 where id = $1', [COCO]))
    expect(Number(await uno(db, 'select unit_price from public.order_items where order_id = $1', [pedido]))).toBe(50)
  })

  it('la existencia siempre es la suma de sus movimientos', async () => {
    const pedido = await pedir(ANA, [{ product_id: COCO, quantity: 3 }, { product_id: MORA, quantity: 2 }])
    await como(db, ANA, (c) => c.query('select public.cancel_order($1)', [pedido]))
    await como(db, ADMIN, (c) => c.query('select public.register_production($1, 12)', [COCO]))
    await como(db, ADMIN, (c) => c.query(`select public.adjust_stock($1, 'adjustment', 15, 'Conteo')`, [COCO]))
    await pedir(BETO, [{ product_id: COCO, quantity: 5 }])

    const { rows } = await db.query(`
      select p.name, p.stock, sum(m.stock_after - m.stock_before)::int as movimientos
        from public.products p join public.inventory_movements m on m.product_id = p.id
       group by p.id having p.stock <> sum(m.stock_after - m.stock_before)`)
    expect(rows).toEqual([])
    expect(await existencia(COCO)).toBe(10)
  })
})

describe('comprobantes', () => {
  it('solo los ven su dueño y el administrador', async () => {
    const subir = (u: string, ruta: string) =>
      como(db, u, (c) => c.query(`insert into storage.objects (bucket_id, name) values ('vouchers', $1)`, [ruta]))
    await subir(ANA, `${ANA}/deposito.jpg`)
    await expect(subir(ANA, `${BETO}/deposito.jpg`)).rejects.toThrow('row-level security')

    const ver = (u: string) => como(db, u, (c) => uno<number>(c, 'select count(*)::int from storage.objects'))
    expect(await ver(ANA)).toBe(1)
    expect(await ver(BETO)).toBe(0)
    expect(await ver(ADMIN)).toBe(1)
    expect(await uno(db, `select public from storage.buckets where id = 'vouchers'`)).toBe(false)
  })
})

it('el script de permisos se puede ejecutar otra vez', async () => {
  const permisos = leerScripts().find((s) => s.nombre.startsWith('03'))!
  await pglite.exec(permisos.sql)
  await pedir(ANA, [{ product_id: COCO, quantity: 1 }])
  expect(await existencia(COCO)).toBe(9)
})
