import { createFileRoute } from "@tanstack/react-router";

import { MENSAGEM_ESPECIALISTA } from "@/lib/whatsapp/bot";

// Link curto do aviso no grupo: /atender/5585999990000 abre o WhatsApp de quem clicou,
// na conversa com o cliente, com a mensagem de apresentação já escrita.
export const Route = createFileRoute("/atender/$telefone")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const telefone = params.telefone.replace(/\D/g, "");
        if (telefone.length < 10 || telefone.length > 15) {
          return new Response("Número inválido", { status: 400 });
        }
        const destino = `https://wa.me/${telefone}?text=${encodeURIComponent(MENSAGEM_ESPECIALISTA)}`;
        return new Response(null, { status: 302, headers: { Location: destino } });
      },
    },
  },
});
