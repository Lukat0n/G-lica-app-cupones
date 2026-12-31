-- Reconocer una etiqueta suelta cuando también viene en el PDF del día, para reemplazarla y no duplicarla.
alter table etiquetas_sueltas add column if not exists claves jsonb;         -- por página: códigos que identifican el rótulo
alter table etiquetas_sueltas add column if not exists salio_sola boolean;   -- true: se agregó al PDF; false: ya venía en el PDF
