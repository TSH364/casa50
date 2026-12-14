import "server-only";
import { createClient } from "@/lib/supabase/server";
import { tabelaAusente } from "@/data/radar";
import {
  mapBudget,
  mapCard,
  mapCategory,
  mapGoal,
  mapRecurrence,
  mapTransaction,
  toMonthKey,
} from "@/data/mappers";
import { ESCOPO_LEITURA, NOME_AGENTE, type ContextoAgente, type FaturaAgente, type MembroAgente, type TarefaAgente } from "@/domain/agente";
import type { Budget, Card, Category, Goal, MonthKey, Recurrence, Transaction } from "@/domain/types";

/**
 * O agente do lado do app: o estado na tela da Casa (com sessao) e as
 * leituras das rotas `/api/agent/*` (sem sessao, pelo codigo).
 *
 * Sem sessao, quem responde sao as funcoes `agente_*` do banco: elas acham
 * a casa pelo hash do codigo, conferem escopo e devolvem linhas. Aqui as
 * linhas viram tipos de dominio pelos mesmos mappers das telas.
 */

export interface EstadoAgente {
  /** `false` enquanto a migracao nao foi aplicada. */
  disponivel: boolean;
  ativo: boolean;
  nome: string;
  escopos: string[];
  criadoEm: string | null;
  ultimoAcessoEm: string | null;
  expiraEm: string | null;
  revogadoEm: string | null;
}

export async function estadoAgente(houseId: string): Promise<EstadoAgente> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("agente_integracoes")
    .select("nome, escopos, criado_em, ultimo_acesso_em, expira_em, revogado_em")
    .eq("house_id", houseId)
    .eq("nome", NOME_AGENTE)
    .maybeSingle();
  const vazio = {
    ativo: false,
    nome: NOME_AGENTE,
    escopos: [ESCOPO_LEITURA],
    criadoEm: null,
    ultimoAcessoEm: null,
    expiraEm: null,
    revogadoEm: null,
  };
  if (error) {
    if (!tabelaAusente(error.code)) console.error("[agente] falha ao ler o estado", { code: error.code });
    return { disponivel: !tabelaAusente(error.code), ...vazio };
  }
  if (!data) return { disponivel: true, ...vazio };
  const revogadoEm = (data.revogado_em as string | null) ?? null;
  const expiraEm = (data.expira_em as string | null) ?? null;
  return {
    disponivel: true,
    ativo: revogadoEm === null && (expiraEm === null || new Date(expiraEm).getTime() > Date.now()),
    nome: String(data.nome),
    escopos: Array.isArray(data.escopos) ? data.escopos.map(String) : [ESCOPO_LEITURA],
    criadoEm: data.criado_em as string,
    ultimoAcessoEm: (data.ultimo_acesso_em as string | null) ?? null,
    expiraEm,
    revogadoEm,
  };
}

// ---------------------------------------------------------------------------
// Leituras pelo codigo (rotas /api/agent/*)
// ---------------------------------------------------------------------------

type Supabase = Awaited<ReturnType<typeof createClient>>;
type Linha = Record<string, unknown>;

/** Erro de RPC com o codigo do Postgres, para a rota traduzir em HTTP. */
export class ErroAgente extends Error {
  constructor(readonly code: string | undefined) {
    super("Falha na leitura do agente.");
    this.name = "ErroAgente";
  }
}

async function rpc<T>(supabase: Supabase, nome: string, params: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(nome, params);
  if (error) throw new ErroAgente(error.code);
  return data as T;
}

const linhas = (data: unknown): Linha[] => (Array.isArray(data) ? (data as Linha[]) : []);

export interface LeitorAgente {
  contexto(): Promise<ContextoAgente>;
  transacoes(de: MonthKey, ate: MonthKey, limite?: number): Promise<Transaction[]>;
  recorrencias(): Promise<Recurrence[]>;
  orcamentos(mes: MonthKey): Promise<Budget[]>;
  metas(): Promise<Goal[]>;
  faturas(mes?: MonthKey | null): Promise<FaturaAgente[]>;
  tarefas(incluirConcluidas?: boolean): Promise<TarefaAgente[]>;
}

/**
 * Um leitor por pedido: o hash vai em toda RPC (e o banco so ve o hash), e
 * o contexto (categorias, cartoes, membros) e lido uma vez so.
 */
export function leitorAgente(supabase: Supabase, hash: string): LeitorAgente {
  const base = { p_hash: hash, p_escopo: ESCOPO_LEITURA };
  let contextoCache: Promise<ContextoAgente> | null = null;

  async function contexto(): Promise<ContextoAgente> {
    contextoCache ??= (async () => {
      const [categorias, cartoes, membros] = await Promise.all([
        rpc(supabase, "agente_categorias", base),
        rpc(supabase, "agente_cartoes", base),
        rpc(supabase, "agente_membros", base),
      ]);
      return {
        categorias: linhas(categorias).map(mapCategory) as Category[],
        cartoes: linhas(cartoes).map(mapCard) as Card[],
        membros: linhas(membros).map(
          (r): MembroAgente => ({ id: String(r.id), nome: String(r.full_name), papel: String(r.role) }),
        ),
      };
    })();
    return contextoCache;
  }

  return {
    contexto,

    async transacoes(de, ate, limite = 5000) {
      const [data, ctx] = await Promise.all([
        rpc(supabase, "agente_transacoes", {
          ...base,
          p_de: `${de}-01`,
          p_ate: `${ate}-01`,
          p_limite: limite,
        }),
        contexto(),
      ]);
      // Dono do cartao, como listTransactions: decide de quem e o
      // lancamento que ninguem marcou (belongsToMember).
      const donoDoCartao = new Map(ctx.cartoes.map((c) => [c.id, c.ownerId]));
      return linhas(data).map((row) => {
        const t = mapTransaction(row);
        t.cardOwnerId = t.cardId ? (donoDoCartao.get(t.cardId) ?? null) : null;
        return t;
      });
    },

    async recorrencias() {
      return linhas(await rpc(supabase, "agente_recorrencias", base)).map(mapRecurrence);
    },

    async orcamentos(mes) {
      return linhas(
        await rpc(supabase, "agente_orcamentos", { ...base, p_mes: `${mes}-01` }),
      ).map(mapBudget);
    },

    async metas() {
      const data = (await rpc(supabase, "agente_metas", base)) as {
        metas?: unknown;
        depositos?: unknown;
      } | null;
      const totais = new Map<string, number>();
      for (const d of linhas(data?.depositos)) {
        const id = String(d.goal_id);
        totais.set(id, (totais.get(id) ?? 0) + Number(d.amount));
      }
      return linhas(data?.metas).map((row) => mapGoal(row, totais.get(String(row.id)) ?? 0));
    },

    async faturas(mes = null) {
      const data = await rpc(supabase, "agente_faturas", {
        ...base,
        p_mes: mes ? `${mes}-01` : null,
      });
      return linhas(data).map(
        (r): FaturaAgente => ({
          id: String(r.id),
          cardId: (r.card_id as string | null) ?? null,
          fileName: (r.file_name as string | null) ?? null,
          institution: (r.institution as string | null) ?? null,
          invoiceMonth: toMonthKey(String(r.invoice_month)),
          closingDate: r.closing_date ? String(r.closing_date).slice(0, 10) : null,
          dueDate: r.due_date ? String(r.due_date).slice(0, 10) : null,
          reportedTotal: r.reported_total === null ? null : Number(r.reported_total),
          computedTotal: Number(r.computed_total ?? 0),
          status: String(r.status),
          format: String(r.format),
          transactionCount: Number(r.transaction_count ?? 0),
          createdAt: String(r.created_at),
        }),
      );
    },

    async tarefas(incluirConcluidas = false) {
      const data = await rpc(supabase, "agente_tarefas", {
        ...base,
        p_incluir_concluidas: incluirConcluidas,
      });
      return linhas(data).map(
        (r): TarefaAgente => ({
          id: String(r.id),
          coluna: String(r.coluna),
          titulo: String(r.title),
          notas: (r.notes as string | null) ?? null,
          memberId: (r.member_id as string | null) ?? null,
          isJoint: r.is_joint === true,
          dueDate: r.due_date ? String(r.due_date).slice(0, 10) : null,
          expectedCents:
            r.expected_amount === null || r.expected_amount === undefined
              ? null
              : Math.round(Number(r.expected_amount) * 100),
          done: r.done === true,
        }),
      );
    },
  };
}
