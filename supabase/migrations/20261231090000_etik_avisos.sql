-- Avisos a logística dentro de ETIK: lo que ya está impreso o empaquetado y hay que sacar primero, u otro mensaje.
create table if not exists etik_avisos (
  id             uuid primary key default gen_random_uuid(),
  store_id       bigint  not null references tiendas(store_id) on delete cascade,
  order_number   bigint,
  cliente_nombre text,
  productos      text,
  texto          text,
  prioridad      boolean not null default true,
  creado_en      timestamptz not null default now(),
  hecho_en       timestamptz
);
create unique index if not exists etik_avisos_pendiente on etik_avisos(store_id, order_number) where hecho_en is null; -- uno pendiente por pedido
create index if not exists etik_avisos_idx on etik_avisos(store_id, creado_en);
alter table etik_avisos enable row level security;

-- Para saber si la etiqueta de un pedido ya se imprimió
alter table etik_salidas add column if not exists order_number bigint;
create index if not exists etik_salidas_pedido_idx on etik_salidas(store_id, order_number);

create or replace function etik_registrar_salidas(p_store bigint, p_salidas jsonb) returns void
language sql set search_path = public as $$
  with nuevas as (
    insert into etik_salidas (store_id, clave, contenido, order_number)
    select p_store, x->>'clave', x->'contenido', (x->>'orden')::bigint from jsonb_array_elements(p_salidas) x
    on conflict do nothing returning contenido
  ), uso as (
    select e.key as producto, sum(e.value::int) as n from nuevas, jsonb_each_text(nuevas.contenido) e group by e.key
  )
  update etik_stock s set cantidad = greatest(0, s.cantidad - uso.n), actualizado_en = now()
  from uso where s.store_id = p_store and s.producto = uso.producto;
$$;
