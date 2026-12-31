-- Entregas programadas: pedidos de Cabify sin despachar que el cliente pidió recibir otro día.
-- ETIK guarda acá el rótulo y lo vuelve a sacar el día que corresponde.
create table if not exists programados (
  id               uuid primary key default gen_random_uuid(),
  store_id         bigint not null references tiendas(store_id) on delete cascade,
  order_id         bigint not null,
  order_number     bigint not null,
  cliente_nombre   text,
  cliente_telefono text,
  productos        text,
  fecha            date   not null,
  nota             text,
  por              text,
  etiqueta         text,          -- ruta del PDF en el bucket "etiquetas"
  etiqueta_en      timestamptz,
  impresa_en       timestamptz,   -- última vez que ETIK la incluyó
  creado_en        timestamptz not null default now(),
  unique (store_id, order_id)
);
create index if not exists programados_fecha_idx on programados(store_id, fecha);
alter table programados enable row level security;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('etiquetas', 'etiquetas', false, 5242880, '{application/pdf}') on conflict (id) do nothing;
