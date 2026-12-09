import Link from "next/link";
import { ArrowRight, Check, CircleAlert } from "lucide-react";
import {
  listBudgets,
  listCategories,
  listRecurrences,
  listTransactions,
} from "@/data/queries";
import { budgetProgress, committedInstallments } from "@/domain/finance";
import { installmentsDueIn, installmentSeries, reconcileRecurrences } from "@/domain/forecast";
import { addMonths, monthLabel, monthShortLabel } from "@/domain/month";
import { formatCents, toCents } from "@/lib/money";
import { Card, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/states";
import { cn } from "@/lib/utils";
import type { MonthKey } from "@/domain/types";

export function PanelsSkeleton() {
  return (
    <>
      {Array.from({ length: 3 }, (_, i) => (
        <Card key={i}>
          <Skeleton className="h-5 w-40" />
          <div className="mt-3 space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        </Card>
      ))}
    </>
  );
}

function SeeAll({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="flex items-center gap-1 text-corpo text-brand hover:underline"
    >
      {label} <ArrowRight className="size-3" aria-hidden />
    </Link>
  );
}

/**
 * Painéis do mês no Início (secao 7).
 *
 * Tudo aqui é leitura resumida do que tem tela própria: recorrências e
 * parcelas vivem em Análise, orçamentos em Orçamentos.
 * O Início mostra o suficiente para decidir se vale entrar, e leva para lá.
 */
export async function MonthPanels({
  houseId,
  month,
  excludeCategoryIds,
}: {
  houseId: string;
  month: MonthKey;
  /** Categorias fora dos totais da casa. Vem de `houseView`. */
  excludeCategoryIds: string[];
}) {
  const [monthTransactions, history, recurrences, budgets, categories] =
    await Promise.all([
      listTransactions(houseId, { month, excludeCategoryIds }),
      listTransactions(houseId, {
        fromMonth: addMonths(month, -12),
        toMonth: month,
      excludeCategoryIds,
        limit: 3000,
      }),
      listRecurrences(houseId),
      listBudgets(houseId, month),
      listCategories(houseId),
    ]);

  const matches = reconcileRecurrences(recurrences, history, month);
  const missing = matches.filter((m) => m.status === "missing");
  const divergent = matches.filter((m) => m.status === "divergent");
  const confirmed = matches.filter((m) => m.status === "confirmed");
  const recurringTotal = matches.reduce((s, m) => s + m.expectedCents, 0);

  const series = installmentSeries(history, month);
  const committed = committedInstallments(history, month, 3).map((c) => ({
    month: c.month,
    // A parcela futura não existe como lançamento ainda: vem da projeção da
    // série, não da soma de linhas que ainda não foram importadas.
    totalCents: installmentsDueIn(series, c.month),
  }));
  const committedTotal = committed.reduce((s, c) => s + c.totalCents, 0);

  // Conciliação: o que a fatura cobra além do consumo (secao 7).
  const fees = monthTransactions.filter((t) => t.type === "fee");
  const refunds = monthTransactions.filter((t) => t.type === "refund");
  const feeCents = fees.reduce((s, t) => s + toCents(t.amount), 0);
  const refundCents = refunds.reduce((s, t) => s + toCents(t.amount), 0);

  const spentByCategory = new Map<string | null, number>();
  for (const t of monthTransactions) {
    if (t.isHidden || t.categoryId === null) continue;
    const value =
      t.type === "expense" || t.type === "fee" || t.type === "adjustment"
        ? toCents(t.amount)
        : t.type === "refund"
          ? -toCents(t.amount)
          : 0;
    if (value === 0) continue;
    spentByCategory.set(
      t.categoryId,
      (spentByCategory.get(t.categoryId) ?? 0) + value,
    );
  }

  const budgetRows = budgets
    .map((b) => {
      const limitCents = toCents(b.limitAmount);
      const spentCents = spentByCategory.get(b.categoryId) ?? 0;
      return {
        name: categories.find((c) => c.id === b.categoryId)?.name ?? "Categoria",
        color: categories.find((c) => c.id === b.categoryId)?.color ?? "#8B8B94",
        progress: budgetProgress(spentCents, limitCents, month),
      };
    })
    .sort((a, b) => b.progress.ratio - a.progress.ratio);

  return (
    <>
      <Card>
        <CardHeader nivel={3}
          title="Assinaturas e recorrências"
          description={
            matches.length > 0
              ? `${formatCents(recurringTotal)} previstos por mês.`
              : undefined
          }
          action={<SeeAll href="/analise#proximos-meses" label="Ver todas" />}
        />
        {matches.length === 0 ? (
          <p className="text-corpo text-ink-faint">
            Nenhuma recorrência cadastrada. Aluguel, assinaturas e mensalidades
            entram em Análise.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {[
              missing.length > 0
                ? {
                    key: "missing",
                    tone: "text-danger",
                    Icon: CircleAlert,
                    text: `${missing.length} não apareceu(ram) neste mês`,
                  }
                : null,
              divergent.length > 0
                ? {
                    key: "divergent",
                    tone: "text-attention",
                    Icon: CircleAlert,
                    text: `${divergent.length} veio(vieram) com valor diferente`,
                  }
                : null,
              confirmed.length > 0
                ? {
                    key: "confirmed",
                    tone: "text-positive",
                    Icon: Check,
                    text: `${confirmed.length} conferida(s) e no valor esperado`,
                  }
                : null,
            ]
              .filter((x) => x !== null)
              .map((row) => (
                <li key={row.key} className="flex items-center gap-2 text-corpo">
                  <row.Icon className={cn("size-3.5 shrink-0", row.tone)} aria-hidden />
                  <span className="text-ink-muted">{row.text}</span>
                </li>
              ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader nivel={3}
          title="Parcelas comprometidas"
          description="Próximos três meses."
          action={<SeeAll href="/analise#parcelas" label="Detalhes" />}
        />
        {committedTotal === 0 ? (
          <p className="text-corpo text-ink-faint">
            Nenhuma parcela em aberto nos próximos meses.
          </p>
        ) : (
          <ul className="grid grid-cols-3 gap-2">
            {committed.map((c) => (
              <li
                key={c.month}
                className="rounded-(--radius-control) bg-surface-2 px-3 py-2.5 text-center"
              >
                <p className="text-legenda uppercase tracking-[0.08em] text-ink-faint">
                  {monthShortLabel(c.month)}
                </p>
                <p className="tabular mt-1 text-corpo font-semibold text-ink">
                  {formatCents(c.totalCents)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader nivel={3}
          title="Conciliação"
          description="Estornos, IOF, tarifas e anuidade."
        />
        {fees.length === 0 && refunds.length === 0 ? (
          <p className="text-corpo text-ink-faint">
            Nenhuma tarifa nem estorno em {monthLabel(month)}.
          </p>
        ) : (
          <dl className="grid grid-cols-2 gap-2">
            <div className="rounded-(--radius-control) bg-surface-2 px-3 py-2.5">
              <dt className="text-legenda text-ink-faint">
                Tarifas ({fees.length})
              </dt>
              <dd className="tabular mt-0.5 text-corpo font-medium text-danger">
                {formatCents(feeCents)}
              </dd>
            </div>
            <div className="rounded-(--radius-control) bg-surface-2 px-3 py-2.5">
              <dt className="text-legenda text-ink-faint">
                Estornos ({refunds.length})
              </dt>
              <dd className="tabular mt-0.5 text-corpo font-medium text-positive">
                −{formatCents(refundCents)}
              </dd>
            </div>
          </dl>
        )}
      </Card>

      <Card>
        <CardHeader nivel={3}
          title="Orçamentos"
          description={
            budgetRows.length > 0
              ? `${budgetRows.filter((r) => r.progress.isOver).length} estourado(s) de ${budgetRows.length}.`
              : undefined
          }
          action={<SeeAll href={`/orcamentos?mes=${month}`} label="Definir" />}
        />
        {budgetRows.length === 0 ? (
          <p className="text-corpo text-ink-faint">
            Nenhum limite de gasto ainda. Defina em Categorias ou em Orçamentos: vale de um mês em diante.
          </p>
        ) : (
          <ul className="space-y-2">
            {budgetRows.slice(0, 4).map((row) => (
              <li key={row.name}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: row.color }}
                      aria-hidden
                    />
                    <span className="truncate text-corpo text-ink">
                      {row.name}
                    </span>
                  </span>
                  <span className="tabular shrink-0 text-corpo text-ink-muted">
                    {formatCents(row.progress.spentCents)}
                    <span className="text-ink-faint">
                      {" / "}
                      {formatCents(row.progress.limitCents)}
                    </span>
                  </span>
                </div>
                {/* A cor e a da categoria, como em todo o app; a situacao vem
                    escrita, e o vermelho fica so para quem passou. */}
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3">
                  <span
                    className={cn("block h-full rounded-full", row.progress.isOver && "bg-danger-fill")}
                    style={{
                      width: `${Math.min(100, row.progress.ratio * 100)}%`,
                      ...(row.progress.isOver ? {} : { backgroundColor: row.color }),
                    }}
                  />
                </div>
                {row.progress.isOver ? (
                  <p className="mt-1 text-legenda font-semibold text-danger">Passou do limite</p>
                ) : row.progress.isWarning ? (
                  <p className="mt-1 text-legenda font-semibold text-attention">Perto do limite</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

    </>
  );
}
