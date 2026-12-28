// WhatsApp propio: API oficial de WhatsApp Business (Meta Cloud API).
// Los mensajes que inicia la tienda tienen que usar plantillas aprobadas por Meta.
// Secrets en Supabase: WA_TOKEN (token permanente) y WA_PHONE_ID (ID del número).
import { env } from "./tiendanube.ts";

export const PLANTILLAS = {
  saldo: () => env("WA_TPL_SALDO", true) || "gelica_saldo",
  recordatorio: () => env("WA_TPL_RECORDATORIO", true) || "gelica_saldo_recordatorio",
  juntosCliente: () => env("WA_TPL_JUNTOS_CLIENTE", true) || "gelica_envio_junto",
  juntosArmado: () => env("WA_TPL_JUNTOS_ARMADO", true) || "gelica_armar_junto",
};

// Avisos de envío: los textos están en docs/plantillas-whatsapp-envios.md
export const PLANTILLAS_ENVIO = {
  visita_fallida: "gelica_envio_visita_fallida",
  en_sucursal: "gelica_envio_en_sucursal",
  quedan_dias: "gelica_envio_quedan_dias",
  ultimo_dia: "gelica_envio_ultimo_dia",
};

export const waConfigurado = () => !!env("WA_TOKEN", true) && !!env("WA_PHONE_ID", true);

// Las variables de plantilla no aceptan saltos de línea ni muchos espacios seguidos, y no pueden ir vacías.
const limpiar = (s: string) => String(s ?? "").replace(/[\r\n\t]+/g, " · ").replace(/ {2,}/g, " ").trim() || "-";

/** `boton`: parte variable del link del botón, si la plantilla tiene uno. */
export async function waPlantilla(telefono: string, plantilla: string, params: string[], boton?: string) {
  if (!waConfigurado()) throw new Error("WhatsApp no configurado (faltan WA_TOKEN / WA_PHONE_ID)");
  const r = await fetch(`https://graph.facebook.com/v21.0/${env("WA_PHONE_ID")}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env("WA_TOKEN")}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: String(telefono).replace(/\D/g, ""),
      type: "template",
      template: {
        name: plantilla,
        language: { code: env("WA_LANG", true) || "es_AR" },
        components: [
          ...(params.length ? [{ type: "body", parameters: params.map((p) => ({ type: "text", text: limpiar(p) })) }] : []),
          ...(boton ? [{ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: boton }] }] : []),
        ],
      },
    }),
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(`WhatsApp ${r.status}: ${txt}`);
  return JSON.parse(txt);
}
