-- ETIK: etiquetas sueltas (cargadas a mano, con el producto elegido) y pedidos con PRIORIDAD.
create table if not exists etiquetas_sueltas (
  id           uuid primary key default gen_random_uuid(),
  store_id     bigint  not null references tiendas(store_id) on delete cascade,
  contenido    jsonb   not null,               -- { "Rodillera L": 1 }, con los nombres que usa ETIK
  referencia   text,                           -- para quién es
  order_number bigint,                         -- si la etiqueta trae número de pedido
  prioridad    boolean not null default false,
  etiqueta     text    not null,               -- ruta del PDF en el bucket "etiquetas"
  impresa_en   timestamptz,
  creado_en    timestamptz not null default now()
);
create index if not exists etiquetas_sueltas_idx on etiquetas_sueltas(store_id, impresa_en);
alter table etiquetas_sueltas enable row level security;

create table if not exists pedidos_prioridad (
  store_id       bigint not null references tiendas(store_id) on delete cascade,
  order_number   bigint not null,
  cliente_nombre text,
  impresa_en     timestamptz,
  creado_en      timestamptz not null default now(),
  primary key (store_id, order_number)
);
alter table pedidos_prioridad enable row level security;
