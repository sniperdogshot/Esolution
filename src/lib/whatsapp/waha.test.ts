import { describe, expect, it } from "vitest";

import { textoAvisoEspecialista, type Atendimento } from "./bot";
import { lerMensagemWaha, telefoneDaRespostaLid } from "./waha";

const aviso = (payload: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  event: "message",
  session: "default",
  payload: {
    id: "false_5585999990000@c.us_ABC",
    from: "5585999990000@c.us",
    body: "oi",
    ...payload,
  },
  ...extra,
});

describe("lerMensagemWaha", () => {
  it("lê uma mensagem de texto de um contato", () => {
    expect(lerMensagemWaha(aviso({ body: "  Oi, quero orçamento " }))).toEqual({
      id: "false_5585999990000@c.us_ABC",
      chatId: "5585999990000@c.us",
      telefone: "5585999990000",
      texto: "Oi, quero orçamento",
    });
  });

  it("aceita contato com número oculto (@lid) e responde no mesmo id", () => {
    const m = lerMensagemWaha(aviso({ from: "123456789012345@lid" }));
    expect(m?.chatId).toBe("123456789012345@lid");
    expect(m?.telefone).toBe("123456789012345@lid");
  });

  it("aceita id no formato de objeto", () => {
    expect(lerMensagemWaha(aviso({ id: { _serialized: "abc" } }))?.id).toBe("abc");
  });

  it.each([
    ["mensagem do próprio número", aviso({ fromMe: true })],
    ["mensagem de grupo", aviso({ from: "120363000000000000@g.us" })],
    ["status", aviso({ from: "status@broadcast" })],
    ["canal", aviso({ from: "12345@newsletter" })],
    ["foto/áudio", aviso({ hasMedia: true, body: "" })],
    ["texto vazio", aviso({ body: "   " })],
    ["outro evento", aviso({}, { event: "message.ack" })],
    ["outra sessão", aviso({}, { session: "outra" })],
    ["sem id", aviso({ id: undefined })],
    ["corpo inválido", null],
  ])("ignora %s", (_nome, corpo) => {
    expect(lerMensagemWaha(corpo)).toBeNull();
  });
});

describe("aviso no grupo", () => {
  const lead: Atendimento = {
    id: 1,
    telefone: "5585999990000",
    valor_conta: 520,
    aumento_consumo: "sim",
    equipamento: "piscina",
    cidade: "Aquiraz",
    etapa: "finalizado",
    atualizado_em: null,
  };

  it("traz os dados e o link para abrir a conversa", () => {
    const t = textoAvisoEspecialista(lead);
    expect(t).toContain("Telefone: +5585999990000");
    expect(t).toContain("R$ 520,00");
    expect(t).toContain("sim (piscina)");
    expect(t).toContain(
      "Responder pelo seu WhatsApp: https://esolution-engenharia.netlify.app/atender/5585999990000",
    );
  });

  it("avisa quando o número não é visível", () => {
    const t = textoAvisoEspecialista({ ...lead, telefone: "123@lid" });
    expect(t).toContain("não visível");
    expect(t).not.toContain("wa.me");
  });
});

describe("telefoneDaRespostaLid", () => {
  it("pega o número da resposta do WAHA", () => {
    expect(telefoneDaRespostaLid({ lid: "129@lid", pn: "5585999990000@c.us" })).toBe(
      "5585999990000",
    );
  });
  it.each([null, {}, { pn: null }, { pn: "abc@c.us" }, { pn: "123@c.us" }])(
    "devolve null para %j",
    (r) => {
      expect(telefoneDaRespostaLid(r)).toBeNull();
    },
  );
});
