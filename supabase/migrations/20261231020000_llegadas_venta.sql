-- Al llegar un cambio, crear la venta de $0 con lo que hay que enviarle al cliente
alter table llegadas
  add column if not exists envio         jsonb,   -- { items: [{variant_id, cantidad, nombre}], direccion: {...} }
  add column if not exists venta_estado  text check (venta_estado in ('pendiente','creando','creada','error')),
  add column if not exists venta_id      bigint,
  add column if not exists venta_numero  bigint,
  add column if not exists venta_detalle text;
-- Apagado: la venta se crea con un botón. Prendido: se crea sola cuando se carga la foto.
alter table configuracion add column if not exists llegadas_venta_auto boolean not null default false;
