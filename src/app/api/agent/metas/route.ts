import { agoraSaoPaulo, metaParaAgente } from "@/domain/agente";
import { comAgente, jsonAgente } from "../shared";

/** GET /api/agent/metas - acumulado, alvo, ritmo e projecao de cada meta. */
export async function GET(request: Request) {
  return comAgente(request, async (leitor) => {
    const [ctx, metas] = await Promise.all([leitor.contexto(), leitor.metas()]);
    const agora = agoraSaoPaulo();
    return jsonAgente({ metas: metas.map((g) => metaParaAgente(g, ctx, agora)) });
  });
}
