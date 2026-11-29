import { createFileRoute } from "@tanstack/react-router";

import { assinaturaValida, tratarWebhook, verificarWebhook } from "@/lib/whatsapp/whatsapp.server";

// Webhook do WhatsApp (Meta Cloud API). URL a cadastrar no painel da Meta:
//   https://<site>/api/whatsapp
export const Route = createFileRoute("/api/whatsapp")({
  server: {
    handlers: {
      // A Meta chama com GET uma vez, ao cadastrar a URL, para confirmar o VERIFY_TOKEN.
      GET: async ({ request }) => {
        const challenge = verificarWebhook(new URL(request.url).searchParams);
        return challenge === null
          ? new Response("Token inválido", { status: 403 })
          : new Response(challenge, { status: 200, headers: { "content-type": "text/plain" } });
      },

      // Cada mensagem recebida chega aqui.
      POST: async ({ request }) => {
        const corpo = await request.text();
        if (!assinaturaValida(corpo, request.headers.get("x-hub-signature-256"))) {
          console.warn("[whatsapp] Webhook recusado: assinatura ausente ou inválida");
          return new Response("Assinatura inválida", { status: 403 });
        }
        let dados: unknown;
        try {
          dados = JSON.parse(corpo);
        } catch {
          return new Response("JSON inválido", { status: 400 });
        }
        // Responde só depois de processar: na Netlify a função para quando a resposta sai.
        // Sempre 200 daqui em diante, para a Meta não reenviar em loop; erros ficam no log.
        await tratarWebhook(dados);
        return Response.json({ status: "ok" });
      },
    },
  },
});
