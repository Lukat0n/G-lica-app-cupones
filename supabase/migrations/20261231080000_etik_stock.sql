-- ETIK por stock: solo salen los rótulos que se pueden completar; el resto queda guardado en espera.
alter table etiquetas_sueltas add column if not exists espera boolean not null default false; -- quedó guardada por falta de stock
alter table etiquetas_sueltas add column if not exists fecha timestamptz;                     -- fecha del pedido, para que salgan primero los más viejos

-- Lo que queda de cada producto. Sin fila: sin límite.
create table if not exists etik_stock (
  store_id       bigint  not null references tiendas(store_id) on delete cascade,
  producto       text    not null,
  cantidad       integer not null check (cantidad >= 0),
  actualizado_en timestamptz not null default now(),
  primary key (store_id, producto)
);
alter table etik_stock enable row level security;

-- Rótulos que ya salieron en un PDF: volver a generar el mismo no descuenta stock dos veces.
create table if not exists etik_salidas (
  store_id  bigint not null references tiendas(store_id) on delete cascade,
  clave     text   not null,
  contenido jsonb  not null,
  creado_en timestamptz not null default now(),
  primary key (store_id, clave)
);
alter table etik_salidas enable row level security;

create or replace function etik_registrar_salidas(p_store bigint, p_salidas jsonb) returns void
language sql set search_path = public as $$
  with nuevas as (
    insert into etik_salidas (store_id, clave, contenido)
    select p_store, x->>'clave', x->'contenido' from jsonb_array_elements(p_salidas) x
    on conflict do nothing returning contenido
  ), uso as (
    select e.key as producto, sum(e.value::int) as n from nuevas, jsonb_each_text(nuevas.contenido) e group by e.key
  )
  update etik_stock s set cantidad = greatest(0, s.cantidad - uso.n), actualizado_en = now()
  from uso where s.store_id = p_store and s.producto = uso.producto;
$$;
revoke execute on function etik_registrar_salidas(bigint, jsonb) from public, anon, authenticated;
grant execute on function etik_registrar_salidas(bigint, jsonb) to service_role;
