import { parcelasParaAgente } from "@/domain/agente";
import { addMonths } from "@/domain/month";
import { comAgente, jsonAgente, lerParams, mesOuAtual, paramsParcelas } from "../shared";

/** GET /api/agent/parcelas?mes=AAAA-MM&meses=6 - comprometido mes a mes. */
export async function GET(request: Request) {
  const lido = lerParams(request, paramsParcelas);
  if (!lido.ok) return lido.resposta;
  const mes = mesOuAtual(lido.params.mes);
  const meses = lido.params.meses ?? 6;
  return comAgente(request, async (leitor) => {
    const [ctx, transacoes] = await Promise.all([
      leitor.contexto(),
      leitor.transacoes(mes, addMonths(mes, meses - 1)),
    ]);
    return jsonAgente({ meses: parcelasParaAgente(transacoes, mes, meses, ctx) });
  });
}
