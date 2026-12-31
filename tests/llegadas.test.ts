// deno test -A tests/llegadas.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { apareceCodigo, cuerpoVenta, direccionDe, metodosPara, motivoDe, pistas, textoWhatsapp, validarEnvio } from "../supabase/functions/_shared/llegadas-logic.ts";

const U = 38360;

test("código de barras del correo", () => {
  assert.deepEqual(pistas("", ["1978107L42312A2101"], U).codigos, ["1978107L42312A2101"]);
  assert.deepEqual(pistas("Seguimiento: 1978 107L 4231 2A21 01", [], U).codigos, ["1978107L42312A2101"]);
});

test("número al lado de # o pedido es seguro; suelto, no", () => {
  assert.deepEqual(pistas("Pedido #37381\nCP 1678", [], U).numeros, [{ n: 37381, segura: true }]);
  assert.deepEqual(pistas("ORDEN N° 37381", [], U).numeros, [{ n: 37381, segura: true }]);
  assert.deepEqual(pistas("37381", [], U).numeros, [{ n: 37381, segura: false }]);
  assert.deepEqual(pistas("", ["37381"], U).numeros, [{ n: 37381, segura: true }]);
});

test("no confunde teléfonos, DNI, precios, fechas ni códigos postales", () => {
  assert.deepEqual(pistas("DNI 30111222 Tel 11 5555-37381 $37.381,00 CP 3103 28/12/2026 1165432109", [], U).numeros, []);
});

test("motivo según lo que dijo el correo", () => {
  assert.equal(motivoDe({ estado: "devuelto", en_sucursal_desde: "2026-12-14T11:03:00" }), "no_retirado");
  assert.equal(motivoDe({ estado: "devuelto", en_sucursal_desde: null }), "no_entregado");
  assert.equal(motivoDe({ estado: "entregado" }), "sin_definir");
  assert.equal(motivoDe(null), "sin_definir");
});

test("mensaje de WhatsApp con nombre de pila", () => {
  assert.match(textoWhatsapp("cambio", "Laura Pérez", 100), /^Hola Laura, .*#100 para el cambio/);
  assert.match(textoWhatsapp("sin_definir", null, 100), /^Hola, te escribimos/);
});

test("etiqueta de un cambio esperado, de cualquier correo", () => {
  assert.ok(apareceCodigo("0005-0001 2345ab", "", ["000500012345AB"]));
  assert.ok(apareceCodigo("000500012345AB", "Envío 0005 0001 2345 AB\nCórdoba", []));
  assert.ok(!apareceCodigo("000500012345AB", "", ["000500099999ZZ"]));
  assert.ok(!apareceCodigo("", "cualquier cosa", ["123"]));
  assert.ok(!apareceCodigo("1234", "1234", ["1234"])); // muy corto para confiar
});

test("mensaje para un cambio que todavía no llegó", () => {
  assert.match(textoWhatsapp("cambio", "Laura", 100, true), /Por el cambio de tu pedido #100: ¿ya pudiste despachar/);
});

const V = new Map([[11, "Rodillera, Talle L"]]);
const DIR = { calle: "Falsa", numero: "123", piso: "", localidad: "", ciudad: "Paraná", provincia: "Entre Ríos", cp: "3100" };

const M = metodosPara({});

test("envío: valida producto, cantidad, dirección y método", () => {
  const ok = validarEnvio({ items: [{ variant_id: 11, cantidad: 2, nombre: "otro nombre" }], direccion: DIR, metodo: "clasico" }, V, M);
  assert.equal(ok.envio!.items[0].nombre, "Rodillera, Talle L"); // el nombre sale de la tienda, no de la pantalla
  const con = (x: object) => validarEnvio({ items: [{ variant_id: 11, cantidad: 1 }], direccion: DIR, metodo: "clasico", ...x }, V, M).error!;
  assert.match(con({ items: [] }), /Elegí qué/);
  assert.match(con({ items: [{ variant_id: 99, cantidad: 1 }] }), /ya no está/);
  assert.match(con({ items: [{ variant_id: 11, cantidad: 0 }] }), /cantidades/);
  assert.match(con({ direccion: { ...DIR, cp: "" } }), /código postal/);
  assert.match(con({ metodo: "otro" }), /cómo se envía/);
});

test("métodos: primero el que eligió el cliente, solo si era a domicilio", () => {
  const cabify = { shipping: "api_4219150", shipping_option: "Cabify Logistics - Entrega en menos de 24H", shipping_option_code: "42e7", shipping_carrier_name: "Cabify Logistics", shipping_pickup_type: "ship" };
  assert.deepEqual(metodosPara(cabify).map((m) => m.id), ["original", "clasico", "expreso"]);
  assert.equal(metodosPara(cabify)[0].shipping_carrier_name, "Cabify Logistics");
  const clasico = { shipping: "api_3603194", shipping_option: "Envío Nube - Correo Argentino Clásico a domicilio - Llega entre el lunes y el jueves", shipping_option_code: "ne-correo-arg-clasico-domicilio", shipping_pickup_type: "ship" };
  assert.deepEqual(metodosPara(clasico).map((m) => m.id), ["original", "expreso"]); // sin repetir
  assert.equal(metodosPara(clasico)[0].shipping_option, "Envío Nube - Correo Argentino Clásico a domicilio");
  assert.deepEqual(metodosPara({ ...clasico, shipping_pickup_type: "pickup" }).map((m) => m.id), ["clasico", "expreso"]);
});

test("venta de $0: igual a una venta normal de Envío Nube, pagada y sin mails", () => {
  const { envio } = validarEnvio({ items: [{ variant_id: 11, cantidad: 1 }], direccion: DIR, metodo: "clasico" }, V, M);
  const c = cuerpoVenta(envio!, 37381, "reenvio", { nombre: "Laura María Pérez", email: "a@b.com", telefono: null }, "Local cerrado");
  assert.deepEqual([c.payment_status, c.products[0].price, c.shipping_cost_customer], ["paid", "0.00", 0]);
  assert.deepEqual([c.shipping, c.shipping_option_code, c.shipping_carrier_name, c.shipping_pickup_type], ["api_3603194", "ne-correo-arg-clasico-domicilio", "Envío Nube", "ship"]);
  assert.deepEqual([c.send_confirmation_email, c.send_fulfillment_email], [false, false]);
  assert.deepEqual([c.shipping_address.first_name, c.shipping_address.last_name], ["Laura María", "Pérez"]);
  assert.equal(c.note, "REENVÍO del pedido #37381. Local cerrado");
  assert.equal(cuerpoVenta(envio!, 1, "cambio", { nombre: "Laura", email: "a@b.com", telefono: "+549" }).note, "CAMBIO del pedido #1");
  assert.equal(direccionDe({ address: "Falsa", zipcode: "3100" }).cp, "3100");
});
