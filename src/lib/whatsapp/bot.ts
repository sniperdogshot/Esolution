import { SITE } from "../constants";

// Conversa do robô do WhatsApp (porta fiel do antigo robô em Python, que está no histórico do Git).
// Não fala com banco nem com a Meta diretamente: recebe um "repositório" e devolve a resposta.
// Assim dá para testar a conversa inteira sem servidor.

export type Etapa =
  "inicio" | "conta" | "aumento_consumo" | "equipamento" | "cidade" | "finalizado" | "encerrado";

export interface Atendimento {
  id: number;
  telefone: string;
  valor_conta: number | null;
  aumento_consumo: string | null;
  equipamento: string | null;
  cidade: string | null;
  etapa: Etapa | string;
  atualizado_em: Date | null;
}

export type Alteracoes = Partial<
  Pick<Atendimento, "valor_conta" | "aumento_consumo" | "equipamento" | "cidade" | "etapa">
>;

export interface RepositorioAtendimentos {
  buscar(telefone: string): Promise<Atendimento | null>;
  /** Cria o atendimento; se outro processo criou ao mesmo tempo, devolve false. */
  criar(telefone: string): Promise<boolean>;
  atualizar(id: number, alteracoes: Alteracoes): Promise<void>;
}

/** Depois desse prazo, um lead já atendido que volta a escrever recomeça o fluxo. */
export const DIAS_PARA_REINICIAR = 30;

export const SAUDACAO =
  "Esolution Engenharia\n\n" +
  "Olá, tudo bem? 👋 " +
  "Aqui é a Esolution Engenharia ☀️\n\n" +
  "Recebemos sua solicitação de orçamento " +
  "de energia solar.\n\n" +
  "Qual é o valor médio da sua conta de luz?";

const MSG = {
  valorInvalido:
    "Não consegui identificar o valor da sua conta. 😊\n\n" +
    "Pode me informar aproximadamente quanto você paga por mês?\n\n" +
    "Exemplo: R$ 500",
  perguntaAumento:
    "Entendi! 👍\n\n" +
    "Você tem intenção de aumentar o consumo de energia?\n\n" +
    "Responda *sim* ou *não*.",
  repetirAumento:
    "Só preciso confirmar uma informação. 😊\n\n" +
    "Você tem intenção de aumentar o consumo de energia?\n\n" +
    "Responda *sim* ou *não*.",
  perguntaEquipamento:
    "Perfeito! 👍\n\n" +
    "O que você pretende instalar ou adicionar ao seu consumo?\n\n" +
    "Por exemplo: piscina, ar-condicionado, carregador de carro elétrico, etc.",
  perguntaCidadeSemAumento: "Certo! 👍\n\nMe confirma, qual é a cidade da instalação?",
  perguntaCidade: "Entendi! 👍\n\nAgora me confirma, qual é a cidade da instalação?",
  finalizado:
    "Perfeito! ☀️\n\n" +
    "Obrigado pelas informações.\n\n" +
    "Vou passar para o especialista responsável. Ele vai te chamar " +
    "aqui no WhatsApp, pelo número dele, para combinar a visita técnica, tá?",
  jaRegistrado:
    "Seu atendimento já foi registrado. ☀️\n\n" +
    "O especialista responsável dará continuidade ao seu atendimento.",
  continuar: "Olá! 👋\n\nVamos continuar seu atendimento.",
};

/** Lê um valor em reais de textos como "R$ 1.200,50", "450.50" ou "500 reais". */
export function extrairValor(mensagem: string): number | null {
  const encontrado = mensagem.match(/\d[\d.,]*/);
  if (!encontrado) return null;
  let numero = encontrado[0].replace(/[.,]+$/, "");

  if (numero.includes(".") && numero.includes(",")) {
    // O separador que aparece por último é o decimal
    numero =
      numero.lastIndexOf(",") > numero.lastIndexOf(".")
        ? numero.replace(/\./g, "").replace(",", ".")
        : numero.replace(/,/g, "");
  } else if (numero.includes(".") || numero.includes(",")) {
    const separador = numero.includes(",") ? "," : ".";
    const partes = numero.split(separador);
    // "1.200" é milhar; "450.50" e "450,5" são decimais
    numero =
      partes.length > 2 || (partes.at(-1) ?? "").length === 3 ? partes.join("") : partes.join(".");
  }

  const valor = Number(numero);
  if (!Number.isFinite(valor) || valor <= 0 || valor > 9_999_999) return null;
  return Math.round(valor * 100) / 100;
}

export function atendimentoExpirou(a: Pick<Atendimento, "atualizado_em">, agora = new Date()) {
  if (!a.atualizado_em) return false;
  return agora.getTime() - a.atualizado_em.getTime() > DIAS_PARA_REINICIAR * 864e5;
}

const SIM = ["sim", "s", "quero", "pretendo", "claro"];
const NAO = ["não", "nao", "n"];

export interface Resultado {
  /** null = o robô fica em silêncio (o especialista já assumiu). */
  resposta: string | null;
  /** Preenchido quando o lead acabou de responder tudo. */
  leadFinalizado: Atendimento | null;
}

export async function processarMensagem(
  repo: RepositorioAtendimentos,
  telefone: string,
  texto: string,
  agora = new Date(),
): Promise<Resultado> {
  const mensagem = texto.trim();
  const a = await repo.buscar(telefone);
  const responder = (resposta: string | null): Resultado => ({ resposta, leadFinalizado: null });

  // Primeiro contato
  if (!a) {
    const criou = await repo.criar(telefone);
    // Se duas mensagens chegaram juntas, só a primeira manda a saudação.
    return responder(criou ? SAUDACAO : null);
  }

  switch (a.etapa) {
    case "conta": {
      const valor = extrairValor(mensagem);
      if (valor === null) return responder(MSG.valorInvalido);
      await repo.atualizar(a.id, { valor_conta: valor, etapa: "aumento_consumo" });
      return responder(MSG.perguntaAumento);
    }

    case "aumento_consumo": {
      const resposta = mensagem.toLowerCase().replace(/^[ .!?,]+|[ .!?,]+$/g, "");
      const primeira = (resposta.split(/\s+/)[0] ?? "").replace(/^[.!?,]+|[.!?,]+$/g, "");
      if (resposta === "com certeza" || SIM.includes(primeira)) {
        await repo.atualizar(a.id, { aumento_consumo: "sim", etapa: "equipamento" });
        return responder(MSG.perguntaEquipamento);
      }
      if (NAO.includes(primeira)) {
        await repo.atualizar(a.id, { aumento_consumo: "não", etapa: "cidade" });
        return responder(MSG.perguntaCidadeSemAumento);
      }
      return responder(MSG.repetirAumento);
    }

    case "equipamento":
      await repo.atualizar(a.id, { equipamento: mensagem, etapa: "cidade" });
      return responder(MSG.perguntaCidade);

    case "cidade": {
      const cidade = mensagem.slice(0, 100);
      await repo.atualizar(a.id, { cidade, etapa: "finalizado" });
      return { resposta: MSG.finalizado, leadFinalizado: { ...a, cidade, etapa: "finalizado" } };
    }

    case "finalizado":
    case "encerrado": {
      // Cliente antigo voltando depois de muito tempo: recomeça
      if (atendimentoExpirou(a, agora)) {
        await repo.atualizar(a.id, {
          valor_conta: null,
          aumento_consumo: null,
          equipamento: null,
          cidade: null,
          etapa: "conta",
        });
        return responder(SAUDACAO);
      }
      // Avisa uma vez e depois fica em silêncio, para não atrapalhar o especialista
      if (a.etapa === "finalizado") {
        await repo.atualizar(a.id, { etapa: "encerrado" });
        return responder(MSG.jaRegistrado);
      }
      return responder(null);
    }

    default:
      return responder(MSG.continuar);
  }
}

/** Texto que já vem escrito quando o especialista abre a conversa pelo link do aviso. */
export const MENSAGEM_ESPECIALISTA =
  "Olá! Aqui é da Esolution Engenharia ☀️ Recebi seu pedido de orçamento de energia solar " +
  "pelo nosso WhatsApp e vou dar continuidade ao seu atendimento.";

/** Texto do aviso para o especialista quando um lead termina. */
export function textoAvisoEspecialista(a: Atendimento): string {
  let aumento = a.aumento_consumo || "-";
  if (a.equipamento) aumento += ` (${a.equipamento})`;
  const conta =
    a.valor_conta === null
      ? "-"
      : `R$ ${a.valor_conta.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`;
  // Alguns contatos chegam sem o número visível (identificador "@lid" do WhatsApp).
  const temNumero = /^\d+$/.test(a.telefone);
  return (
    "Novo lead pelo WhatsApp ☀️\n\n" +
    (temNumero
      ? `Telefone: +${a.telefone}\n`
      : "Telefone: (não visível; veja a conversa no celular)\n") +
    `Conta de luz: ${conta}\n` +
    `Vai aumentar o consumo: ${aumento}\n` +
    `Cidade: ${a.cidade ?? "-"}` +
    (temNumero ? `\n\nResponder pelo seu WhatsApp: ${SITE}/atender/${a.telefone}` : "")
  );
}
