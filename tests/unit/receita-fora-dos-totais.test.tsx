import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { summarizeMonth, withoutExcludedCategories } from "@/domain/finance";
import { nomesForaDosTotais } from "@/domain/categorias";
import type { Category, Transaction } from "@/domain/types";

/**
 * Pedido da casa: "ele mostra um saldo falso quando nao considera os custos
 * da TSH; ele deveria nao considerar as receitas dela tambem".
 *
 * O que guarda: a receita marcada fora dos totais sai do saldo junto com o
 * gasto; a tela diz "sem TSH" uma vez so, mesmo com os dois lados marcados;
 * e a categoria de receita tem o olho, como a de gasto.
 */

const setCategoryExcludedFromTotals = vi.fn(async () => ({}));
vi.mock("@/actions/categories", () => ({
  countCategoryUsage: vi.fn(),
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: vi.fn(),
  setCategoryExcludedFromTotals: (...a: unknown[]) => setCategoryExcludedFromTotals(...(a as [])),
}));
vi.mock("@/actions/budgets", () => ({ definirLimiteDaCategoria: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

let seq = 0;
function tx(partial: Partial<Transaction>): Transaction {
  seq += 1;
  return {
    id: `t${seq}`, houseId: "casa", invoiceId: null, cardId: null, memberId: null, isJoint: false,
    date: "2026-11-10", invoiceMonth: "2026-11", description: "x", merchantOriginal: null,
    merchantNormalized: null, merchantAlias: null, amount: 100, currency: "BRL", originalAmount: null,
    originalCurrency: null, type: "expense", origin: "manual", status: "confirmed", categoryId: null,
    subcategoryId: null, note: null, receiptUrl: null, visibility: "shared", splitType: "none",
    splitPercentage: null, installment: null, recurringId: null, reconciledWithId: null,
    calendarEventId: null, eventLinkDecided: false, isHidden: false, isReconciled: false,
    createdBy: null, createdAt: "2026-11-10T00:00:00Z", updatedAt: "2026-11-10T00:00:00Z",
    ...partial,
  };
}

function cat(partial: Partial<Category>): Category {
  return {
    id: "c", houseId: "casa", name: "C", color: "#888888", icon: null, parentId: null,
    isActive: true, kind: "expense", excludedFromTotals: false, ...partial,
  };
}

describe("saldo sem a empresa", () => {
  const novembro = [
    tx({ type: "income", amount: 10591.13, categoryId: "outras", description: "MCAA Dividendos" }),
    tx({ type: "income", amount: 3249.65, categoryId: "tsh-receita", description: "TSH - Dividendos" }),
    tx({ type: "expense", amount: 1200, categoryId: "tsh-gasto", description: "Software TSH" }),
    tx({ type: "expense", amount: 800, categoryId: "mercado", description: "Mercado" }),
  ];

  it("tira a receita da empresa junto com o custo", () => {
    const fora = ["tsh-gasto", "tsh-receita"];
    const s = summarizeMonth(withoutExcludedCategories(novembro, fora), "2026-11");
    expect(s.incomeCents).toBe(1059113);
    expect(s.spentCents).toBe(80000);
    expect(s.balanceCents).toBe(1059113 - 80000);
  });

  it("vendo tudo, os dois lados voltam", () => {
    const s = summarizeMonth(withoutExcludedCategories(novembro, []), "2026-11");
    expect(s.incomeCents).toBe(1059113 + 324965);
    expect(s.spentCents).toBe(200000);
  });
});

describe("nomesForaDosTotais", () => {
  it("o gasto e a receita com o mesmo nome viram um nome só", () => {
    expect(nomesForaDosTotais([{ name: "TSH" }, { name: "tsh " }, { name: "Empresa" }])).toEqual(["TSH", "Empresa"]);
  });
});

describe("olho na categoria de receita", () => {
  it("a receita também pode sair dos totais", async () => {
    const { CategoriesManager } = await import("@/components/categories/categories-manager");
    render(
      <CategoriesManager
        categories={[
          cat({ id: "tsh-gasto", name: "TSH", excludedFromTotals: true }),
          cat({ id: "tsh-receita", name: "TSH", kind: "income" }),
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: "Fazer TSH contar nos totais da casa" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tirar TSH dos totais da casa" }));
    await vi.waitFor(() => expect(setCategoryExcludedFromTotals).toHaveBeenCalledWith("tsh-receita", true));
  });
});
