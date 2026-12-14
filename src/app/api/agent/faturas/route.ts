import { faturaParaAgente } from "@/domain/agente";
import { comAgente, jsonAgente, lerParams, paramsMes } from "../shared";

/** GET /api/agent/faturas?mes=AAAA-MM - sem mes, as mais recentes. */
export async function GET(request: Request) {
  const lido = lerParams(request, paramsMes);
  if (!lido.ok) return lido.resposta;
  return comAgente(request, async (leitor) => {
    const [ctx, faturas] = await Promise.all([
      leitor.contexto(),
      leitor.faturas(lido.params.mes ?? null),
    ]);
    return jsonAgente({ faturas: faturas.map((f) => faturaParaAgente(f, ctx)) });
  });
}
