// Leitura dos avisos (webhooks) que o WAHA manda a cada mensagem. Sem banco e sem rede: testável.
// Docs: https://waha.devlike.pro/docs/how-to/events/

export interface MensagemRecebida {
  /** id da mensagem no WhatsApp (para não processar duas vezes) */
  id: string;
  /** para onde responder, exatamente como o WAHA mandou (ex.: 5585999990000@c.us) */
  chatId: string;
  /** chave do lead no banco: só os dígitos quando o número é visível */
  telefone: string;
  texto: string;
}

interface WebhookWaha {
  event?: string;
  session?: string;
  payload?: {
    id?: string | { _serialized?: string };
    from?: string;
    fromMe?: boolean;
    body?: string;
    hasMedia?: boolean;
    type?: string;
  };
}

/**
 * Devolve a mensagem que o robô deve responder, ou null para ignorar:
 * mensagens do próprio número, de grupos, status, canais e as que não são texto.
 */
export function lerMensagemWaha(corpo: unknown, sessao = "default"): MensagemRecebida | null {
  const w = corpo as WebhookWaha;
  if (!w || w.event !== "message" || !w.payload) return null;
  if (w.session && w.session !== sessao) return null;
  const m = w.payload;
  if (m.fromMe) return null;

  const chatId = typeof m.from === "string" ? m.from : "";
  // Só conversas privadas: contato normal (@c.us) ou contato com número oculto (@lid).
  if (!/@(c\.us|lid)$/.test(chatId)) return null;

  const texto = typeof m.body === "string" ? m.body.trim() : "";
  if (m.hasMedia || !texto) return null;

  const id = typeof m.id === "string" ? m.id : (m.id?._serialized ?? "");
  if (!id) return null;

  const telefone = chatId.endsWith("@c.us") ? chatId.slice(0, -"@c.us".length) : chatId;
  return { id, chatId, telefone, texto };
}

/**
 * Resposta de GET /api/{sessao}/lids/{lid} → número do contato (só dígitos), ou null.
 * Ex.: {"lid":"129…@lid","pn":"5585999990000@c.us"} → "5585999990000"
 */
export function telefoneDaRespostaLid(resposta: unknown): string | null {
  const pn = (resposta as { pn?: unknown } | null)?.pn;
  if (typeof pn !== "string") return null;
  const digitos = pn.replace(/@.*$/, "");
  return /^\d{10,15}$/.test(digitos) ? digitos : null;
}
