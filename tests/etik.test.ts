// deno test -A tests/etik.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { avisoPrioridad, validarClaves, validarContenido } from "../supabase/functions/_shared/etik-logic.ts";
import { leerPdf } from "../supabase/functions/_shared/pdfs.ts";

test("contenido de una etiqueta suelta", () => {
  assert.deepEqual(validarContenido({ "Rodillera L": 1, " Rodillera L ": 2, "Codera S/M": "1" }).contenido, { "Rodillera L": 3, "Codera S/M": 1 });
  for (const mal of [null, {}, [], { "": 1 }, { X: 0 }, { X: 1.5 }, { X: 501 }]) assert.ok(validarContenido(mal).error, JSON.stringify(mal));
});

test("prioridad: avisa si está cancelado o despachado", () => {
  assert.equal(avisoPrioridad({ status: "open", shipping_status: "unpacked" }), null);
  assert.match(avisoPrioridad({ status: "cancelled" })!, /cancelado/);
  assert.match(avisoPrioridad({ status: "open", shipping_status: "delivered" })!, /despachado/);
});

test("solo acepta PDF", () => {
  assert.equal(leerPdf(btoa("%PDF-1.7" + " ".repeat(200)))?.length, 208);
  assert.equal(leerPdf(btoa("hola".repeat(100))), null);
  assert.equal(leerPdf("%%%"), null);
});

test("claves de una etiqueta, por página", () => {
  assert.deepEqual(validarClaves([["EM22001", 5, "x".repeat(65)], "no"]), [["EM22001"], []]);
  for (const mal of [null, [], "EM1", {}]) assert.equal(validarClaves(mal), null);
});
