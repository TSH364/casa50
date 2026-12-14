import { tarefaParaAgente } from "@/domain/agente";
import { comAgente, jsonAgente, lerParams, paramsTarefas, querTodas } from "../shared";

/** GET /api/agent/tarefas?todas=1 - abertas (todas, com o parametro). */
export async function GET(request: Request) {
  const lido = lerParams(request, paramsTarefas);
  if (!lido.ok) return lido.resposta;
  return comAgente(request, async (leitor) => {
    const [ctx, tarefas] = await Promise.all([
      leitor.contexto(),
      leitor.tarefas(querTodas(lido.params.todas)),
    ]);
    return jsonAgente({ total: tarefas.length, tarefas: tarefas.map((t) => tarefaParaAgente(t, ctx)) });
  });
}
