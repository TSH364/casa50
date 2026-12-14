import { assinaturaParaAgente } from "@/domain/agente";
import { comAgente, jsonAgente, lerParams, paramsAssinaturas, querTodas } from "../shared";

/** GET /api/agent/assinaturas?todas=1 - recorrencias ativas (todas, com o parametro). */
export async function GET(request: Request) {
  const lido = lerParams(request, paramsAssinaturas);
  if (!lido.ok) return lido.resposta;
  const todas = querTodas(lido.params.todas);
  return comAgente(request, async (leitor) => {
    const [ctx, recorrencias] = await Promise.all([leitor.contexto(), leitor.recorrencias()]);
    const lista = recorrencias
      .filter((r) => todas || r.isActive)
      .sort((a, b) => a.nextDate.localeCompare(b.nextDate));
    return jsonAgente({ assinaturas: lista.map((r) => assinaturaParaAgente(r, ctx)) });
  });
}
