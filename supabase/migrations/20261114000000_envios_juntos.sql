alter table configuracion
  add column if not exists agrupar_activo boolean not null default false,
  add column if not exists agrupar_whatsapp text,
  add column if not exists agrupar_aviso_cliente boolean not null default true;
create table if not exists agrupaciones (
  id uuid primary key default gen_random_uuid(),
  store_id bigint not null references tiendas(store_id) on delete cascade,
  principal_id bigint not null, principal_number bigint,
  secundaria_id bigint not null, secundaria_number bigint,
  cliente_nombre text, cliente_email text,
  creado_en timestamptz not null default now(),
  unique (store_id, secundaria_id)
);
alter table agrupaciones enable row level security;
