import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

/**
 * Os chips do filtro quebram em linhas - pedido da casa: "o filtro nao
 * permite ver os valores do lado". A rolagem lateral sem barra escondia o
 * terceiro cartao e as categorias depois da quinta; no computador, sem
 * gesto de arrastar, nao havia como chegar nelas.
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/extratos",
  useSearchParams: () => new URLSearchParams(),
}));

const { FilterChips } = await import("@/components/filter-chips");

describe("filtro em chips", () => {
  it("quebra em linhas, sem rolagem lateral escondida, com alvo de toque de 44px", () => {
    const categorias = ["Sem categoria", "Dori", "Casa", "Alimentação", "Lazer", "Transporte", "Saúde"].map((label, i) => ({ value: `c${i}`, label }));
    render(<FilterChips param="categoria" label="Filtrar por categoria" active={null} allLabel="Todas as categorias" options={categorias} />);
    const grupo = screen.getByRole("group", { name: "Filtrar por categoria" });
    expect(grupo.className).toContain("flex-wrap");
    expect(grupo.className).not.toContain("overflow-x-auto");
    const chips = screen.getAllByRole("button");
    expect(chips).toHaveLength(8);
    for (const chip of chips) expect(chip.className).toContain("min-h-11");
  });
});
