// Robô do WhatsApp via WAHA (WhatsApp HTTP API). Só servidor.
// O WAHA roda num servidor próprio, conectado ao WhatsApp pelo QR code, e:
//  - chama POST /api/waha?token=... a cada mensagem recebida (webhook);
//  - recebe as respostas do robô em POST {WAHA_URL}/api/sendText.
import { createHmac, timingSafeEqual } from "node:crypto";

import { processarMensagem, textoAvisoEspecialista } from "./bot";
import { marcarMensagemNova, repo } from "./db.server";
import { lerMensagemWaha } from "./waha";

const env = (k: string) => process.env[k] ?? "";

function iguais(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * O webhook só é aceito com o token secreto na URL (WAHA_WEBHOOK_TOKEN).
 * Se WAHA_HMAC_KEY estiver configurada, a assinatura X-Webhook-Hmac (sha512) também é exigida.
 */
export function webhookAutorizado(
  token: string | null,
  corpo: string,
  hmac: string | null,
): boolean {
  const esperado = env("WAHA_WEBHOOK_TOKEN");
  if (!esperado || !token || !iguais(token, esperado)) return false;
  const chave = env("WAHA_HMAC_KEY");
  if (!chave) return true;
  if (!hmac) return false;
  const calculado = createHmac("sha512", chave).update(corpo, "utf8").digest("hex");
  return iguais(calculado, hmac.toLowerCase());
}

export async function enviarTexto(chatId: string, texto: string): Promise<boolean> {
  const base = env("WAHA_URL").replace(/\/+$/, "");
  if (!base) {
    console.error("[waha] WAHA_URL não configurada: resposta não enviada");
    return false;
  }
  try {
    const r = await fetch(`${base}/api/sendText`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Api-Key": env("WAHA_API_KEY") },
      body: JSON.stringify({ session: env("WAHA_SESSION") || "default", chatId, text: texto }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) {
      console.error(`[waha] O WAHA recusou o envio (${r.status}):`, (await r.text()).slice(0, 500));
      return false;
    }
    return true;
  } catch (e) {
    console.error("[waha] Falha de rede ao falar com o WAHA:", e);
    return false;
  }
}

/** Processa um aviso do WAHA. Erros ficam no log; o WAHA recebe 200 de qualquer jeito. */
export async function tratarWebhookWaha(corpo: unknown) {
  const m = lerMensagemWaha(corpo, env("WAHA_SESSION") || "default");
  if (!m) return;
  try {
    if (!(await marcarMensagemNova(m.id))) return; // aviso repetido

    const { resposta, leadFinalizado } = await processarMensagem(repo, m.telefone, m.texto);
    if (resposta) await enviarTexto(m.chatId, resposta);

    // Aviso no grupo da equipe (id do grupo termina em @g.us).
    const grupo = env("WAHA_GRUPO_AVISOS");
    if (leadFinalizado && grupo) await enviarTexto(grupo, textoAvisoEspecialista(leadFinalizado));
  } catch (e) {
    console.error("[waha] Erro ao processar mensagem:", e);
  }
}
