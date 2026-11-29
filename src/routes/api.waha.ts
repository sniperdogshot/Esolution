import { createFileRoute } from "@tanstack/react-router";

import { tratarWebhookWaha, webhookAutorizado } from "@/lib/whatsapp/waha.server";

// Webhook do WAHA. URL a cadastrar no WAHA (evento "message"):
//   https://<site>/api/waha?token=<WAHA_WEBHOOK_TOKEN>
export const Route = createFileRoute("/api/waha")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const corpo = await request.text();
        const token = new URL(request.url).searchParams.get("token");
        if (!webhookAutorizado(token, corpo, request.headers.get("x-webhook-hmac"))) {
          console.warn("[waha] Webhook recusado: token ou assinatura inválidos");
          return new Response("Não autorizado", { status: 401 });
        }
        let dados: unknown;
        try {
          dados = JSON.parse(corpo);
        } catch {
          return new Response("JSON inválido", { status: 400 });
        }
        // Responde só depois de processar: na Netlify a função para quando a resposta sai.
        await tratarWebhookWaha(dados);
        return Response.json({ status: "ok" });
      },
    },
  },
});
