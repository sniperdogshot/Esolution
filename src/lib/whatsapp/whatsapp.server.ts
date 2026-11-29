// Parte do robô que roda só no servidor: banco (Supabase) e API do WhatsApp (Meta).
import { createHmac, timingSafeEqual } from "node:crypto";

import { getPool } from "../admin-db";
import {
  processarMensagem,
  textoAvisoEspecialista,
  type Alteracoes,
  type Atendimento,
  type RepositorioAtendimentos,
} from "./bot";

const env = (k: string) => process.env[k] ?? "";
// Hora atual em UTC sem fuso, igual ao que o robô antigo (Python) gravava.
const AGORA_UTC = "(now() at time zone 'utc')";

// ============================================
// BANCO
// ============================================

let tabelasProntas: Promise<void> | null = null;

/** Cria (uma vez por instância) a tabela que evita processar a mesma mensagem duas vezes. */
function garantirTabelas(): Promise<void> {
  tabelasProntas ??= getPool()
    .query(
      `CREATE TABLE IF NOT EXISTS whatsapp_mensagens (
         id TEXT PRIMARY KEY,
         recebida_em TIMESTAMP NOT NULL DEFAULT ${AGORA_UTC}
       );
       ALTER TABLE whatsapp_mensagens ENABLE ROW LEVEL SECURITY;`,
    )
    .then(() => undefined)
    .catch((e) => {
      tabelasProntas = null;
      throw e;
    });
  return tabelasProntas;
}

/** true se a mensagem é nova; false se a Meta já tinha mandado (reenvio). */
async function marcarMensagemNova(id: string): Promise<boolean> {
  await garantirTabelas();
  const r = await getPool().query(
    "INSERT INTO whatsapp_mensagens (id) VALUES ($1) ON CONFLICT (id) DO NOTHING RETURNING id",
    [id],
  );
  // Limpeza de vez em quando: a Meta só reenvia nas primeiras horas.
  if (Math.random() < 0.02) {
    void getPool()
      .query(`DELETE FROM whatsapp_mensagens WHERE recebida_em < ${AGORA_UTC} - interval '7 days'`)
      .catch(() => {});
  }
  return (r.rowCount ?? 0) > 0;
}

const repo: RepositorioAtendimentos = {
  async buscar(telefone) {
    const r = await getPool().query(
      `SELECT id, telefone, valor_conta, aumento_consumo, equipamento, cidade, etapa, atualizado_em
         FROM atendimentos WHERE telefone = $1`,
      [telefone],
    );
    const a = r.rows[0];
    if (!a) return null;
    return {
      ...a,
      valor_conta: a.valor_conta === null ? null : Number(a.valor_conta),
    } as Atendimento;
  },

  async criar(telefone) {
    const r = await getPool().query(
      `INSERT INTO atendimentos (telefone, etapa, criado_em, atualizado_em)
       VALUES ($1, 'conta', ${AGORA_UTC}, ${AGORA_UTC})
       ON CONFLICT (telefone) DO NOTHING RETURNING id`,
      [telefone],
    );
    return (r.rowCount ?? 0) > 0;
  },

  async atualizar(id, alteracoes: Alteracoes) {
    const campos = Object.keys(alteracoes) as (keyof Alteracoes)[];
    if (campos.length === 0) return;
    const sets = campos.map((c, i) => `${c} = $${i + 2}`);
    await getPool().query(
      `UPDATE atendimentos SET ${sets.join(", ")}, atualizado_em = ${AGORA_UTC} WHERE id = $1`,
      [id, ...campos.map((c) => alteracoes[c])],
    );
  },
};

// ============================================
// META / WHATSAPP
// ============================================

/** Confere o cabeçalho X-Hub-Signature-256 com a "Chave secreta do app". */
export function assinaturaValida(corpo: string, assinatura: string | null): boolean {
  const segredo = env("APP_SECRET");
  if (!segredo || !assinatura) return false;
  const esperada = "sha256=" + createHmac("sha256", segredo).update(corpo, "utf8").digest("hex");
  const a = Buffer.from(esperada);
  const b = Buffer.from(assinatura);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Verificação do webhook (quando se cadastra a URL no painel da Meta). */
export function verificarWebhook(params: URLSearchParams): string | null {
  const token = params.get("hub.verify_token") ?? "";
  const esperado = env("VERIFY_TOKEN");
  if (params.get("hub.mode") !== "subscribe" || !esperado || !token) return null;
  const a = Buffer.from(token);
  const b = Buffer.from(esperado);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return params.get("hub.challenge") ?? "";
}

async function enviarMensagem(telefone: string, texto: string): Promise<boolean> {
  const token = env("WHATSAPP_TOKEN");
  const phoneId = env("PHONE_NUMBER_ID");
  if (!token || !phoneId) {
    console.error(
      "[whatsapp] WHATSAPP_TOKEN ou PHONE_NUMBER_ID não configurados: resposta não enviada",
    );
    return false;
  }
  const versao = env("GRAPH_API_VERSION") || "v23.0";
  // WHATSAPP_API_URL só serve para testes locais (apontar para uma API falsa).
  const base = env("WHATSAPP_API_URL") || "https://graph.facebook.com";
  try {
    const r = await fetch(`${base}/${versao}/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: telefone,
        type: "text",
        text: { body: texto },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) {
      console.error(
        `[whatsapp] A Meta recusou o envio (${r.status}):`,
        (await r.text()).slice(0, 500),
      );
      return false;
    }
    return true;
  } catch (e) {
    console.error("[whatsapp] Falha de rede ao enviar:", e);
    return false;
  }
}

interface MensagemMeta {
  id?: string;
  from?: string;
  type?: string;
  text?: { body?: string };
}

async function tratarMensagem(m: MensagemMeta) {
  if (!m.id || !m.from) return;
  if (!(await marcarMensagemNova(m.id))) return; // reenvio da Meta

  if (m.type !== "text" || !m.text?.body) {
    console.info("[whatsapp] Mensagem ignorada, tipo não suportado:", m.type);
    return;
  }

  const { resposta, leadFinalizado } = await processarMensagem(repo, m.from, m.text.body);
  if (resposta) await enviarMensagem(m.from, resposta);

  // Aviso no WhatsApp do especialista. A Meta só entrega se ele tiver falado com o número
  // do robô nas últimas 24h; de qualquer forma o lead aparece no painel (/admin/leads).
  const aviso = env("NOTIFY_PHONE");
  if (leadFinalizado && aviso) await enviarMensagem(aviso, textoAvisoEspecialista(leadFinalizado));
}

/** Processa o corpo do webhook. Erros de uma mensagem não impedem as outras. */
export async function tratarWebhook(corpo: unknown) {
  const entradas = (
    corpo as { entry?: { changes?: { value?: { messages?: MensagemMeta[] } }[] }[] }
  )?.entry;
  for (const entry of entradas ?? []) {
    for (const change of entry.changes ?? []) {
      for (const m of change.value?.messages ?? []) {
        try {
          await tratarMensagem(m);
        } catch (e) {
          console.error("[whatsapp] Erro ao processar mensagem:", e);
        }
      }
    }
  }
}
