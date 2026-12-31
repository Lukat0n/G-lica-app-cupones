// deno test -A tests/llegadas.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { apareceCodigo, motivoDe, pistas, textoWhatsapp } from "../supabase/functions/_shared/llegadas-logic.ts";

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
