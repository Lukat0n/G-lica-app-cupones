-- Avisos de envío (Correo Argentino vía Envío Nube)
alter table configuracion
  add column if not exists envios_mail_diario   boolean not null default true,   -- mail de cada mañana al equipo
  add column if not exists envios_mail_a        text,                            -- vacío = CONTACT_EMAIL
  add column if not exists envios_whatsapp      boolean not null default false,  -- WhatsApp al cliente: APAGADO hasta aprobar textos
  add column if not exists envios_dias_sucursal int     not null default 5 check (envios_dias_sucursal between 1 and 30),
  add column if not exists envios_ultimo_mail   date;

create table if not exists envios (
  store_id          bigint not null references tiendas(store_id) on delete cascade,
  order_id          bigint not null,
  fulfillment_id    text   not null,
  order_number      bigint not null,
  cliente_nombre    text,
  cliente_telefono  text,
  opcion            text,
  a_domicilio       boolean not null,
  sucursal          text,
  codigo            text,
  url               text,
  estado            text not null
                    check (estado in ('en_camino','en_reparto','visita_fallida','en_sucursal','entregado','devuelto')),
  fallido_en        timestamp,  -- hora argentina
  en_sucursal_desde timestamp,  -- hora argentina
  devuelto_en       timestamp,  -- hora argentina
  cerrado           boolean not null default false,
  revisado_en       timestamptz not null default now(),
  primary key (store_id, order_id, fulfillment_id)
);
create index if not exists envios_abiertos_idx on envios(store_id) where not cerrado;

create table if not exists avisos_envio (
  id             bigserial primary key,
  store_id       bigint not null references tiendas(store_id) on delete cascade,
  order_id       bigint not null,
  fulfillment_id text   not null,
  tipo           text   not null check (tipo in ('visita_fallida','en_sucursal','quedan_dias','ultimo_dia')),
  estado         text   not null default 'enviando' check (estado in ('enviando','enviado','error')),
  intentos       int    not null default 1,
  detalle        text,
  creado_en      timestamptz not null default now(),
  unique (store_id, order_id, fulfillment_id, tipo)
);

-- Feriados nacionales: cambian el "último día". Agregar acá los puentes cuando salgan por decreto.
create table if not exists feriados (fecha date primary key, nombre text not null);
insert into feriados(fecha, nombre) values
  ('2026-12-08','Inmaculada Concepción'), ('2026-12-25','Navidad'),
  ('2027-01-01','Año Nuevo'), ('2027-02-08','Carnaval'), ('2027-02-09','Carnaval'),
  ('2027-03-24','Día de la Memoria'), ('2027-03-26','Viernes Santo'), ('2027-04-02','Malvinas'),
  ('2027-05-25','Revolución de Mayo'), ('2027-06-21','Güemes (trasladado)'), ('2027-07-09','Independencia'),
  ('2027-08-16','San Martín (trasladado)'), ('2027-10-11','Diversidad Cultural (trasladado)'),
  ('2027-12-08','Inmaculada Concepción')
on conflict do nothing;

alter table envios       enable row level security;
alter table avisos_envio enable row level security;
alter table feriados     enable row level security;
