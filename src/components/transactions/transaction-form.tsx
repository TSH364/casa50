"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { createTransaction, updateTransaction } from "@/actions/transactions";
import { suggestCategoryFromText } from "@/actions/jev";
import type { CategorySuggestion } from "@/actions/jev";
import { probabilityLabel } from "@/domain/jev";
import { parseAmountCents } from "@/lib/money";
import type { FormState } from "@/actions/shared";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { addMonths, dataPadraoNoMes, isMonthKey, monthLabel, monthOf } from "@/domain/month";
import { DOS_DOIS } from "@/domain/schemas";
import { categoriasDoLado, ladoDoTipo } from "@/domain/categorias";
import { dataDoModelo, type ModeloDeReceita } from "@/domain/receitas-do-mes";
import { formatBRL } from "@/lib/money";
import type { Card, Category, Transaction } from "@/domain/types";
import type { MemberSummary } from "@/lib/houses";

/**
 * PIX e dinheiro nao sao tipos proprios: sao formas de pagamento. Uma
 * despesa paga em PIX e uma `expense` sem cartao. Criar um tipo para cada
 * meio de pagamento faria os totais precisarem somar categorias que na
 * verdade sao a mesma coisa.
 */
/**
 * Gasto e receita sao 99% dos lancamentos a mao: ficam como dois botoes no
 * topo. Os outros tipos moram em "Outro". Antes era um seletor generico com
 * "Despesa" marcado - quem lancava uma receita nao via o campo, e ela entrava
 * como gasto.
 */
const OUTROS_TIPOS = [
  { value: "payment", label: "Pagamento de fatura" },
  { value: "refund", label: "Estorno" },
  { value: "fee", label: "Tarifa" },
  { value: "adjustment", label: "Ajuste" },
];

const VISIBILITY = [
  { value: "shared", label: "Compartilhado" },
  { value: "individual", label: "Individual" },
];

function todayIso() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * Os botoes do rodape. Ficam FORA do <form> (o rodape da janela e outra
 * regiao), entao `useFormStatus` nunca via o envio: o botao nao travava nem
 * dizia "Salvando…", e quem clicava de novo gravava o lancamento duas vezes.
 * O estado vem do `useActionState` do formulario.
 */
function Footer({ isEdit, pending }: { isEdit: boolean; pending: boolean }) {
  return (
    <div className="flex gap-2">
      <DialogClose
        type="button"
        disabled={pending}
        className="min-h-11 flex-1 rounded-(--radius-control) border border-line-strong text-sm text-ink transition-colors hover:bg-surface-2 disabled:opacity-50"
      >
        Cancelar
      </DialogClose>
      <button
        type="submit"
        form="transaction-form"
        disabled={pending}
        aria-busy={pending}
        className="min-h-11 flex-1 rounded-(--radius-control) bg-brand text-sm font-medium text-on-brand transition-colors hover:bg-brand/90 disabled:opacity-50"
      >
        {pending ? "Salvando…" : isEdit ? "Salvar alterações" : "Adicionar"}
      </button>
    </div>
  );
}

export function TransactionFormDialog({
  open,
  onOpenChange,
  transaction,
  categories,
  cards,
  members,
  defaultMonth,
  modelos = [],
  modelo: modeloInicial,
  rascunho,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  transaction?: Transaction;
  categories: Category[];
  cards: Card[];
  members: MemberSummary[];
  defaultMonth: string;
  /** Receitas de todo mes: viram atalhos "Preencher com" numa receita nova. */
  modelos?: ModeloDeReceita[];
  /** Abre ja preenchido com esta receita (o "Lancar" de uma que falta no mes). */
  modelo?: ModeloDeReceita;
  /** Lancamento novo ja preenchido com isto (a conta que o secretario achou no e-mail). */
  rascunho?: Partial<Transaction>;
  /** Avisado quando o lancamento foi salvo (fechar sem salvar nao avisa). */
  onSaved?: () => void;
}) {
  const isEdit = transaction !== undefined;
  // O modelo escolhido; trocar remonta o <form> para os campos nao
  // controlados (descricao, valor, quem recebeu) pegarem os valores dele.
  const [modelo, setModelo] = useState<ModeloDeReceita | undefined>(isEdit ? undefined : modeloInicial);
  const mesInicial = isMonthKey(defaultMonth) ? defaultMonth : monthOf(todayIso());
  const inicial: Partial<Transaction> | undefined =
    transaction ??
    (modelo
      ? {
          type: "income",
          description: modelo.description,
          amount: modelo.amount,
          date: dataDoModelo(modelo, mesInicial),
          categoryId: modelo.categoryId,
          subcategoryId: modelo.subcategoryId,
          memberId: modelo.memberId,
          isJoint: modelo.isJoint,
          visibility: modelo.visibility,
        }
      : rascunho);
  const action = isEdit
    ? updateTransaction.bind(null, transaction.id)
    : createTransaction;
  const [state, formAction, salvando] = useActionState<FormState, FormData>(action, {});
  // Trava de envio: clique duplo rapido (ou Enter) dispara antes de o
  // `salvando` chegar na tela. Solta quando a resposta volta - com erro, a
  // casa corrige e envia de novo; com sucesso, a janela fecha.
  const enviando = useRef(false);
  useEffect(() => {
    enviando.current = false;
  }, [state]);

  const [categoryId, setCategoryId] = useState(inicial?.categoryId ?? "");
  const [subcategoryId, setSubcategoryId] = useState(
    inicial?.subcategoryId ?? "",
  );
  const [visibility, setVisibility] = useState(inicial?.visibility ?? "shared");
  const [tipo, setTipo] = useState<string>(inicial?.type ?? "expense");
  const receita = tipo === "income";
  const outro = tipo !== "expense" && tipo !== "income";
  // Lancamento novo nasce no mes que a tela esta mostrando, nao em hoje
  // (ver `dataPadraoNoMes`).
  const [date, setDate] = useState(
    inicial?.date ?? (isMonthKey(defaultMonth) ? dataPadraoNoMes(defaultMonth, todayIso()) : todayIso()),
  );

  function preencherCom(m: ModeloDeReceita) {
    setModelo(m);
    setTipo("income");
    setCategoryId(m.categoryId ?? "");
    setSubcategoryId(m.subcategoryId ?? "");
    setVisibility(m.visibility);
    // Mantem o mes que ja esta no formulario; so o dia vem do modelo.
    setDate(dataDoModelo(m, monthOf(date)));
    setSugestao(null);
  }
  // Sugestao de categoria pela descricao. So em lancamento NOVO e com a
  // categoria vazia: editar um lancamento nao pode trocar o que alguem ja
  // escolheu.
  const [sugestao, setSugestao] = useState<(CategorySuggestion & { aplicada?: boolean }) | null>(null);
  const [sugerindo, startSugestao] = useTransition();

  function sugerir(descricao: string, amountRaw: string) {
    // A sugestao aprende com gastos: numa receita ela proporia "Mercado".
    if (isEdit || tipo !== "expense" || categoryId !== "" || descricao.trim().length < 3) return;
    const cents = parseAmountCents(amountRaw);
    startSugestao(async () => {
      const r = await suggestCategoryFromText({
        description: descricao,
        ...(cents !== null && cents > 0 ? { amountCents: cents } : {}),
      }).catch(() => ({}) as CategorySuggestion);
      if (!r.categoryId) {
        setSugestao(null);
        return;
      }
      // Regra da casa e loja conhecida sao decisoes ja tomadas: entram
      // direto. Palpite do Jev espera o toque em "Usar".
      if (r.via !== "jev") {
        setCategoryId(r.categoryId);
        setSubcategoryId(r.subcategoryId ?? "");
        setSugestao({ ...r, aplicada: true });
      } else {
        setSugestao(r);
      }
    });
  }

  useEffect(() => {
    if (state.ok) {
      toast.success(isEdit ? "Lançamento atualizado." : "Lançamento adicionado.");
      onSaved?.();
      onOpenChange(false);
    }
  }, [state.ok, isEdit, onOpenChange, onSaved]);

  const err = state.fieldErrors ?? {};
  // Receita escolhe entre Salario, Pro-labore...; gasto entre Mercado, Lazer...
  // O que o lancamento ja tem fica, mesmo que seja do outro lado.
  const doLado = categoriasDoLado(categories, ladoDoTipo(tipo), [
    transaction?.categoryId,
    transaction?.subcategoryId,
  ]);
  const parents = doLado.filter((c) => c.parentId === null);
  const children = doLado.filter((c) => c.parentId === categoryId);

  function mudarTipo(novo: string) {
    setTipo(novo);
    // Categoria de gasto numa receita (ou o contrario) nao serve: limpa.
    const atual = categories.find((c) => c.id === categoryId);
    if (atual && atual.kind !== ladoDoTipo(novo)) {
      setCategoryId("");
      setSubcategoryId("");
      setSugestao(null);
    }
  }

  // O mês da fatura raramente é o da compra: uma compra depois do fechamento
  // cai na fatura seguinte. Oferecemos os três meses em torno da data.
  const baseMonth = monthOf(date);
  const monthOptions = [-1, 0, 1].map((delta) => {
    const month = addMonths(baseMonth, delta);
    return { value: month, label: monthLabel(month) };
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={isEdit ? "Editar lançamento" : receita ? "Nova receita" : "Novo lançamento"}
        footer={<Footer isEdit={isEdit} pending={salvando} />}
      >
        <form
          key={modelo?.chave ?? "novo"}
          id="transaction-form"
          action={formAction}
          onSubmit={(e) => {
            if (enviando.current || salvando) {
              e.preventDefault();
              return;
            }
            enviando.current = true;
          }}
          aria-busy={salvando}
          className="space-y-4"
          noValidate
        >
          <input type="hidden" name="type" value={tipo} />
          <div role="radiogroup" aria-label="Tipo de lançamento" className="grid grid-cols-3 gap-2">
            {[
              { value: "expense", label: "Gasto" },
              { value: "income", label: "Receita" },
              { value: outro ? tipo : "payment", label: "Outro" },
            ].map((op) => {
              const ativo = op.label === "Outro" ? outro : tipo === op.value;
              return (
                <button
                  key={op.label}
                  type="button"
                  role="radio"
                  aria-checked={ativo}
                  onClick={() => mudarTipo(op.value)}
                  className={
                    ativo
                      ? op.value === "income"
                        ? "min-h-11 rounded-(--radius-control) border border-positive bg-positive-soft text-sm font-medium text-ink"
                        : "min-h-11 rounded-(--radius-control) border border-brand bg-brand-soft text-sm font-medium text-ink"
                      : "min-h-11 rounded-(--radius-control) border border-line bg-surface-2 text-sm text-ink-muted hover:text-ink"
                  }
                >
                  {op.label}
                </button>
              );
            })}
          </div>
          {receita && !isEdit && modelos.length > 0 ? (
            /*
             * O salario entra quase igual todo mes: um toque preenche nome,
             * valor, categoria, quem recebeu e o dia do ultimo mes. A casa
             * so confere o valor e confirma.
             */
            <div>
              <p className="mb-1.5 text-legenda text-ink-muted">Preencher com uma receita de todo mês</p>
              <ul className="flex flex-wrap gap-1.5">
                {modelos.map((m) => (
                  <li key={m.chave}>
                    <button
                      type="button"
                      aria-pressed={modelo?.chave === m.chave}
                      onClick={() => preencherCom(m)}
                      className={
                        modelo?.chave === m.chave
                          ? "inline-flex min-h-9 items-center gap-1.5 rounded-full border border-info bg-info/10 px-3 text-legenda text-ink"
                          : "inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3 text-legenda text-ink hover:border-line-strong"
                      }
                    >
                      {m.description}
                      <span className="tabular text-info">{formatBRL(m.amount)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {outro ? (
            <Field label="Qual tipo" htmlFor="tipo-outro" error={err.type}>
              <Select
                id="tipo-outro"
                options={OUTROS_TIPOS}
                value={tipo}
                onChange={(e) => mudarTipo(e.target.value)}
              />
            </Field>
          ) : null}

          <Field label="Descrição" htmlFor="description" error={err.description}>
            <Input
              id="description"
              name="description"
              required
              maxLength={200}
              defaultValue={inicial?.description ?? ""}
              placeholder={receita ? "Salário, Pix recebido, reembolso…" : "Mercado, aluguel, jantar…"}
              aria-invalid={err.description ? true : undefined}
              onBlur={(e) => {
                const form = e.currentTarget.form;
                const valor = form?.elements.namedItem("amount") as HTMLInputElement | null;
                sugerir(e.currentTarget.value, valor?.value ?? "");
              }}
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Valor" htmlFor="amount" error={err.amount}>
              <Input
                id="amount"
                name="amount"
                inputMode="decimal"
                required
                defaultValue={inicial?.amount ?? ""}
                placeholder="0,00"
                className="tabular"
                aria-invalid={err.amount ? true : undefined}
              />
            </Field>
            <Field label={receita ? "Data em que entrou" : "Data"} htmlFor="date" error={err.date}>
              <Input
                id="date"
                name="date"
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                aria-invalid={err.date ? true : undefined}
              />
            </Field>
          </div>

          {receita ? (
            // Receita nao tem fatura: conta no mes em que o dinheiro entrou.
            <input type="hidden" name="invoiceMonth" value={monthOf(date)} />
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <Field
                label="Mês da fatura"
                htmlFor="invoiceMonth"
                error={err.invoiceMonth}
                hint="Compra após o fechamento cai na fatura seguinte."
              >
                <Select
                  id="invoiceMonth"
                  name="invoiceMonth"
                  options={monthOptions}
                  defaultValue={transaction?.invoiceMonth ?? defaultMonth}
                />
              </Field>
              <Field
                label="Cartão ou conta"
                htmlFor="cardId"
                error={err.cardId}
                hint="Deixe vazio para PIX ou dinheiro."
              >
                <Select
                  id="cardId"
                  name="cardId"
                  placeholder="Sem cartão"
                  defaultValue={transaction?.cardId ?? ""}
                  options={cards
                    .filter((c) => c.isActive || c.id === transaction?.cardId)
                    .map((c) => ({ value: c.id, label: c.name }))}
                />
              </Field>
            </div>
          )}

          {/* A subcategoria só aparece quando a categoria escolhida tem alguma.
              Antes ela ficava sempre visível e desabilitada - e como nenhuma
              das categorias iniciais tem filhas, era um campo permanentemente
              inútil ocupando metade da linha. */}
          <div className={children.length > 0 ? "grid grid-cols-2 gap-3" : ""}>
            <Field label="Categoria" htmlFor="categoryId" error={err.categoryId}>
              <Select
                id="categoryId"
                name="categoryId"
                placeholder="Sem categoria"
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  // A subcategoria pertencia à categoria anterior; mantê-la
                  // gravaria uma filha sob outro pai.
                  setSubcategoryId("");
                }}
                options={parents.map((c) => ({ value: c.id, label: c.name }))}
              />
              {sugerindo ? (
                <p className="mt-1 text-legenda text-ink-muted">Procurando a categoria…</p>
              ) : sugestao?.categoryId ? (
                sugestao.aplicada ? (
                  sugestao.categoryId === categoryId ? (
                    <p className="mt-1 text-legenda text-ink-muted">
                      {sugestao.via === "regra" ? "Pela regra da casa." : "Pelo nome da loja."}
                    </p>
                  ) : null
                ) : (
                  <button
                    type="button"
                    className="mt-1 inline-flex min-h-9 items-center rounded-full border border-brand/50 bg-brand-soft px-3 text-left text-legenda text-ink"
                    onClick={() => {
                      setCategoryId(sugestao.categoryId!);
                      setSubcategoryId(sugestao.subcategoryId ?? "");
                      setSugestao({ ...sugestao, aplicada: true });
                    }}
                  >
                    Usar {categories.find((c) => c.id === sugestao.categoryId)?.name}
                    {sugestao.subcategoryId
                      ? ` › ${categories.find((c) => c.id === sugestao.subcategoryId)?.name ?? ""}`
                      : ""}
                    <span className="ml-1 text-ink-muted">
                      (Jev{sugestao.probability ? ` · ${probabilityLabel(sugestao.probability)}` : ""})
                    </span>
                  </button>
                )
              ) : null}
            </Field>
            {children.length > 0 ? (
              <Field
                label="Subcategoria"
                htmlFor="subcategoryId"
                error={err.subcategoryId}
              >
                <Select
                  id="subcategoryId"
                  name="subcategoryId"
                  placeholder="—"
                  value={subcategoryId}
                  onChange={(e) => setSubcategoryId(e.target.value)}
                  options={children.map((c) => ({ value: c.id, label: c.name }))}
                />
              </Field>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field
              label={receita ? "Quem recebeu" : "Quem gastou"}
              htmlFor="memberId"
              error={err.memberId}
            >
              <Select
                id="memberId"
                name="memberId"
                placeholder="—"
                defaultValue={inicial?.isJoint ? DOS_DOIS : (inicial?.memberId ?? "")}
                options={[
                  ...members.map((m) => ({ value: m.userId, label: m.fullName })),
                  // Com duas pessoas, "Os dois"; com mais, "Todos". Nome de
                  // gente nunca vai fixo no codigo (secao 4).
                  ...(members.length > 1
                    ? [{ value: DOS_DOIS, label: members.length === 2 ? "Os dois" : "Todos" }]
                    : []),
                ]}
              />
            </Field>
            <Field label="Visibilidade" htmlFor="visibility" error={err.visibility}>
              <Select
                id="visibility"
                name="visibility"
                options={VISIBILITY}
                value={visibility}
                onChange={(e) =>
                  setVisibility(e.target.value as "shared" | "individual")
                }
              />
            </Field>
          </div>

          {receita ? null : (
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Parcela"
              htmlFor="installmentCurrent"
              error={err.installmentCurrent}
            >
              <Input
                id="installmentCurrent"
                name="installmentCurrent"
                inputMode="numeric"
                defaultValue={transaction?.installment?.current ?? ""}
                placeholder="3"
                aria-invalid={err.installmentCurrent ? true : undefined}
              />
            </Field>
            <Field
              label="De quantas"
              htmlFor="installmentTotal"
              error={err.installmentTotal}
            >
              <Input
                id="installmentTotal"
                name="installmentTotal"
                inputMode="numeric"
                defaultValue={transaction?.installment?.total ?? ""}
                placeholder="10"
                aria-invalid={err.installmentTotal ? true : undefined}
              />
            </Field>
          </div>
          )}

          {receita ? null : (
          <Field
            label="Apelido do estabelecimento"
            htmlFor="merchantAlias"
            error={err.merchantAlias}
            hint="Nome legível para substituir o que veio da fatura."
          >
            <Input
              id="merchantAlias"
              name="merchantAlias"
              defaultValue={transaction?.merchantAlias ?? ""}
              placeholder="99 Táxi"
            />
          </Field>
          )}

          <Field label="Observação" htmlFor="note" error={err.note}>
            <Textarea
              id="note"
              name="note"
              defaultValue={transaction?.note ?? ""}
              placeholder="Opcional"
            />
          </Field>

          {state.error ? (
            <p
              role="alert"
              className="rounded-(--radius-control) bg-danger-soft px-3 py-2 text-corpo text-danger"
            >
              {state.error}
            </p>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}
