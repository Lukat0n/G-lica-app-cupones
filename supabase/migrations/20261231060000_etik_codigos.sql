-- Código de cada producto en la etiqueta (RL, RM, G...), compartido entre todas las compus que usan ETIK.
create table if not exists etik_codigos (
  store_id bigint not null references tiendas(store_id) on delete cascade,
  producto text   not null,          -- nombre que usa ETIK, ej. "Rodillera Talle L"
  codigo   text   not null,          -- vacío: no se escribe en la etiqueta
  primary key (store_id, producto)
);
alter table etik_codigos enable row level security;
