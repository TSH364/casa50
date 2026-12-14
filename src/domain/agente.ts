import { formatCents, toCents, type Cents } from "@/lib/money";
import {
  belongsToMember,
  budgetProgress,
  committedInstallments,
  limitesDoMes,
  spendingCents,
  summarizeMonth,
  totalsByCategory,
  withoutExcludedCategories,
} from "./finance";
import { goalProgress } from "./forecast";
import { montarResumoHA } from "./home-assistant";
import { addMonths, isMonthKey } from "./month";
import type {
  Budget,
  Card,
  Category,
  Goal,
  IsoDate,
  MonthKey,
  Recurrence,
  Transaction,
} from "./types";

/**
 * A API do agente (Muse), Fase 1: somente leitura.
 *
 * As rotas `/api/agent/*` recebem linhas do banco (RPCs `agente_*`) e montam
 * a resposta AQUI, com as mesmas regras das telas e da Conversa: total,
 * previsto, orcamento e meta saem do dominio, nunca de SQL nem de conta
 * refeita na rota. Valores em centavos inteiros (`*Cents`), com o formatado
 * ao lado quando ajuda quem le.
 *
 * Decisao do Vinicius (14/12/2026): leitura completa da casa, incluindo
 * lancamentos `visibility: "individual"` - o campo vai na resposta para o
 * agente tratar com discricao, nao para filtrar.
 */

export const ESCOPO_LEITURA = "leitura";
export const NOME_AGENTE = "Muse";

/** Tetos da API: periodo e lista nao crescem sem limite. */
export const LIMITE_PADRAO = 100;
export const LIMITE_MAXIMO = 500;
export const MESES_MAXIMOS = 24;

// ---------------------------------------------------------------------------
// Hoje em Sao Paulo
// ---------------------------------------------------------------------------

/**
 * A data de hoje em America/Sao_Paulo, como `Date` ao meio-dia local dos
 * componentes dela. O servidor roda em UTC: sem isto, na virada do mes a
 * API responderia o mes seguinte por tres horas. Meio-dia porque as regras
 * do dominio leem ano/mes/dia do `Date`, e meio-dia nunca escorrega de dia.
 */
export function agoraSaoPaulo(agora: Date = new Date()): Date {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(agora);
  const pegar = (tipo: string) => Number(partes.find((p) => p.type === tipo)?.value ?? "0");
  return new Date(pegar("year"), pegar("month") - 1, pegar("day"), 12);
}

export function mesAtualSaoPaulo(agora: Date = new Date()): MonthKey {
  const d = agoraSaoPaulo(agora);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function hojeSaoPaulo(agora: Date = new Date()): IsoDate {
  const d = agoraSaoPaulo(agora);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Validacao de parametros (pura, para a rota so traduzir para HTTP)
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

export const ehUuid = (v: string) => UUID.test(v);

export function mesValido(v: string | null | undefined): v is MonthKey {
  return typeof v === "string" && isMonthKey(v);
}

export function dataValida(v: string | null | undefined): v is IsoDate {
  if (typeof v !== "string" || !DATA.test(v)) return false;
  const [a, m, d] = v.split("-").map(Number) as [number, number, number];
  const data = new Date(Date.UTC(a, m - 1, d));
  return data.getUTCFullYear() === a && data.getUTCMonth() === m - 1 && data.getUTCDate() === d;
}

/** `limite` da query: inteiro de 1 a LIMITE_MAXIMO, ou `null` se invalido. */
export function limiteValido(v: string | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return LIMITE_PADRAO;
  if (!/^\d+$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= LIMITE_MAXIMO ? n : null;
}

/**
 * Limitador simples por chave (hash do token): `max` pedidos por janela.
 * Em memoria e por instancia - contem loop de agente, nao e muralha. O
 * codigo tem 256 bits; forca bruta nao e o problema, como no Home Assistant.
 */
export function criarLimitador(max = 60, janelaMs = 60_000) {
  const janelas = new Map<string, { inicio: number; contagem: number }>();
  return {
    /** `true` se o pedido pode passar. */
    permitir(chave: string, agoraMs: number = Date.now()): boolean {
      const atual = janelas.get(chave);
      if (!atual || agoraMs - atual.inicio >= janelaMs) {
        janelas.set(chave, { inicio: agoraMs, contagem: 1 });
        return true;
      }
      atual.contagem += 1;
      return atual.contagem <= max;
    },
  };
}

// ---------------------------------------------------------------------------
// Nomes para dar as linhas
// ---------------------------------------------------------------------------

export interface MembroAgente {
  id: string;
  nome: string;
  papel: string;
}

export interface ContextoAgente {
  categorias: readonly Category[];
  cartoes: readonly Card[];
  membros: readonly MembroAgente[];
}

const nomeCategoria = (ctx: ContextoAgente, id: string | null) =>
  id === null ? null : (ctx.categorias.find((c) => c.id === id)?.name ?? null);
const cartaoDe = (ctx: ContextoAgente, id: string | null) =>
  id === null ? null : (ctx.cartoes.find((c) => c.id === id) ?? null);
const nomeMembro = (ctx: ContextoAgente, id: string | null) =>
  id === null ? null : (ctx.membros.find((m) => m.id === id)?.nome ?? null);

/** Categorias marcadas como fora dos totais da casa. */
export const categoriasForaDosTotais = (categorias: readonly Category[]) =>
  categorias.filter((c) => c.excludedFromTotals).map((c) => c.id);

/**
 * Os lancamentos que contam nos totais, como as telas leem: sem as
 * categorias fora dos totais e sem o provisorio que a fatura substituiu.
 * O resumo do agente tem de bater com o Inicio, entao o corte e o mesmo.
 */
export function paraTotais(
  transacoes: readonly Transaction[],
  categorias: readonly Category[],
): Transaction[] {
  return withoutExcludedCategories(
    transacoes.filter((t) => !(t.status === "cancelled" && t.isReconciled)),
    categoriasForaDosTotais(categorias),
  );
}

// ---------------------------------------------------------------------------
// Lancamentos
// ---------------------------------------------------------------------------

export interface FiltrosLancamentos {
  mes?: MonthKey | null;
  de?: IsoDate | null;
  ate?: IsoDate | null;
  /** Id da categoria (inclui subcategorias dela), ou "sem". */
  categoria?: string | null;
  pessoa?: string | null;
  cartao?: string | null;
  busca?: string | null;
}

const semAcento = (t: string) =>
  t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function filtrarLancamentos(
  transacoes: readonly Transaction[],
  filtros: FiltrosLancamentos,
  categorias: readonly Category[] = [],
): Transaction[] {
  const busca = filtros.busca?.trim() ? semAcento(filtros.busca.trim()) : null;
  const filhas =
    filtros.categoria && filtros.categoria !== "sem"
      ? new Set(categorias.filter((c) => c.parentId === filtros.categoria).map((c) => c.id))
      : null;
  return transacoes.filter((t) => {
    if (filtros.mes && t.invoiceMonth !== filtros.mes) return false;
    if (filtros.de && t.date < filtros.de) return false;
    if (filtros.ate && t.date > filtros.ate) return false;
    if (filtros.categoria === "sem" && t.categoryId !== null) return false;
    if (
      filtros.categoria &&
      filtros.categoria !== "sem" &&
      t.categoryId !== filtros.categoria &&
      !(t.subcategoryId !== null && filhas?.has(t.subcategoryId)) &&
      !(t.categoryId !== null && filhas?.has(t.categoryId))
    ) {
      return false;
    }
    if (filtros.pessoa && !belongsToMember(t, filtros.pessoa)) return false;
    if (filtros.cartao && t.cardId !== filtros.cartao) return false;
    if (busca) {
      const texto = semAcento(
        [t.description, t.merchantOriginal, t.merchantNormalized, t.merchantAlias, t.note]
          .filter(Boolean)
          .join(" "),
      );
      if (!texto.includes(busca)) return false;
    }
    return true;
  });
}

export function lancamentoParaAgente(t: Transaction, ctx: ContextoAgente) {
  const cartao = cartaoDe(ctx, t.cardId);
  const valorCents = toCents(t.amount);
  return {
    id: t.id,
    data: t.date,
    mesFatura: t.invoiceMonth,
    descricao: t.description,
    estabelecimento: t.merchantAlias ?? t.merchantOriginal ?? t.description,
    valorCents,
    valor: formatCents(valorCents),
    /** Com o sinal contabil: estorno negativo, receita/pagamento zero. */
    gastoCents: spendingCents(t),
    moeda: t.currency,
    tipo: t.type,
    origem: t.origin,
    status: t.status,
    categoriaId: t.categoryId,
    categoria: nomeCategoria(ctx, t.categoryId),
    subcategoriaId: t.subcategoryId,
    subcategoria: nomeCategoria(ctx, t.subcategoryId),
    cartaoId: t.cardId,
    cartao: cartao?.name ?? null,
    cartaoFinal: cartao?.lastFour ?? null,
    pessoaId: t.memberId,
    pessoa: nomeMembro(ctx, t.memberId),
    dosDois: t.isJoint,
    visibility: t.visibility,
    parcela: t.installment
      ? { atual: t.installment.current, total: t.installment.total }
      : null,
    nota: t.note,
    oculto: t.isHidden,
    conciliado: t.isReconciled,
  };
}

// ---------------------------------------------------------------------------
// Resumo do mes
// ---------------------------------------------------------------------------

export function resumoParaAgente({
  mes,
  transacoes,
  recorrentes,
  orcamentos,
  metas,
  ctx,
  agora,
}: {
  mes: MonthKey;
  /** Do mes e dos tres anteriores (para o previsto), ja com dono do cartao. */
  transacoes: readonly Transaction[];
  recorrentes: readonly Recurrence[];
  /** Todos os limites definidos ate o mes; `limitesDoMes` escolhe os vigentes. */
  orcamentos: readonly Budget[];
  metas: readonly Goal[];
  ctx: ContextoAgente;
  agora: Date;
}) {
  const dosTotais = paraTotais(transacoes, ctx.categorias);
  const vigentes = limitesDoMes(orcamentos, mes);
  // O mesmo resumo do Home Assistant (gasto, previsto, ritmo, situacao),
  // calculado na hora em vez de lido do retrato gravado.
  const base = montarResumoHA({
    mes,
    transacoes: dosTotais,
    recorrentes,
    orcamentos: vigentes,
    metas,
    categorias: ctx.categorias,
    contasDoEmail: [],
    agora,
  });
  const resumo = summarizeMonth(dosTotais, mes);
  const hoje = hojeSaoPaulo(agora);
  const porCategoria = totalsByCategory(dosTotais, mes).map((t) => ({
    categoriaId: t.categoryId,
    categoria: t.categoryId === null ? "Sem categoria" : (nomeCategoria(ctx, t.categoryId) ?? "Categoria"),
    gastoCents: t.totalCents,
    gasto: formatCents(t.totalCents),
    lancamentos: t.count,
    parte: Math.round(t.share * 1000) / 10,
  }));
  // Gasto dos dois conta inteiro para cada um (regra do filtro por pessoa):
  // a soma das pessoas pode passar do total do mes, e isso e dito na resposta.
  const porPessoa = ctx.membros.map((m) => {
    const daPessoa = summarizeMonth(dosTotais, mes, { memberId: m.id });
    return {
      pessoaId: m.id,
      pessoa: m.nome,
      gastoCents: daPessoa.spentCents,
      gasto: formatCents(daPessoa.spentCents),
      receitasCents: daPessoa.incomeCents,
    };
  });
  const proximasContas = recorrentes
    .filter((r) => r.isActive && r.nextDate >= hoje)
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate))
    .slice(0, 20)
    .map((r) => ({
      descricao: r.description,
      valorCents: toCents(r.amount),
      valor: formatCents(toCents(r.amount)),
      vencimento: r.nextDate,
    }));
  return {
    mes,
    gastoCents: base.gastoCents,
    gasto: formatCents(base.gastoCents),
    previstoCents: base.previstoCents,
    previsto: base.previstoCents === null ? null : formatCents(base.previstoCents),
    pctPrevisto: base.pctPrevisto,
    ritmoHoje: base.ritmoHoje,
    situacao: base.situacao,
    receitasCents: base.receitasCents,
    receitas: formatCents(base.receitasCents),
    saldoCents: base.saldoCents,
    saldo: formatCents(base.saldoCents),
    lancamentos: resumo.count,
    previsaoLancadaCents: resumo.forecastCents,
    parcelasNoMesCents: resumo.installmentCents,
    porCategoria,
    porPessoa,
    orcamentos: base.orcamentos.map((o) => ({
      ...o,
      limite: formatCents(o.limiteCents),
      gasto: formatCents(o.gastoCents),
      estourado: o.pct > 100,
    })),
    proximasContas,
    metas: base.metas.map((m) => ({
      ...m,
      atual: formatCents(m.atualCents),
      alvo: formatCents(m.alvoCents),
    })),
    geradoEm: agora.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Cartoes, faturas, parcelas, assinaturas, orcamentos, metas, tarefas
// ---------------------------------------------------------------------------

export function cartaoParaAgente(c: Card, ctx: ContextoAgente) {
  return {
    id: c.id,
    nome: c.name,
    instituicao: c.institution,
    final: c.lastFour,
    bandeira: c.brand,
    donoId: c.ownerId,
    dono: nomeMembro(ctx, c.ownerId),
    diaFechamento: c.closingDay,
    diaVencimento: c.dueDay,
    limiteCents: c.creditLimit === null ? null : toCents(c.creditLimit),
    limite: c.creditLimit === null ? null : formatCents(toCents(c.creditLimit)),
    ativo: c.isActive,
  };
}

export interface FaturaAgente {
  id: string;
  cardId: string | null;
  fileName: string | null;
  institution: string | null;
  invoiceMonth: MonthKey;
  closingDate: IsoDate | null;
  dueDate: IsoDate | null;
  reportedTotal: number | null;
  computedTotal: number;
  status: string;
  format: string;
  transactionCount: number;
  createdAt: string;
}

export function faturaParaAgente(f: FaturaAgente, ctx: ContextoAgente) {
  const cartao = cartaoDe(ctx, f.cardId);
  const informadoCents = f.reportedTotal === null ? null : toCents(f.reportedTotal);
  const calculadoCents = toCents(f.computedTotal);
  return {
    id: f.id,
    cartaoId: f.cardId,
    cartao: cartao?.name ?? null,
    cartaoFinal: cartao?.lastFour ?? null,
    instituicao: f.institution,
    mesFatura: f.invoiceMonth,
    fechamento: f.closingDate,
    vencimento: f.dueDate,
    totalInformadoCents: informadoCents,
    totalInformado: informadoCents === null ? null : formatCents(informadoCents),
    totalCalculadoCents: calculadoCents,
    totalCalculado: formatCents(calculadoCents),
    diferencaCents: informadoCents === null ? null : calculadoCents - informadoCents,
    status: f.status,
    formato: f.format,
    lancamentos: f.transactionCount,
    importadaEm: f.createdAt,
  };
}

/** Parcelas comprometidas de `mes` em diante, mes a mes, com os itens. */
export function parcelasParaAgente(
  transacoes: readonly Transaction[],
  mes: MonthKey,
  meses: number,
  ctx: ContextoAgente,
) {
  // committedInstallments olha os meses SEGUINTES ao de referencia.
  const comprometidos = committedInstallments(transacoes, addMonths(mes, -1), meses);
  return comprometidos.map((m) => ({
    mes: m.month,
    totalCents: m.totalCents,
    total: formatCents(m.totalCents),
    quantidade: m.count,
    itens: m.items.map((t) => lancamentoParaAgente(t, ctx)),
  }));
}

const MESES_POR_INTERVALO: Record<Recurrence["interval"], number> = {
  weekly: 12 / 52,
  monthly: 1,
  yearly: 12,
};

export function assinaturaParaAgente(r: Recurrence, ctx: ContextoAgente) {
  const valorCents = toCents(r.amount);
  const cartao = cartaoDe(ctx, r.cardId);
  return {
    id: r.id,
    descricao: r.description,
    estabelecimento: r.merchant,
    valorCents,
    valor: formatCents(valorCents),
    equivalenteMensalCents: Math.round(valorCents / MESES_POR_INTERVALO[r.interval]),
    intervalo: r.interval,
    proximoVencimento: r.nextDate,
    diaEsperado: r.expectedDay,
    categoriaId: r.categoryId,
    categoria: nomeCategoria(ctx, r.categoryId),
    cartaoId: r.cardId,
    cartao: cartao?.name ?? null,
    donoId: r.ownerId,
    dono: nomeMembro(ctx, r.ownerId),
    foraDoCartao: r.offCard,
    origem: r.source,
    ativa: r.isActive,
  };
}

export function orcamentosParaAgente({
  mes,
  transacoes,
  orcamentos,
  ctx,
  agora,
}: {
  mes: MonthKey;
  transacoes: readonly Transaction[];
  orcamentos: readonly Budget[];
  ctx: ContextoAgente;
  agora: Date;
}) {
  const dosTotais = paraTotais(transacoes, ctx.categorias);
  const porCategoria = new Map(
    totalsByCategory(dosTotais, mes).map((t) => [t.categoryId, t.totalCents]),
  );
  return limitesDoMes(orcamentos, mes)
    .map((b) => {
      const gastoCents: Cents = porCategoria.get(b.categoryId) ?? 0;
      const limiteCents = toCents(b.limitAmount);
      const p = budgetProgress(gastoCents, limiteCents, mes, agora);
      return {
        categoriaId: b.categoryId,
        categoria: nomeCategoria(ctx, b.categoryId) ?? "Categoria",
        mes,
        limiteCents,
        limite: formatCents(limiteCents),
        gastoCents,
        gasto: formatCents(gastoCents),
        pct: Math.round(p.ratio * 100),
        restanteCents: p.remainingCents,
        passouCents: p.overCents,
        estourado: p.isOver,
        alerta: p.isWarning,
      };
    })
    .sort((a, b) => b.pct - a.pct);
}

export function metaParaAgente(g: Goal, ctx: ContextoAgente, agora: Date) {
  const p = goalProgress(toCents(g.currentAmount), toCents(g.targetAmount), {
    targetDate: g.targetDate,
    monthlyContributionCents:
      g.monthlyContribution === null ? null : toCents(g.monthlyContribution),
    today: agora,
  });
  return {
    id: g.id,
    nome: g.name,
    atualCents: p.currentCents,
    atual: formatCents(p.currentCents),
    alvoCents: p.targetCents,
    alvo: formatCents(p.targetCents),
    faltaCents: p.remainingCents,
    pct: Math.round(p.ratio * 100),
    dataAlvo: g.targetDate,
    aporteMensalCents:
      g.monthlyContribution === null ? null : toCents(g.monthlyContribution),
    necessarioPorMesCents: p.neededPerMonthCents,
    mesProjetado: p.projectedMonth,
    noRitmo: p.onTrack,
    donoId: g.ownerId,
    dono: nomeMembro(ctx, g.ownerId),
    nota: g.note,
    status: g.status,
  };
}

export interface TarefaAgente {
  id: string;
  coluna: string;
  titulo: string;
  notas: string | null;
  memberId: string | null;
  isJoint: boolean;
  dueDate: IsoDate | null;
  expectedCents: Cents | null;
  done: boolean;
}

export function tarefaParaAgente(t: TarefaAgente, ctx: ContextoAgente) {
  return {
    id: t.id,
    titulo: t.titulo,
    coluna: t.coluna,
    prazo: t.dueDate,
    notas: t.notas,
    pessoaId: t.memberId,
    pessoa: nomeMembro(ctx, t.memberId),
    dosDois: t.isJoint,
    valorPrevistoCents: t.expectedCents,
    valorPrevisto: t.expectedCents === null ? null : formatCents(t.expectedCents),
    concluida: t.done,
  };
}
