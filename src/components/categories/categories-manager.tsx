"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Eye, EyeOff, Pencil, Plus, Trash2 } from "lucide-react";
import { LimiteDaCategoria } from "./limite-da-categoria";
import {
  countCategoryUsage,
  deleteCategory,
  setCategoryExcludedFromTotals,
} from "@/actions/categories";
import { CategoryFormDialog } from "./category-form";
import { Button } from "@/components/ui/button";
import { Card as Panel, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/states";
import type { Category, CategoryKind } from "@/domain/types";

export function CategoriesManager({
  categories,
  limites = {},
  mes,
}: {
  categories: Category[];
  /** O limite de gasto que vale no mes, por categoria (centavos). */
  limites?: Record<string, number>;
  /** O mes a partir do qual um limite novo vale. */
  mes?: string;
}) {
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Category | undefined>();
  const [parentFor, setParentFor] = useState<string | undefined>();
  const [kindFor, setKindFor] = useState<CategoryKind>("expense");
  const [deleting, setDeleting] = useState<Category | undefined>();
  const [usage, setUsage] = useState<string | undefined>();
  const [pending, startTransition] = useTransition();

  const parents = categories.filter((c) => c.parentId === null);
  const gastos = parents.filter((c) => c.kind === "expense");
  const receitas = parents.filter((c) => c.kind === "income");
  const childrenOf = (id: string) => categories.filter((c) => c.parentId === id);

  function toggleTotals(category: Category) {
    const fora = !category.excludedFromTotals;
    startTransition(async () => {
      const result = await setCategoryExcludedFromTotals(category.id, fora);
      if (result.error) toast.error(result.error);
      else {
        toast.success(
          fora
            ? `${category.name} saiu dos totais da casa.`
            : `${category.name} voltou a contar nos totais.`,
        );
      }
    });
  }

  function openNew(kind: CategoryKind, parentId?: string) {
    setEditing(undefined);
    setParentFor(parentId);
    setKindFor(kind);
    setFormOpen(true);
  }

  function openEdit(category: Category) {
    setEditing(category);
    setParentFor(undefined);
    setKindFor(category.kind);
    setFormOpen(true);
  }

  /**
   * Antes de confirmar a exclusão, dizer o que ela vai atingir.
   *
   * Excluir uma categoria não apaga lançamento nenhum - eles só ficam sem
   * categoria - mas apaga o orçamento dela e as subcategorias. O casal
   * precisa saber disso antes, não depois.
   */
  function askDelete(category: Category) {
    setUsage(undefined);
    setDeleting(category);
    startTransition(async () => {
      const counts = await countCategoryUsage(category.id);
      const parts = [
        counts.transactions > 0
          ? `${counts.transactions} lançamento(s) ficarão sem categoria`
          : null,
        counts.children > 0
          ? `${counts.children} subcategoria(s) serão excluídas junto`
          : null,
        counts.budgets > 0 ? `${counts.budgets} orçamento(s) serão excluídos` : null,
      ].filter(Boolean);
      setUsage(
        parts.length > 0
          ? `${parts.join("; ")}.`
          : "Nada usa esta categoria hoje.",
      );
    });
  }

  function confirmDelete() {
    if (!deleting) return;
    startTransition(async () => {
      const result = await deleteCategory(deleting.id);
      if (result.error) toast.error(result.error);
      else toast.success("Categoria excluída.");
      setDeleting(undefined);
    });
  }

  function lista(itens: Category[], kind: CategoryKind) {
    return (
      <>
        {itens.length === 0 ? (
          <EmptyState
            title="Nenhuma categoria"
            description={
              kind === "income"
                ? "Crie as categorias de receita: salário, pró-labore, bolsa…"
                : "Crie as categorias que fizerem sentido para vocês."
            }
            action={
              <Button size="sm" onClick={() => openNew(kind)}>
                <Plus aria-hidden /> Criar categoria
              </Button>
            }
          />
        ) : (
          <ul className="space-y-1.5">
            {itens.map((parent) => {
              const children = childrenOf(parent.id);
              return (
                <li key={parent.id}>
                  <div className="flex flex-wrap items-center gap-x-3 rounded-(--radius-control) bg-surface-2 px-3 py-2.5">
                    <span
                      className="size-3 shrink-0 rounded-full"
                      style={{ backgroundColor: parent.color }}
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <span className="block truncate text-corpo text-ink">
                        {parent.name}
                        {parent.excludedFromTotals ? (
                          <span className="ml-2 rounded-full bg-surface-3 px-2 py-0.5 align-middle text-legenda font-normal text-ink-faint">
                            fora dos totais
                          </span>
                        ) : null}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center">
                      {/*
                        Só categoria de primeiro nível recebe a marca: o corte
                        é sobre o que a casa considera gasto seu, e dividir
                        isso dentro de uma categoria criaria um total que não
                        fecha com a soma das partes. Receita também tem o olho:
                        a empresa que sai dos totais leva junto o dinheiro que
                        entra por ela, senão o saldo conta a receita e esquece
                        o custo.
                      */}
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={pending}
                        aria-label={
                          parent.excludedFromTotals
                            ? `Fazer ${parent.name} contar nos totais da casa`
                            : `Tirar ${parent.name} dos totais da casa`
                        }
                        title={
                          parent.excludedFromTotals
                            ? "Fora dos totais da casa"
                            : "Conta nos totais da casa"
                        }
                        onClick={() => toggleTotals(parent)}
                      >
                        {parent.excludedFromTotals ? (
                          <EyeOff aria-hidden />
                        ) : (
                          <Eye aria-hidden />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Adicionar subcategoria em ${parent.name}`}
                        onClick={() => openNew(kind, parent.id)}
                      >
                        <Plus aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Editar ${parent.name}`}
                        onClick={() => openEdit(parent)}
                      >
                        <Pencil aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Excluir ${parent.name}`}
                        onClick={() => askDelete(parent)}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </div>
                    {/* Limite e de gasto: so as categorias de gasto, e so as de
                        primeiro nivel. Linha propria, com a largura toda. */}
                    {kind === "expense" && mes ? (
                      <div className="basis-full pl-6">
                        <LimiteDaCategoria
                          categoryId={parent.id}
                          nome={parent.name}
                          limiteCents={limites[parent.id] ?? 0}
                          mes={mes}
                        />
                      </div>
                    ) : null}
                  </div>

                  {children.length > 0 ? (
                    <ul className="ml-4 mt-1.5 space-y-1.5 border-l border-line pl-3">
                      {children.map((child) => (
                        <li
                          key={child.id}
                          className="flex items-center gap-3 rounded-(--radius-control) bg-surface-2 px-3 py-2"
                        >
                          <span
                            className="size-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: child.color }}
                            aria-hidden
                          />
                          <span className="min-w-0 flex-1 truncate text-corpo text-ink-muted">
                            {child.name}
                          </span>
                          <div className="flex shrink-0 items-center">
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Editar ${child.name}`}
                              onClick={() => openEdit(child)}
                            >
                              <Pencil aria-hidden />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Excluir ${child.name}`}
                              onClick={() => askDelete(child)}
                            >
                              <Trash2 aria-hidden />
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </>
    );
  }

  return (
    <>
      <Panel>
        <CardHeader
          title="Categorias de gasto"
          description="Todas editáveis e removíveis, inclusive as iniciais. O olho tira a categoria dos totais da casa — útil para gasto de trabalho que passa no cartão pessoal."
          action={
            <Button size="sm" onClick={() => openNew("expense")}>
              <Plus aria-hidden /> Nova
            </Button>
          }
        />

        {lista(gastos, "expense")}
      </Panel>

      <Panel>
        <CardHeader
          title="Categorias de receita"
          description="Para o dinheiro que entra: salário, pró-labore, bolsa. Aparecem só quando o lançamento é uma receita."
          action={
            <Button size="sm" onClick={() => openNew("income")}>
              <Plus aria-hidden /> Nova
            </Button>
          }
        />
        {lista(receitas, "income")}
      </Panel>

      <CategoryFormDialog
        key={editing?.id ?? `novo:${kindFor}:${parentFor ?? "raiz"}`}
        open={formOpen}
        onOpenChange={setFormOpen}
        category={editing}
        parents={kindFor === "income" ? receitas : gastos}
        defaultParentId={parentFor}
        kind={kindFor}
      />

      <ConfirmDialog
        open={deleting !== undefined}
        onOpenChange={(open) => {
          if (!open) setDeleting(undefined);
        }}
        title="Excluir categoria"
        itemLabel={deleting?.name ?? ""}
        description={usage ?? "Verificando o que usa esta categoria…"}
        pending={pending}
        onConfirm={confirmDelete}
      />
    </>
  );
}
