-- Cambios y devoluciones que se cargan ANTES de que llegue el paquete, con aviso cuando llega
alter table llegadas
  add column if not exists codigo       text,         -- código de la etiqueta con la que vuelve (opcional)
  add column if not exists avisar_a     text,         -- mail que recibe el aviso
  add column if not exists esperado_por text,
  add column if not exists esperado_en  timestamptz,  -- null = llegó sin que nadie lo esperara
  add column if not exists avisado_en   timestamptz,
  add column if not exists llego_en     timestamptz;
alter table llegadas drop constraint if exists llegadas_estado_check;
alter table llegadas add constraint llegadas_estado_check check (estado in ('esperada','pendiente','resuelta'));

-- Un pedido tiene como mucho un registro abierto (esperado o pendiente)
drop index if exists llegadas_pendiente_unica;
create unique index if not exists llegadas_abierta_unica on llegadas(store_id, order_id) where estado in ('esperada','pendiente') and order_id is not null;
drop index if exists llegadas_lista_idx;
create index if not exists llegadas_lista_idx on llegadas(store_id, estado, llego_en desc);
