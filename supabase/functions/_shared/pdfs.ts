// Rótulos en PDF guardados en el bucket privado "etiquetas"
import { db } from "./tiendanube.ts";

export const BUCKET = "etiquetas";

/** Los bytes de un PDF en base64, o null si no es un PDF de tamaño razonable. */
export function leerPdf(b64: unknown): Uint8Array | null {
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(String(b64 ?? "")), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  return bytes.length >= 100 && bytes.length <= 5_000_000 && String.fromCharCode(...bytes.subarray(0, 4)) === "%PDF" ? bytes : null;
}

export async function subirPdf(path: string, bytes: Uint8Array) {
  const { error } = await db().storage.from(BUCKET).upload(path, bytes as Uint8Array<ArrayBuffer>, { contentType: "application/pdf", upsert: true });
  if (error) throw error;
}

/** El PDF guardado en base64, o null si no está. */
export async function bajarPdf(path: string | null): Promise<string | null> {
  if (!path) return null;
  const { data } = await db().storage.from(BUCKET).download(path);
  if (!data) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
}
