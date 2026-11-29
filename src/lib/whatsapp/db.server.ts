// Banco do robô do WhatsApp (Supabase): atendimentos e mensagens já processadas. Só servidor.
import { getPool } from "../admin-db";
import type { Alteracoes, Atendimento, RepositorioAtendimentos } from "./bot";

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
export async function marcarMensagemNova(id: string): Promise<boolean> {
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

export const repo: RepositorioAtendimentos = {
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
