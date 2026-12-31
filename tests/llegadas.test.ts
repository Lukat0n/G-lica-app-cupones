// deno test -A tests/llegadas.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { apareceCodigo, cuerpoVenta, direccionDe, motivoDe, pistas, textoWhatsapp, validarEnvio } from "../supabase/functions/_shared/llegadas-logic.ts";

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

test("envío del cambio: valida producto, cantidad y dirección", () => {
  const ok = validarEnvio({ items: [{ variant_id: 11, cantidad: 2, nombre: "otro nombre" }], direccion: DIR }, V);
  assert.equal(ok.envio!.items[0].nombre, "Rodillera, Talle L"); // el nombre sale de la tienda, no de la pantalla
  assert.match(validarEnvio({ items: [], direccion: DIR }, V).error!, /Elegí/);
  assert.match(validarEnvio({ items: [{ variant_id: 99, cantidad: 1 }], direccion: DIR }, V).error!, /ya no está/);
  assert.match(validarEnvio({ items: [{ variant_id: 11, cantidad: 0 }], direccion: DIR }, V).error!, /cantidades/);
  assert.match(validarEnvio({ items: [{ variant_id: 11, cantidad: 1 }], direccion: { ...DIR, cp: "" } }, V).error!, /código postal/);
});

test("venta de $0: pagada, 100% de descuento, referencia al pedido original", () => {
  const { envio } = validarEnvio({ items: [{ variant_id: 11, cantidad: 1 }], direccion: { ...DIR, numero: "" } }, V);
  const c = cuerpoVenta(envio!, 37381, { nombre: "Laura María Pérez", email: "a@b.com", telefono: null });
  assert.deepEqual([c.contact_name, c.contact_lastname, c.payment_status, c.discount, c.discount_type], ["Laura María", "Pérez", "paid", "100", "percentage"]);
  assert.equal(c.note, "Cambio del pedido #37381");
  assert.equal(c.shipping.shipping_address.number, "S/N");
  assert.ok(!("contact_phone" in c));
  assert.equal(cuerpoVenta(envio!, 1, { nombre: "Laura", email: "a@b.com", telefono: "+549" }).contact_lastname, "-");
  assert.equal(direccionDe({ address: "Falsa", zipcode: "3100" }).cp, "3100");
});
