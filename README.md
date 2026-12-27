# Gestión de heladería

Sistema para una distribuidora de helados artesanales. Los revendedores piden y pagan en línea; la administración lleva producción, inventario, entregas y clientes.

![Panel de control](docs/capturas/panel.webp)

|  |  |
| --- | --- |
| ![Pedidos](docs/capturas/pedidos.webp) | ![Inventario](docs/capturas/inventario.webp) |

**Hecho con** Next.js 16, React 19, TypeScript, Supabase (PostgreSQL, autenticación y archivos) y Tailwind CSS.

Los nombres y cifras de las capturas son de ejemplo.

## Qué hace

| Revendedor | Administración |
| --- | --- |
| Crea pedidos con el catálogo y la existencia del momento | Registra la producción de cada lote |
| Paga con tarjeta (simulada) o sube el comprobante de su transferencia | Revisa los comprobantes y aprueba o rechaza el pago |
| Sigue el estado de sus pedidos y cancela los que no ha pagado | Prepara y confirma entregas, con notas |
| Edita los datos de su negocio | Ajusta inventario, edita productos y desactiva cuentas |

## Reglas y dónde se cumplen

Las que tocan dinero, existencias o permisos están en la base de datos, en [`supabase/03_permisos_y_operaciones.sql`](supabase/03_permisos_y_operaciones.sql). Con Supabase el navegador puede hablar directo con la base, así que revisarlas solo en la aplicación no alcanza.

| Regla | Cómo se cumple |
| --- | --- |
| No se vende más de lo que hay | `create_order` bloquea el producto, compara y descuenta en la misma transacción |
| El precio y el total no los decide el navegador | Salen de la tabla de productos y quedan guardados en el pedido |
| Un pedido no se cobra dos veces | El pago bloquea el pedido y revisa que siga pendiente |
| Nadie se aprueba su propio pago | El resultado de la tarjeta solo lo registra el servidor; las transferencias, un administrador |
| Un cliente no puede hacerse administrador | Un trigger protege el rol, el estado y el correo del perfil |
| La existencia siempre se explica con su historial | Solo cambia por `move_stock`, que deja el movimiento |
| Cada quien ve solo lo suyo | Políticas por fila (RLS); los comprobantes se abren con un enlace que vence en un minuto |

## Cómo probarlo

Necesitas [Node.js 22](https://nodejs.org) o posterior y un proyecto gratuito de [Supabase](https://supabase.com).

1. En el editor SQL de Supabase ejecuta, en orden, los tres archivos de [`supabase/`](supabase).
2. Copia `.env.example` como `.env.local` y llena los tres valores.
3. Inicia la aplicación:

   ```bash
   npm install
   npm run dev          # http://localhost:3000
   ```

4. Crea tu cuenta desde la aplicación y conviértela en administrador en el editor SQL:

   ```sql
   update public.profiles set role = 'admin' where email = 'tu@correo.com';
   ```

La existencia empieza en cero: registra producción antes de crear el primer pedido. Una tarjeta que termina en `0000` o `9999` simula un rechazo.

**Si ya tenías la base instalada**, ejecuta solo `03_permisos_y_operaciones.sql` antes de publicar esta versión. No borra datos y los comprobantes anteriores se siguen abriendo.

## Pruebas

```bash
npm test
```

Ejecutan los mismos archivos SQL en un PostgreSQL que corre dentro de Node, con los roles y permisos de Supabase. No hay que instalar nada.

Las de compras simultáneas (diez clientes por la última bolsa, cinco cobros del mismo pedido) necesitan un servidor y corren cuando existe `DATABASE_URL`:

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
```

GitHub Actions corre todas con cada cambio, además del revisor de código y la compilación.

## Cómo está organizado

```text
supabase/          tablas, permisos y operaciones de la base
src/app/           páginas: cuenta y panel
src/actions/       acciones del servidor: validan los datos y llaman a la base
src/components/    pantallas por módulo y piezas reutilizables (ui/)
src/lib/           conexión con Supabase, formatos y tipos
tests/             reglas de la base, compras simultáneas y utilidades
```

## Qué le falta

- **Una pasarela de pagos real.** Hoy el resultado de la tarjeta se simula en `src/actions/payments.ts`.
- **Avisos por correo** cuando se aprueba un pago o sale un pedido.
- **Paginar en la base.** Las listas se traen completas y se dividen en pantalla; con miles de pedidos habría que pedirlas por partes.

---

Hecho por [Brandon Chajón](https://github.com/rchajon) en mayo de 2026. En diciembre de 2026 corregí los permisos, pasé las operaciones a la base y agregué las pruebas.
