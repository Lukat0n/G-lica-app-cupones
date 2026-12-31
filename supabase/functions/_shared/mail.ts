// Envío de mails y marco visual de GELICA. Lo usan cupones, envíos y llegadas.
import { env } from "./tiendanube.ts";

export const LOGO_BLANCO = "https://d1a9qnv764bsoo.cloudfront.net/stores/005/002/067/rte/logo-gelica-blanco.png";
export const CELESTE = "#3BB3DB", GRIS = "#5B7C8D", NEUTRO = "#F5F7F9", HIELO = "#EAF7FC", TINTA = "#1D2730";
export const LEXEND = "'Lexend',Arial,Helvetica,sans-serif";
export const ZALANDO = "'Zalando Sans',Arial,Helvetica,sans-serif";

/** Manda un mail desde hola@gelica.com.ar (Gmail) o Resend si está configurado. */
export async function mandarMail(to: string, asunto: string, html: string, texto: string) {
  if (env("RESEND_API_KEY", true)) {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env("EMAIL_FROM"), to: [to], reply_to: env("EMAIL_REPLY_TO", true) || undefined, subject: asunto, html,
      }),
    });
    if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
    return;
  }
  const { default: nodemailer } = await import("npm:nodemailer@6.9.16");
  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true,
    auth: { user: env("GMAIL_USER"), pass: env("GMAIL_APP_PASSWORD").replace(/\s/g, "") },
  });
  await transporter.sendMail({ from: env("EMAIL_FROM"), to, subject: asunto, html, text: texto });
}

/** Mail simple con la estética de la marca (para avisos que no son de saldo). */
export function marcoMail(etiqueta: string, titulo: string, parrafos: string[], web: string): string {
  const ps = parrafos.map((p) => `<p style="font-size:16px;line-height:1.55;color:${GRIS};margin:0 0 14px">${p}</p>`).join("");
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link href="https://fonts.googleapis.com/css2?family=Lexend:wght@600;700&family=Zalando+Sans:wght@400;600&display=swap" rel="stylesheet"></head>
<body style="margin:0;padding:0;background:${NEUTRO};font-family:${ZALANDO};color:${TINTA}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${NEUTRO};padding:24px 12px"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:16px;overflow:hidden">
  <tr><td align="center" style="background:${CELESTE};padding:28px 24px 22px">
    <img src="${LOGO_BLANCO}" alt="GELICA" width="190" style="display:block;width:190px;max-width:60%;height:auto;border:0;color:#FFFFFF;font-family:Arial,sans-serif;font-size:28px;font-weight:bold">
    <div style="font-family:${ZALANDO};color:#FFFFFF;font-size:14px;margin-top:8px">Alivio cuando más lo necesitás</div>
  </td></tr>
  <tr><td style="padding:32px 40px 18px">
    <span style="display:inline-block;background:${HIELO};color:${CELESTE};font-family:${LEXEND};font-weight:700;font-size:12px;letter-spacing:1.5px;padding:7px 14px;border-radius:999px">${etiqueta}</span>
    <h1 style="font-family:${LEXEND};font-weight:700;font-size:26px;line-height:1.25;color:${TINTA};margin:18px 0 14px">${titulo}</h1>
    ${ps}
  </td></tr>
  <tr><td align="center" style="border-top:1px solid #E6EBEF;padding:20px 24px 26px;font-size:13px;line-height:1.7;color:${GRIS}">
    <a href="mailto:hola@gelica.com.ar" style="color:${GRIS};text-decoration:none">hola@gelica.com.ar</a> · ${web} · <a href="https://www.instagram.com/gelica.ar" style="color:${GRIS};text-decoration:none">@gelica.ar</a>
  </td></tr>
</table></td></tr></table></body></html>`;
}
