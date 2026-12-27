-- ============================================================
-- PERMISOS Y OPERACIONES
--
-- Cierra lo que un cliente podía cambiar por su cuenta llamando directo a la
-- API de Supabase (su rol, el estado de sus pedidos, un pago "aprobado") y pasa
-- a la base las operaciones que tocan dinero o existencias, para que se
-- cumplan completas o no se cumplan.
--
-- Se ejecuta después de 01 y 02. Puede repetirse sin dañar datos.
-- ============================================================

begin;

-- ─────────────────────────────────────────
-- 1. ROL DE QUIEN HACE LA PETICIÓN
-- ─────────────────────────────────────────
-- Una cuenta desactivada no tiene rol: un administrador dado de baja deja de serlo.
create or replace function public.get_my_role()
returns public.user_role
language sql
stable
security definer
set search_path = ''
as $$
  select role from public.profiles where id = auth.uid() and is_active;
$$;

-- ─────────────────────────────────────────
-- 2. PERFILES
-- ─────────────────────────────────────────
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  with check (id = auth.uid() and role = 'client' and is_active);

-- La política de edición decide QUÉ fila se puede tocar, no qué columnas.
-- Este trigger cuida las columnas que dan permisos.
create or replace function public.protect_profile_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Sin sesión (editor SQL de Supabase) no hay límite: así se nombra al primer administrador.
  if auth.uid() is null or public.get_my_role() = 'admin' then
    return new;
  end if;

  if new.role      is distinct from old.role
  or new.is_active is distinct from old.is_active
  or new.email     is distinct from old.email then
    raise exception 'No puedes cambiar tu rol, tu estado ni tu correo.' using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_profiles_protect on public.profiles;
create trigger trg_profiles_protect
  before update on public.profiles
  for each row execute function public.protect_profile_fields();

-- ─────────────────────────────────────────
-- 3. SOLO LECTURA DIRECTA
-- ─────────────────────────────────────────
-- Pedidos, pagos, inventario y producción se consultan directo, pero solo se
-- escriben con las funciones de abajo. No hay política de escritura para nadie.
drop policy if exists "orders_insert"                on public.orders;
drop policy if exists "orders_update"                on public.orders;
drop policy if exists "orders_delete_admin"          on public.orders;
drop policy if exists "order_items_insert"           on public.order_items;
drop policy if exists "order_items_update_admin"     on public.order_items;
drop policy if exists "order_items_delete_admin"     on public.order_items;
drop policy if exists "payments_insert"              on public.payments;
drop policy if exists "payments_update_admin"        on public.payments;
drop policy if exists "inventory_insert_admin"       on public.inventory_movements;
drop policy if exists "production_insert_admin"      on public.production_records;
drop policy if exists "production_update_admin"      on public.production_records;
drop policy if exists "delivery_events_insert_admin" on public.delivery_events;

-- El administrador edita el producto, pero no su existencia: esa solo cambia con
-- un movimiento, para que el historial siempre explique el número.
revoke update on public.products from anon, authenticated;
grant  update (name, description, flavor, price_per_unit, unit_label, min_stock, image_url, is_active)
  on public.products to authenticated;

-- ─────────────────────────────────────────
-- 4. MOVIMIENTO DE EXISTENCIA (uso interno)
-- ─────────────────────────────────────────
-- Único lugar donde cambia la existencia. Bloquea el producto, así que dos
-- operaciones simultáneas esperan turno en vez de pisarse.
create or replace function public.move_stock(
  p_product_id     uuid,
  p_type           public.movement_type,
  p_quantity       integer,
  p_reference_type text,
  p_reference_id   uuid,
  p_notes          text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name   text;
  v_before integer;
  v_after  integer;
begin
  select name, stock into v_name, v_before
    from public.products
   where id = p_product_id
     for update;

  if not found then
    raise exception 'Producto no encontrado.' using errcode = 'P0002';
  end if;

  v_after := case p_type
               when 'in'  then v_before + p_quantity
               when 'out' then v_before - p_quantity
               else p_quantity                        -- ajuste: fija la cantidad contada
             end;

  if v_after < 0 then
    raise exception 'No hay existencia suficiente de "%". Quedan %.', v_name, v_before using errcode = '23514';
  end if;

  update public.products set stock = v_after where id = p_product_id;

  insert into public.inventory_movements
    (product_id, movement_type, quantity, stock_before, stock_after, reference_id, reference_type, notes, created_by)
  values
    (p_product_id, p_type, p_quantity, v_before, v_after, p_reference_id, p_reference_type, p_notes, auth.uid());

  return v_after;
end;
$$;

-- Un producto nuevo con existencia también deja su primer movimiento.
create or replace function public.log_initial_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.stock > 0 then
    insert into public.inventory_movements
      (product_id, movement_type, quantity, stock_before, stock_after, reference_type, notes, created_by)
    values
      (new.id, 'in', new.stock, 0, new.stock, 'initial_stock', 'Existencia inicial', auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists trg_products_initial_stock on public.products;
create trigger trg_products_initial_stock
  after insert on public.products
  for each row execute function public.log_initial_stock();

-- ─────────────────────────────────────────
-- 5. PEDIDOS
-- ─────────────────────────────────────────
-- p_items: [{ "product_id": "…", "quantity": 2 }]. El precio lo pone la base.
create or replace function public.create_order(
  p_items         jsonb,
  p_notes         text default null,
  p_delivery_date date default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_id uuid;
  v_total    numeric(12,2) := 0;
  v_line     record;
  v_product  record;
begin
  if public.get_my_role() is null then
    raise exception 'Tu cuenta no está activa.' using errcode = '42501';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El pedido debe tener al menos un producto.' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_to_recordset(p_items) as i(product_id uuid, quantity integer)
     where i.product_id is null or i.quantity is null or i.quantity <= 0
  ) then
    raise exception 'Cada producto debe llevar una cantidad mayor a cero.' using errcode = '22023';
  end if;

  insert into public.orders (client_id, status, notes, delivery_date)
  values (auth.uid(), 'awaiting_payment', nullif(trim(p_notes), ''), p_delivery_date)
  returning id into v_order_id;

  -- Siempre en el mismo orden: dos pedidos con los mismos productos no se bloquean entre sí.
  for v_line in
    select i.product_id, sum(i.quantity)::integer as quantity
      from jsonb_to_recordset(p_items) as i(product_id uuid, quantity integer)
     group by i.product_id
     order by i.product_id
  loop
    select name, price_per_unit, is_active into v_product
      from public.products
     where id = v_line.product_id
       for update;

    if not found or not v_product.is_active then
      raise exception 'Uno de los productos ya no está disponible.' using errcode = 'P0002';
    end if;

    perform public.move_stock(v_line.product_id, 'out', v_line.quantity, 'order', v_order_id, null);

    insert into public.order_items (order_id, product_id, quantity, unit_price)
    values (v_order_id, v_line.product_id, v_line.quantity, v_product.price_per_unit);

    v_total := v_total + v_product.price_per_unit * v_line.quantity;
  end loop;

  update public.orders set total_amount = v_total where id = v_order_id;
  return v_order_id;
end;
$$;

create or replace function public.cancel_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order record;
  v_item  record;
begin
  select client_id, status into v_order
    from public.orders
   where id = p_order_id
     for update;

  if not found
  or (v_order.client_id is distinct from auth.uid() and public.get_my_role() is distinct from 'admin') then
    raise exception 'Pedido no encontrado.' using errcode = 'P0002';
  end if;

  if v_order.status not in ('pending', 'awaiting_payment') then
    raise exception 'Este pedido ya no se puede cancelar.' using errcode = '55000';
  end if;

  update public.orders set status = 'cancelled' where id = p_order_id;

  -- Un comprobante en revisión ya no tiene pedido que pagar.
  update public.payments
     set status = 'rejected', admin_notes = 'El pedido se canceló.', reviewed_at = now()
   where order_id = p_order_id and status = 'pending';

  for v_item in
    select product_id, quantity from public.order_items
     where order_id = p_order_id
     order by product_id
  loop
    perform public.move_stock(v_item.product_id, 'in', v_item.quantity, 'order_cancellation', p_order_id, null);
  end loop;
end;
$$;

-- pagado → en camino → entregado (también puede entregarse sin pasar por "en camino").
create or replace function public.change_order_status(
  p_order_id uuid,
  p_status   public.order_status,
  p_notes    text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current public.order_status;
begin
  if public.get_my_role() is distinct from 'admin' then
    raise exception 'Solo un administrador puede cambiar el estado de un pedido.' using errcode = '42501';
  end if;

  select status into v_current from public.orders where id = p_order_id for update;

  if not found then
    raise exception 'Pedido no encontrado.' using errcode = 'P0002';
  end if;

  if not (
       (v_current = 'paid'        and p_status in ('in_delivery', 'delivered'))
    or (v_current = 'in_delivery' and p_status = 'delivered')
  ) then
    raise exception 'El pedido no puede pasar a ese estado.' using errcode = '55000';
  end if;

  update public.orders set status = p_status where id = p_order_id;

  insert into public.delivery_events (order_id, status, notes, changed_by)
  values (
    p_order_id,
    p_status,
    coalesce(nullif(trim(p_notes), ''),
             case p_status when 'delivered' then 'Entrega confirmada' else 'Pedido enviado' end),
    auth.uid()
  );
end;
$$;

-- ─────────────────────────────────────────
-- 6. PAGOS
-- ─────────────────────────────────────────
-- El monto siempre sale del pedido, nunca del navegador.

-- Solo la puede ejecutar el servidor con la llave service_role: quien dice si la
-- tarjeta pasó es la pasarela, no el cliente.
create or replace function public.record_card_payment(
  p_order_id         uuid,
  p_user_id          uuid,
  p_approved         boolean,
  p_card_last4       text,
  p_card_holder      text,
  p_gateway_response jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order      record;
  v_payment_id uuid;
begin
  select client_id, status, total_amount into v_order
    from public.orders
   where id = p_order_id
     for update;

  if not found or not exists (
    select 1 from public.profiles
     where id = p_user_id and is_active and (role = 'admin' or id = v_order.client_id)
  ) then
    raise exception 'Pedido no encontrado.' using errcode = 'P0002';
  end if;

  if v_order.status <> 'awaiting_payment' then
    raise exception 'Este pedido no está pendiente de pago.' using errcode = '55000';
  end if;

  -- Los rechazos también se guardan.
  insert into public.payments
    (order_id, client_id, method, amount, status, card_last4, card_holder, gateway_response)
  values
    (p_order_id, v_order.client_id, 'card', v_order.total_amount,
     case when p_approved then 'approved' else 'rejected' end::public.payment_status,
     p_card_last4, p_card_holder, p_gateway_response)
  returning id into v_payment_id;

  if p_approved then
    update public.orders set status = 'paid' where id = p_order_id;
  end if;

  return v_payment_id;
end;
$$;

create or replace function public.submit_transfer(
  p_order_id     uuid,
  p_reference    text,
  p_voucher_path text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order      record;
  v_payment_id uuid;
begin
  if public.get_my_role() is null then
    raise exception 'Tu cuenta no está activa.' using errcode = '42501';
  end if;

  select client_id, status, total_amount into v_order
    from public.orders
   where id = p_order_id
     for update;

  if not found
  or (v_order.client_id is distinct from auth.uid() and public.get_my_role() is distinct from 'admin') then
    raise exception 'Pedido no encontrado.' using errcode = 'P0002';
  end if;

  if v_order.status <> 'awaiting_payment' then
    raise exception 'Este pedido no está pendiente de pago.' using errcode = '55000';
  end if;

  if exists (select 1 from public.payments where order_id = p_order_id and status = 'pending') then
    raise exception 'Ya hay un comprobante en revisión para este pedido.' using errcode = '23505';
  end if;

  if nullif(trim(p_reference), '') is null then
    raise exception 'Escribe la referencia bancaria.' using errcode = '22023';
  end if;

  -- Cada quien sube a su propia carpeta: <id de usuario>/<archivo>
  if split_part(coalesce(p_voucher_path, ''), '/', 1) <> auth.uid()::text then
    raise exception 'El comprobante no es válido.' using errcode = '22023';
  end if;

  insert into public.payments
    (order_id, client_id, method, amount, status, voucher_url, voucher_reference)
  values
    (p_order_id, v_order.client_id, 'transfer', v_order.total_amount, 'pending', p_voucher_path, trim(p_reference))
  returning id into v_payment_id;

  return v_payment_id;
end;
$$;

create or replace function public.review_transfer(
  p_payment_id uuid,
  p_approved   boolean,
  p_notes      text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_id     uuid;
  v_order_status public.order_status;
  v_status       public.payment_status;
begin
  if public.get_my_role() is distinct from 'admin' then
    raise exception 'Solo un administrador puede revisar pagos.' using errcode = '42501';
  end if;

  select order_id into v_order_id from public.payments where id = p_payment_id;
  if not found then
    raise exception 'Pago no encontrado.' using errcode = 'P0002';
  end if;

  -- Primero el pedido y después el pago, igual que al cancelar.
  select status into v_order_status from public.orders   where id = v_order_id   for update;
  select status into v_status       from public.payments where id = p_payment_id for update;

  if v_status <> 'pending' then
    raise exception 'Este pago ya fue revisado.' using errcode = '55000';
  end if;

  if p_approved and v_order_status <> 'awaiting_payment' then
    raise exception 'El pedido ya no está pendiente de pago.' using errcode = '55000';
  end if;

  update public.payments
     set status      = case when p_approved then 'approved' else 'rejected' end::public.payment_status,
         admin_notes = nullif(trim(p_notes), ''),
         reviewed_by = auth.uid(),
         reviewed_at = now()
   where id = p_payment_id;

  if p_approved then
    update public.orders set status = 'paid' where id = v_order_id;
  end if;
end;
$$;

-- ─────────────────────────────────────────
-- 7. PRODUCCIÓN E INVENTARIO
-- ─────────────────────────────────────────
create or replace function public.register_production(
  p_product_id  uuid,
  p_quantity    integer,
  p_produced_at date default current_date,
  p_notes       text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active    boolean;
  v_record_id uuid;
begin
  if public.get_my_role() is distinct from 'admin' then
    raise exception 'Solo un administrador puede registrar producción.' using errcode = '42501';
  end if;

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'La cantidad debe ser mayor a cero.' using errcode = '22023';
  end if;

  select is_active into v_active from public.products where id = p_product_id for update;

  if not found then
    raise exception 'Producto no encontrado.' using errcode = 'P0002';
  end if;
  if not v_active then
    raise exception 'No se puede producir un producto descontinuado.' using errcode = '55000';
  end if;

  insert into public.production_records (product_id, quantity, batch_notes, produced_at, created_by)
  values (p_product_id, p_quantity, nullif(trim(p_notes), ''), p_produced_at, auth.uid())
  returning id into v_record_id;

  perform public.move_stock(p_product_id, 'in', p_quantity, 'production', v_record_id, nullif(trim(p_notes), ''));

  return v_record_id;
end;
$$;

create or replace function public.adjust_stock(
  p_product_id uuid,
  p_type       public.movement_type,
  p_quantity   integer,
  p_notes      text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.get_my_role() is distinct from 'admin' then
    raise exception 'Solo un administrador puede ajustar el inventario.' using errcode = '42501';
  end if;

  -- Un conteo puede dar cero; una entrada o salida, no.
  if p_quantity is null or p_quantity < 0 or (p_quantity = 0 and p_type <> 'adjustment') then
    raise exception 'La cantidad debe ser mayor a cero.' using errcode = '22023';
  end if;

  return public.move_stock(p_product_id, p_type, p_quantity, 'manual_adjustment', null, nullif(trim(p_notes), ''));
end;
$$;

-- ─────────────────────────────────────────
-- 8. QUIÉN PUEDE EJECUTAR CADA FUNCIÓN
-- ─────────────────────────────────────────
-- Supabase da permiso sobre toda función nueva; aquí se quita y se da solo el necesario.
revoke execute on function
  public.move_stock(uuid, public.movement_type, integer, text, uuid, text),
  public.record_card_payment(uuid, uuid, boolean, text, text, jsonb),
  public.create_order(jsonb, text, date),
  public.cancel_order(uuid),
  public.change_order_status(uuid, public.order_status, text),
  public.submit_transfer(uuid, text, text),
  public.review_transfer(uuid, boolean, text),
  public.register_production(uuid, integer, date, text),
  public.adjust_stock(uuid, public.movement_type, integer, text)
from public, anon, authenticated;

grant execute on function
  public.create_order(jsonb, text, date),
  public.cancel_order(uuid),
  public.change_order_status(uuid, public.order_status, text),
  public.submit_transfer(uuid, text, text),
  public.review_transfer(uuid, boolean, text),
  public.register_production(uuid, integer, date, text),
  public.adjust_stock(uuid, public.movement_type, integer, text)
to authenticated;

grant execute on function
  public.record_card_payment(uuid, uuid, boolean, text, text, jsonb)
to service_role;

-- ─────────────────────────────────────────
-- 9. COMPROBANTES DE TRANSFERENCIA
-- ─────────────────────────────────────────
-- Privados: los ve quien los subió y el administrador, con un enlace que vence.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vouchers', 'vouchers', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "vouchers_upload_client"                on storage.objects;
drop policy if exists "vouchers_select"                       on storage.objects;
drop policy if exists "Clients can upload their own vouchers" on storage.objects;
drop policy if exists "Public read vouchers"                  on storage.objects;
drop policy if exists "Owner can update their voucher"        on storage.objects;
drop policy if exists "vouchers_insert_own"                   on storage.objects;
drop policy if exists "vouchers_select_own_or_admin"          on storage.objects;

create policy "vouchers_insert_own"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'vouchers' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "vouchers_select_own_or_admin"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'vouchers'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.get_my_role() = 'admin')
  );

commit;
