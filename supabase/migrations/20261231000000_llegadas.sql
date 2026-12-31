-- Llegadas: paquetes que vuelven al depósito (devolución, cambio o no entregado), con foto
create table if not exists llegadas (
  id               uuid primary key default gen_random_uuid(),
  store_id         bigint not null references tiendas(store_id) on delete cascade,
  order_id         bigint,          -- null = todavía sin identificar
  order_number     bigint,
  cliente_nombre   text,
  cliente_telefono text,
  productos        text,
  motivo           text not null default 'sin_definir'
                   check (motivo in ('no_retirado','no_entregado','cambio','devolucion','sin_definir')),
  estado           text not null default 'pendiente' check (estado in ('pendiente','resuelta')),
  resolucion       text check (resolucion in ('reenviado','cambio_enviado','plata_devuelta','otro')),
  nota             text,
  fotos            text[] not null default '{}',
  cargado_por      text,
  resuelto_por     text,
  creado_en        timestamptz not null default now(),
  resuelto_en      timestamptz
);
create index if not exists llegadas_lista_idx on llegadas(store_id, estado, creado_en desc);
create index if not exists llegadas_pedido_idx on llegadas(store_id, order_number);
-- Un pedido no puede estar dos veces pendiente: la segunda foto se suma a la primera
create unique index if not exists llegadas_pendiente_unica on llegadas(store_id, order_id) where estado = 'pendiente' and order_id is not null;
alter table llegadas enable row level security;

-- Fotos privadas: se ven solo con links temporales que arma la función
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('llegadas', 'llegadas', false, 5242880, '{image/jpeg}') on conflict (id) do nothing;
