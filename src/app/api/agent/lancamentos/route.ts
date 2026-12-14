import { filtrarLancamentos, lancamentoParaAgente, limiteValido } from "@/domain/agente";
import { comAgente, jsonAgente, lerParams, paramsLancamentos, periodoLancamentos } from "../shared";

/**
 * GET /api/agent/lancamentos?mes=&de=&ate=&categoria=&pessoa=&cartao=&busca=&limite=
 * Sem mes nem periodo, vale o mes corrente. Leitura completa da casa,
 * incluindo visibility=individual (decisao do Vinicius).
 */
export async function GET(request: Request) {
  const lido = lerParams(request, paramsLancamentos);
  if (!lido.ok) return lido.resposta;
  const p = lido.params;
  const limite = limiteValido(p.limite) ?? 100;
  const periodo = periodoLancamentos(p);
  return comAgente(request, async (leitor) => {
    const [ctx, transacoes] = await Promise.all([
      leitor.contexto(),
      leitor.transacoes(periodo.de, periodo.ate),
    ]);
    const filtrados = filtrarLancamentos(
      transacoes,
      {
        mes: p.mes ?? null,
        de: p.de ?? null,
        ate: p.ate ?? null,
        categoria: p.categoria ?? null,
        pessoa: p.pessoa ?? null,
        cartao: p.cartao ?? null,
        busca: p.busca ?? null,
      },
      ctx.categorias,
    );
    return jsonAgente({
      total: filtrados.length,
      limite,
      lancamentos: filtrados.slice(0, limite).map((t) => lancamentoParaAgente(t, ctx)),
    });
  });
}
