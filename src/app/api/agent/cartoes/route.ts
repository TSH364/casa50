import { cartaoParaAgente } from "@/domain/agente";
import { comAgente, jsonAgente } from "../shared";

/** GET /api/agent/cartoes - cadastro, dono, fechamento, vencimento e limite. */
export async function GET(request: Request) {
  return comAgente(request, async (leitor) => {
    const ctx = await leitor.contexto();
    return jsonAgente({ cartoes: ctx.cartoes.map((c) => cartaoParaAgente(c, ctx)) });
  });
}
