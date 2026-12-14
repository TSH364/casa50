import { agoraSaoPaulo, orcamentosParaAgente } from "@/domain/agente";
import { comAgente, jsonAgente, lerParams, mesOuAtual, paramsMes } from "../shared";

/** GET /api/agent/orcamentos?mes=AAAA-MM - limites vigentes e gasto do mes. */
export async function GET(request: Request) {
  const lido = lerParams(request, paramsMes);
  if (!lido.ok) return lido.resposta;
  const mes = mesOuAtual(lido.params.mes);
  return comAgente(request, async (leitor) => {
    const [ctx, transacoes, orcamentos] = await Promise.all([
      leitor.contexto(),
      leitor.transacoes(mes, mes),
      leitor.orcamentos(mes),
    ]);
    return jsonAgente({
      mes,
      orcamentos: orcamentosParaAgente({ mes, transacoes, orcamentos, ctx, agora: agoraSaoPaulo() }),
    });
  });
}
