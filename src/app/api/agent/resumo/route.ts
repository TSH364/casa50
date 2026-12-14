import { agoraSaoPaulo, resumoParaAgente } from "@/domain/agente";
import { addMonths } from "@/domain/month";
import { comAgente, jsonAgente, lerParams, mesOuAtual, paramsMes } from "../shared";

/** GET /api/agent/resumo?mes=AAAA-MM - o mes calculado na hora, como o Inicio. */
export async function GET(request: Request) {
  const lido = lerParams(request, paramsMes);
  if (!lido.ok) return lido.resposta;
  const mes = mesOuAtual(lido.params.mes);
  return comAgente(request, async (leitor) => {
    const [ctx, transacoes, recorrentes, orcamentos, metas] = await Promise.all([
      leitor.contexto(),
      // Tres meses anteriores entram para o previsto, como no Inicio.
      leitor.transacoes(addMonths(mes, -3), mes),
      leitor.recorrencias(),
      leitor.orcamentos(mes),
      leitor.metas(),
    ]);
    return jsonAgente(
      resumoParaAgente({ mes, transacoes, recorrentes, orcamentos, metas, ctx, agora: agoraSaoPaulo() }),
    );
  });
}
