import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Budget, Card, Category, Goal, Recurrence, Transaction } from "@/domain/types";

/**
 * Agente (Muse), Fase 1 somente leitura.
 *
 * O que guarda: o codigo tem formato proprio e o banco so ve o hash; as
 * rotas respondem 401 sem codigo, 401 para codigo que o banco nao conhece
 * (revogado/expirado cai no mesmo erro), 403 sem escopo, 400 para parametro
 * invalido e 503 sem a migracao; o resumo bate com o dominio (summarizeMonth
 * e montarResumoHA); lancamento individual entra na leitura completa, com o
 * campo visibility; categoria fora dos totais fica fora do resumo; e o
 * limite de pedidos contem loop.
 */

vi.mock("server-only", () => ({}));

const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: (...a: unknown[]) => rpc(...a) }),
}));

const {
  agoraSaoPaulo,
  criarLimitador,
  filtrarLancamentos,
  lancamentoParaAgente,
  limiteValido,
  mesAtualSaoPaulo,
  orcamentosParaAgente,
  parcelasParaAgente,
  resumoParaAgente,
} = await import("@/domain/agente");
const { codigoAgenteDoPedido, codigoAgenteValido, hashDoCodigo, novoCodigoAgente } =
  await import("@/lib/agente-codigo");
const { summarizeMonth } = await import("@/domain/finance");

let n = 0;
const tx = (p: Partial<Transaction>): Transaction =>
  ({
    id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    houseId: "casa", invoiceId: null, cardId: null, memberId: null, isJoint: false,
    date: "2026-12-02", invoiceMonth: "2026-12", description: "MERCADO", merchantOriginal: "MERCADO",
    merchantNormalized: "MERCADO", merchantAlias: null, amount: 100, currency: "BRL", originalAmount: null,
    originalCurrency: null, type: "expense", origin: "invoice", status: "confirmed", categoryId: "mer",
    subcategoryId: null, note: null, receiptUrl: null, visibility: "shared", splitType: "none",
    splitPercentage: null, installment: null, recurringId: null, reconciledWithId: null, calendarEventId: null,
    eventLinkDecided: false, isHidden: false, isReconciled: false, createdBy: null, createdAt: "", updatedAt: "",
    ...p,
  }) as Transaction;

const categorias = [
  { id: "mer", houseId: "casa", name: "Mercado", color: "#000", icon: null, parentId: null, isActive: true, kind: "expense", excludedFromTotals: false },
  { id: "horti", houseId: "casa", name: "Hortifruti", color: "#000", icon: null, parentId: "mer", isActive: true, kind: "expense", excludedFromTotals: false },
  { id: "tsh", houseId: "casa", name: "TSH", color: "#000", icon: null, parentId: null, isActive: true, kind: "expense", excludedFromTotals: true },
] as Category[];
const cartoes = [
  { id: "cartao1", houseId: "casa", name: "Nubank", institution: null, lastFour: "1234", brand: null, ownerId: "vini", closingDay: 3, dueDay: 10, creditLimit: 10000, isActive: true },
] as Card[];
const ctx = {
  categorias,
  cartoes,
  membros: [
    { id: "vini", nome: "Vinicius", papel: "owner" },
    { id: "lari", nome: "Larissa", papel: "member" },
  ],
};
const AGORA = new Date(2026, 11, 14, 12); // 14/12/2026

describe("o codigo", () => {
  it("prefixo proprio, aleatorio, e o banco so ve o sha256", () => {
    const a = novoCodigoAgente();
    expect(a).toMatch(/^fluxo_agente_[A-Za-z0-9_-]{43}$/);
    expect(codigoAgenteValido(a)).toBe(true);
    expect(novoCodigoAgente()).not.toBe(a);
    expect(hashDoCodigo(a)).toMatch(/^[0-9a-f]{64}$/);
    // O codigo do Home Assistant nao serve aqui, e vice-versa o formato separa.
    expect(codigoAgenteValido(`fluxo_${"a".repeat(43)}`)).toBe(false);
  });

  it("so aceita Bearer com codigo no formato", () => {
    const pedido = (h?: string) => new Request("https://x/api/agent/resumo", { headers: h ? { authorization: h } : {} });
    const codigo = novoCodigoAgente();
    expect(codigoAgenteDoPedido(pedido(`Bearer ${codigo}`))).toBe(codigo);
    expect(codigoAgenteDoPedido(pedido())).toBeNull();
    expect(codigoAgenteDoPedido(pedido("Bearer qualquer"))).toBeNull();
    expect(codigoAgenteDoPedido(pedido(codigo))).toBeNull();
  });
});

describe("hoje em Sao Paulo", () => {
  it("na virada do mes em UTC, ainda e o mes anterior no Brasil", () => {
    // 01/01/2027 01:00 UTC = 31/12/2026 22:00 em Sao Paulo.
    const virada = new Date(Date.UTC(2027, 0, 1, 1, 0));
    expect(mesAtualSaoPaulo(virada)).toBe("2026-12");
    expect(agoraSaoPaulo(virada).getDate()).toBe(31);
  });
});

describe("parametros e limite de pedidos", () => {
  it("limite: padrao 100, teto 500, invalido nao passa", () => {
    expect(limiteValido(null)).toBe(100);
    expect(limiteValido("500")).toBe(500);
    expect(limiteValido("501")).toBeNull();
    expect(limiteValido("0")).toBeNull();
    expect(limiteValido("abc")).toBeNull();
    expect(limiteValido("-5")).toBeNull();
  });

  it("limitador contem loop e libera na janela seguinte", () => {
    const limitador = criarLimitador(3, 60_000);
    expect(limitador.permitir("a", 0)).toBe(true);
    expect(limitador.permitir("a", 1)).toBe(true);
    expect(limitador.permitir("a", 2)).toBe(true);
    expect(limitador.permitir("a", 3)).toBe(false);
    expect(limitador.permitir("b", 3)).toBe(true);
    expect(limitador.permitir("a", 60_001)).toBe(true);
  });
});

describe("lancamentos", () => {
  const lista = [
    tx({ description: "MERCADO", amount: 200, categoryId: "mer", subcategoryId: "horti", memberId: "vini" }),
    tx({ description: "PRESENTE", amount: 150, categoryId: null, visibility: "individual", memberId: "lari" }),
    tx({ description: "JANTA DOS DOIS", amount: 300, categoryId: "mer", isJoint: true }),
    tx({ description: "SEM DONO NO CARTAO", amount: 80, categoryId: "mer", cardId: "cartao1", cardOwnerId: "vini" }),
    tx({ description: "OUTRO MES", amount: 90, invoiceMonth: "2026-11", date: "2026-11-05" }),
  ];

  it("leitura completa: individual entra, com visibility na resposta", () => {
    const filtrados = filtrarLancamentos(lista, { mes: "2026-12" }, categorias);
    expect(filtrados).toHaveLength(4);
    const presente = filtrados.find((t) => t.description === "PRESENTE")!;
    expect(lancamentoParaAgente(presente, ctx)).toMatchObject({
      visibility: "individual",
      pessoa: "Larissa",
      valorCents: 15_000,
      categoria: null,
    });
  });

  it("categoria inclui subcategoria; 'sem' e o recorte sem categoria", () => {
    expect(filtrarLancamentos(lista, { categoria: "mer" }, categorias)).toHaveLength(4);
    expect(filtrarLancamentos(lista, { categoria: "sem" }, categorias).map((t) => t.description)).toEqual(["PRESENTE"]);
  });

  it("pessoa segue belongsToMember: dos dois e dono do cartao contam", () => {
    const doVini = filtrarLancamentos(lista, { mes: "2026-12", pessoa: "vini" }, categorias);
    expect(doVini.map((t) => t.description).sort()).toEqual(["JANTA DOS DOIS", "MERCADO", "SEM DONO NO CARTAO"]);
  });

  it("busca ignora acento e caixa; periodo filtra a data da compra", () => {
    expect(filtrarLancamentos(lista, { busca: "janta" }, categorias)).toHaveLength(1);
    expect(filtrarLancamentos(lista, { de: "2026-11-01", ate: "2026-11-30" }, categorias)).toHaveLength(1);
  });
});

describe("resumo, orcamentos e parcelas batem com o dominio", () => {
  const transacoes = [
    ...["2026-09", "2026-10", "2026-11"].map((m) =>
      tx({ invoiceMonth: m as Transaction["invoiceMonth"], date: `${m}-05`, amount: 3000 }),
    ),
    tx({ amount: 1200, memberId: "vini" }),
    tx({ type: "income", amount: 9000, categoryId: null }),
    // Fora dos totais: nao pode entrar no gasto do mes.
    tx({ amount: 5000, categoryId: "tsh", description: "DESPESA TSH" }),
  ];
  const recorrentes = [
    { id: "r1", houseId: "casa", description: "Condomínio", merchant: null, amount: 850, categoryId: null, cardId: null, ownerId: null, interval: "monthly", nextDate: "2026-12-20", expectedDay: 20, isActive: true, offCard: true, source: "manual" },
  ] as Recurrence[];
  const orcamentos = [
    { id: "b1", houseId: "casa", categoryId: "mer", month: "2026-10", limitAmount: 1000 },
  ] as Budget[];
  const metas = [
    { id: "g1", houseId: "casa", name: "Viagem", targetAmount: 10000, currentAmount: 2500, targetDate: null, monthlyContribution: null, ownerId: null, note: null, status: "active" },
  ] as Goal[];

  it("gasto e receitas iguais a summarizeMonth sem a categoria fora dos totais", () => {
    const resumo = resumoParaAgente({
      mes: "2026-12", transacoes, recorrentes, orcamentos, metas, ctx, agora: AGORA,
    });
    const esperado = summarizeMonth(
      transacoes.filter((t) => t.categoryId !== "tsh"),
      "2026-12",
    );
    expect(resumo.gastoCents).toBe(esperado.spentCents);
    expect(resumo.gastoCents).toBe(120_000);
    expect(resumo.receitasCents).toBe(900_000);
    expect(resumo.porCategoria).toEqual([
      expect.objectContaining({ categoria: "Mercado", gastoCents: 120_000 }),
    ]);
    expect(resumo.orcamentos).toEqual([
      expect.objectContaining({ categoria: "Mercado", limiteCents: 100_000, pct: 120, estourado: true }),
    ]);
    expect(resumo.proximasContas.map((c) => c.descricao)).toEqual(["Condomínio"]);
    expect(resumo.metas).toEqual([expect.objectContaining({ nome: "Viagem", pct: 25 })]);
  });

  it("orcamentos: limite antigo continua vigente no mes", () => {
    const lista = orcamentosParaAgente({ mes: "2026-12", transacoes, orcamentos, ctx, agora: AGORA });
    expect(lista).toEqual([
      expect.objectContaining({ categoria: "Mercado", limiteCents: 100_000, gastoCents: 120_000, estourado: true }),
    ]);
  });

  it("parcelas comprometidas mes a mes, a partir do mes pedido", () => {
    const parceladas = [
      tx({ invoiceMonth: "2026-12", amount: 100, installment: { current: 1, total: 3, value: 100 } }),
      tx({ invoiceMonth: "2027-01", date: "2026-12-02", amount: 100, installment: { current: 2, total: 3, value: 100 } }),
      tx({ invoiceMonth: "2027-02", date: "2026-12-02", amount: 100, installment: { current: 3, total: 3, value: 100 } }),
    ];
    const meses = parcelasParaAgente(parceladas, "2026-12", 3, ctx);
    expect(meses.map((m) => [m.mes, m.totalCents])).toEqual([
      ["2026-12", 10_000],
      ["2027-01", 10_000],
      ["2027-02", 10_000],
    ]);
  });
});

describe("as rotas", () => {
  it("o middleware deixa /api/agent passar sem sessao, como /api/ha", async () => {
    const { readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const middleware = await readFile(join(process.cwd(), "src/middleware.ts"), "utf8");
    expect(middleware).toContain('"/api/agent"');
    expect(middleware).toContain('"/api/ha"');
  });

  const codigo = novoCodigoAgente();
  const com = (url: string) =>
    new Request(url, { headers: { authorization: `Bearer ${codigo}` } });

  beforeEach(() => rpc.mockReset());

  it("sem codigo: 401, e o banco nem e chamado", async () => {
    const { GET } = await import("@/app/api/agent/resumo/route");
    const r = await GET(new Request("https://x/api/agent/resumo"));
    expect(r.status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("codigo do Home Assistant nao abre a API do agente", async () => {
    const { GET } = await import("@/app/api/agent/cartoes/route");
    const r = await GET(
      new Request("https://x/api/agent/cartoes", {
        headers: { authorization: `Bearer fluxo_${"a".repeat(43)}` },
      }),
    );
    expect(r.status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("codigo desconhecido/revogado/expirado: 401 generico, banco so ve o hash", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "28000", message: "Código inválido." } });
    const { GET } = await import("@/app/api/agent/cartoes/route");
    const r = await GET(com("https://x/api/agent/cartoes"));
    expect(r.status).toBe(401);
    for (const chamada of rpc.mock.calls) {
      expect(JSON.stringify(chamada)).not.toContain(codigo);
      expect(chamada[1]).toMatchObject({ p_hash: hashDoCodigo(codigo), p_escopo: "leitura" });
    }
  });

  it("sem escopo: 403; migracao ausente: 503", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    const cartoes = await import("@/app/api/agent/cartoes/route");
    expect((await cartoes.GET(com("https://x/api/agent/cartoes"))).status).toBe(403);

    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    const metas = await import("@/app/api/agent/metas/route");
    expect((await metas.GET(com("https://x/api/agent/metas"))).status).toBe(503);
  });

  it("parametro invalido: 400 antes de chamar o banco", async () => {
    const lancamentos = await import("@/app/api/agent/lancamentos/route");
    for (const url of [
      "https://x/api/agent/lancamentos?mes=2026-13",
      "https://x/api/agent/lancamentos?limite=9999",
      "https://x/api/agent/lancamentos?de=2026-12-10&ate=2026-12-01",
      "https://x/api/agent/lancamentos?pessoa=nao-e-uuid",
      "https://x/api/agent/lancamentos?de=2024-01-01&ate=2026-12-01",
    ]) {
      expect((await lancamentos.GET(com(url))).status, url).toBe(400);
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("lancamentos: linhas do banco viram resposta com nomes e centavos", async () => {
    const linha = {
      id: "00000000-0000-4000-8000-000000000001", house_id: "casa", invoice_id: null,
      card_id: "cartao1", member_id: null, is_joint: false, date: "2026-12-02",
      invoice_month: "2026-12-01", description: "MERCADO", merchant_original: "MERCADO",
      merchant_normalized: "MERCADO", merchant_alias: null, amount: "200.00", currency: "BRL",
      original_amount: null, original_currency: null, type: "expense", origin: "invoice",
      status: "confirmed", category_id: "mer", subcategory_id: null, note: null,
      receipt_url: null, visibility: "individual", split_type: "none", split_percentage: null,
      installment_current: null, installment_total: null, installment_value: null,
      calendar_event_id: null, event_link_decided: false, recurring_id: null,
      reconciled_with_id: null, is_hidden: false, is_reconciled: false,
      created_by: null, created_at: "2026-12-02T00:00:00Z", updated_at: "2026-12-02T00:00:00Z",
    };
    rpc.mockImplementation(async (nome: string) => {
      if (nome === "agente_transacoes") return { data: [linha], error: null };
      if (nome === "agente_categorias")
        return { data: [{ id: "mer", house_id: "casa", name: "Mercado", color: "#000", icon: null, parent_id: null, is_active: true, excluded_from_totals: false, kind: "expense", sort_order: 0 }], error: null };
      if (nome === "agente_cartoes")
        return { data: [{ id: "cartao1", house_id: "casa", name: "Nubank", institution: null, last_four: "1234", brand: null, owner_id: null, closing_day: 3, due_day: 10, credit_limit: null, is_active: true }], error: null };
      if (nome === "agente_membros") return { data: [], error: null };
      return { data: [], error: null };
    });
    const { GET } = await import("@/app/api/agent/lancamentos/route");
    const r = await GET(com("https://x/api/agent/lancamentos?mes=2026-12"));
    expect(r.status).toBe(200);
    const corpo = await r.json();
    expect(corpo.total).toBe(1);
    expect(corpo.lancamentos[0]).toMatchObject({
      descricao: "MERCADO",
      valorCents: 20_000,
      categoria: "Mercado",
      cartao: "Nubank",
      cartaoFinal: "1234",
      visibility: "individual",
    });
    expect(rpc).toHaveBeenCalledWith(
      "agente_transacoes",
      expect.objectContaining({ p_de: "2026-12-01", p_ate: "2026-12-01", p_escopo: "leitura" }),
    );
  });
});
