import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

/**
 * Salvar um lancamento grava UMA vez - pedido da casa: "o app nao mostra
 * confirmacao nem fecha, o usuario clica varias vezes e ele importa varias
 * vezes".
 *
 * O que guarda: enquanto salva, o botao diz "Salvando…" e fica travado (o
 * rodape fica fora do <form>, e `useFormStatus` nao via o envio); um
 * segundo clique ou Enter nao manda de novo; quando volta, a janela fecha
 * com a confirmacao.
 */

let terminar: (r: { ok: true }) => void = () => {};
const createTransaction = vi.fn(
  () =>
    new Promise<{ ok: true }>((resolve) => {
      terminar = resolve;
    }),
);
vi.mock("@/actions/transactions", () => ({
  createTransaction: (...a: unknown[]) => createTransaction(...(a as [])),
  updateTransaction: vi.fn(),
}));
vi.mock("@/actions/jev", () => ({ suggestCategoryFromText: vi.fn(async () => ({})) }));
const toastSuccess = vi.fn();
vi.mock("sonner", () => ({ toast: { success: (...a: unknown[]) => toastSuccess(...a), error: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const { TransactionFormDialog } = await import("@/components/transactions/transaction-form");

describe("salvar um lançamento", () => {
  it("trava enquanto salva, ignora o segundo clique e fecha com a confirmação", async () => {
    const onOpenChange = vi.fn();
    render(<TransactionFormDialog open onOpenChange={onOpenChange} categories={[]} cards={[]} members={[]} defaultMonth="2026-12" />);
    fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: "Padaria" } });
    fireEvent.change(screen.getByLabelText("Valor"), { target: { value: "25,90" } });

    const botao = screen.getByRole("button", { name: "Adicionar" });
    await act(async () => {
      fireEvent.click(botao);
    });
    // Enquanto o servidor nao responde: travado e dizendo o que faz.
    const travado = screen.getByRole("button", { name: "Salvando…" }) as HTMLButtonElement;
    expect(travado.disabled).toBe(true);

    // Um segundo envio (clique ou Enter) nao chega ao servidor.
    await act(async () => {
      fireEvent.click(travado);
      fireEvent.submit(document.getElementById("transaction-form")!);
    });
    expect(createTransaction).toHaveBeenCalledTimes(1);

    await act(async () => {
      terminar({ ok: true });
    });
    expect(toastSuccess).toHaveBeenCalledWith("Lançamento adicionado.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(createTransaction).toHaveBeenCalledTimes(1);
  });
});
