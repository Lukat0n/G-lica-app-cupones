-- Correr UNA vez en el SQL Editor de Supabase, después de deployar las funciones.
-- Reemplazá TU-PROYECTO y TU_CRON_SECRET (el mismo valor que pusiste en los secrets).
-- 13:00 UTC = 10:00 de Argentina: los recordatorios llegan a media mañana.

select cron.schedule(
  'gelica-recordatorios',
  '0 13 * * *',
  $$
  select net.http_post(
    url     := 'https://TU-PROYECTO.supabase.co/functions/v1/recordatorios',
    headers := '{"Content-Type":"application/json","x-cron-secret":"TU_CRON_SECRET"}'::jsonb,
    body    := '{}'::jsonb
  );
  $$
);

-- Para ver si corrió:  select * from cron.job_run_details order by start_time desc limit 5;
-- Para cambiar el horario: select cron.unschedule('gelica-recordatorios'); y volver a crearlo.

-- Avisos de envío: cada hora de 9 a 20 h, y el mail al equipo a las 8:30 (la función saltea fines de semana y feriados)
select cron.schedule('gelica-envios-revisar', '7 12-23 * * *', $$
  select net.http_post(
    url := 'https://TU-PROYECTO.supabase.co/functions/v1/envios/revisar',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',(select valor from public.secretos_internos where nombre = 'cron')),
    body := '{}'::jsonb, timeout_milliseconds := 140000);
$$);
select cron.schedule('gelica-envios-resumen', '30 11 * * *', $$
  select net.http_post(
    url := 'https://TU-PROYECTO.supabase.co/functions/v1/envios/resumen',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',(select valor from public.secretos_internos where nombre = 'cron')),
    body := '{}'::jsonb, timeout_milliseconds := 140000);
$$);
