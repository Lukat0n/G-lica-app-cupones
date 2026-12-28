# Plantillas de WhatsApp para los avisos de envío

Cargar en Meta (WhatsApp Manager → Plantillas) con **categoría Utilidad** e **idioma Español (ARG)**.
Los nombres tienen que ser exactos. Las cuatro llevan:

- **Pie:** `Mensaje automático. No respondas a este mensaje.`
- **Botón** (Visitar sitio web, URL dinámica): `Ver seguimiento` → `https://www.correoargentino.com.ar/formularios/e-commerce?id={{1}}`

## 1. `gelica_envio_visita_fallida`

```
Hola {{1}}, Correo Argentino nos informó que pasó a entregar tu pedido #{{2}} de GELICA y no pudo entregarlo.

El correo puede volver a pasar o dejarlo en una sucursal cercana. Si queda para retirar, te avisamos por acá.

Desde GELICA vemos lo mismo que te muestra el seguimiento. Si tenés dudas sobre la visita, con tu código {{3}} llamá a Correo Argentino al 0810-777-7787.
```
Ejemplos: Laura · 37381 · 0001978ABC

## 2. `gelica_envio_en_sucursal`

```
Hola {{1}}, tu pedido #{{2}} de GELICA ya está para retirar en Correo Argentino.

*Dónde:* {{3}}
*Hasta cuándo:* {{4}}. Después, el correo lo devuelve.
*Qué llevar:* tu DNI. Si va otra persona, necesita una autorización tuya y los dos DNI.

Por consultas, con tu código {{5}} llamá a Correo Argentino al 0810-777-7787.
```
Ejemplos: Laura · 37381 · Caseros, San Martín 100, Caseros (lunes a viernes de 9 a 18) · martes 5 de enero · 0001978ABC

## 3. `gelica_envio_quedan_dias`

```
Hola {{1}}, te quedan {{2}} días hábiles para retirar tu pedido #{{3}} de GELICA.

*Dónde:* {{4}}
*Último día:* {{5}}. Después, el correo lo devuelve.

Llevá tu DNI. Si ya lo retiraste, ignorá este mensaje. Por consultas, con tu código {{6}} llamá a Correo Argentino al 0810-777-7787.
```
Ejemplos: Laura · 3 · 37381 · Caseros, San Martín 100, Caseros · martes 5 de enero · 0001978ABC

## 4. `gelica_envio_ultimo_dia`

```
Hola {{1}}, hoy es el último día para retirar tu pedido #{{2}} de GELICA.

*Dónde:* {{3}}

Si no lo retirás hoy, el correo lo devuelve. Llevá tu DNI. Si ya lo retiraste, ignorá este mensaje. Por consultas, con tu código {{4}} llamá a Correo Argentino al 0810-777-7787.
```
Ejemplos: Laura · 37381 · Caseros, San Martín 100, Caseros · 0001978ABC

## Para prenderlos

1. Conectar el número en Meta y cargar en Supabase los secrets `WA_TOKEN` y `WA_PHONE_ID`.
2. Esperar que Meta apruebe las cuatro plantillas.
3. Supabase → Table Editor → `configuracion` → `envios_whatsapp` = `true`.
