import { describe, expect, it } from "vitest";

import {
  extrairValor,
  processarMensagem,
  SAUDACAO,
  textoAvisoEspecialista,
  type Alteracoes,
  type Atendimento,
  type RepositorioAtendimentos,
} from "./bot";

/** Banco em memória com o mesmo contrato do repositório real. */
function repoMemoria(inicial: Atendimento[] = []) {
  const dados = new Map(inicial.map((a) => [a.telefone, { ...a }]));
  let proximoId = inicial.length + 1;
  const repo: RepositorioAtendimentos = {
    async buscar(tel) {
      const a = dados.get(tel);
      return a ? { ...a } : null;
    },
    async criar(tel) {
      if (dados.has(tel)) return false;
      dados.set(tel, {
        id: proximoId++,
        telefone: tel,
        valor_conta: null,
        aumento_consumo: null,
        equipamento: null,
        cidade: null,
        etapa: "conta",
        atualizado_em: new Date(),
      });
      return true;
    },
    async atualizar(id, alt: Alteracoes) {
      for (const a of dados.values())
        if (a.id === id) Object.assign(a, alt, { atualizado_em: new Date() });
    },
  };
  return { repo, dados };
}

const TEL = "5585999990000";

describe("extrairValor", () => {
  it.each([
    ["500", 500],
    ["R$ 500", 500],
    ["500 reais", 500],
    ["450.50", 450.5],
    ["450,50", 450.5],
    ["450,5", 450.5],
    ["1.200", 1200],
    ["1.200,50", 1200.5],
    ["1,200.50", 1200.5],
    ["pago uns 380 por mês", 380],
    ["R$ 1.234.567", 1234567],
  ])("lê %s como %s", (texto, esperado) => {
    expect(extrairValor(texto)).toBe(esperado);
  });

  it.each(["", "não sei", "0", "R$ 0,00", "99999999"])("recusa %s", (texto) => {
    expect(extrairValor(texto)).toBeNull();
  });
});

describe("conversa do robô", () => {
  it("faz a conversa completa de quem vai aumentar o consumo", async () => {
    const { repo, dados } = repoMemoria();
    const r1 = await processarMensagem(repo, TEL, "Oi, quero orçamento");
    expect(r1.resposta).toBe(SAUDACAO);

    const r2 = await processarMensagem(repo, TEL, "acho que uns R$ 450,00");
    expect(r2.resposta).toContain("aumentar o consumo");

    const r3 = await processarMensagem(repo, TEL, "Sim!");
    expect(r3.resposta).toContain("O que você pretende instalar");

    const r4 = await processarMensagem(repo, TEL, "Ar-condicionado 12000 BTUs");
    expect(r4.resposta).toContain("cidade da instalação");

    const r5 = await processarMensagem(repo, TEL, "Eusébio");
    expect(r5.resposta).toContain("especialista responsável");
    expect(r5.leadFinalizado).not.toBeNull();

    const lead = dados.get(TEL)!;
    expect(lead).toMatchObject({
      valor_conta: 450,
      aumento_consumo: "sim",
      equipamento: "Ar-condicionado 12000 BTUs",
      cidade: "Eusébio",
      etapa: "finalizado",
    });
    expect(textoAvisoEspecialista(r5.leadFinalizado!)).toContain("R$ 450,00");
  });

  it("pula a pergunta do equipamento para quem responde não", async () => {
    const { repo, dados } = repoMemoria();
    await processarMensagem(repo, TEL, "oi");
    await processarMensagem(repo, TEL, "300");
    const r = await processarMensagem(repo, TEL, "não.");
    expect(r.resposta).toContain("Me confirma, qual é a cidade");
    expect(dados.get(TEL)!.etapa).toBe("cidade");
    expect(dados.get(TEL)!.aumento_consumo).toBe("não");
  });

  it("pede de novo quando não entende o valor ou o sim/não", async () => {
    const { repo } = repoMemoria();
    await processarMensagem(repo, TEL, "oi");
    expect((await processarMensagem(repo, TEL, "não sei")).resposta).toContain(
      "Não consegui identificar",
    );
    await processarMensagem(repo, TEL, "500");
    expect((await processarMensagem(repo, TEL, "talvez")).resposta).toContain(
      "Só preciso confirmar",
    );
  });

  it("depois de finalizar, avisa uma vez e fica em silêncio", async () => {
    const { repo } = repoMemoria([
      {
        id: 1,
        telefone: TEL,
        valor_conta: 400,
        aumento_consumo: "não",
        equipamento: null,
        cidade: "Fortaleza",
        etapa: "finalizado",
        atualizado_em: new Date(),
      },
    ]);
    expect((await processarMensagem(repo, TEL, "oi?")).resposta).toContain("já foi registrado");
    expect((await processarMensagem(repo, TEL, "alô")).resposta).toBeNull();
  });

  it("recomeça quem volta depois de 30 dias", async () => {
    const antigo = new Date(Date.now() - 31 * 864e5);
    const { repo, dados } = repoMemoria([
      {
        id: 1,
        telefone: TEL,
        valor_conta: 400,
        aumento_consumo: "não",
        equipamento: null,
        cidade: "Fortaleza",
        etapa: "encerrado",
        atualizado_em: antigo,
      },
    ]);
    expect((await processarMensagem(repo, TEL, "oi")).resposta).toBe(SAUDACAO);
    expect(dados.get(TEL)).toMatchObject({ etapa: "conta", valor_conta: null, cidade: null });
  });

  it("não manda duas saudações quando duas mensagens chegam juntas", async () => {
    const { repo } = repoMemoria();
    const [a, b] = await Promise.all([
      processarMensagem(repo, TEL, "oi"),
      processarMensagem(repo, TEL, "tudo bem?"),
    ]);
    expect([a.resposta, b.resposta].filter((r) => r === SAUDACAO)).toHaveLength(1);
  });
});
