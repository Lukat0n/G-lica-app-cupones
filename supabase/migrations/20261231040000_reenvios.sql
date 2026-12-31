-- Reenvíos: venta de $0 que se crea en el momento, sin esperar que llegue nada
alter table llegadas drop constraint if exists llegadas_motivo_check;
alter table llegadas add constraint llegadas_motivo_check
  check (motivo in ('no_retirado','no_entregado','cambio','devolucion','reenvio','sin_definir'));
