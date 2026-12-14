import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { codigoAgenteDoPedido, hashDoCodigo } from "@/lib/agente-codigo";
import { ErroAgente, leitorAgente, type LeitorAgente } from "@/data/agente";
import { criarLimitador, dataValida, ehUuid, limiteValido, mesAtualSaoPaulo, mesValido } from "@/domain/agente";
import { monthDiff } from "@/domain/month";
import type { IsoDate, MonthKey } from "@/domain/types";

/**
 * O que as rotas do agente tem em comum: o codigo do cabecalho vira hash
 * (o banco nunca ve o codigo), limite de pedidos por token, e os erros do
 * banco viram status HTTP. Sem sessao: quem responde sao as funcoes
 * `agente_*`, que acham a casa pelo hash e conferem o escopo.
 */

export function jsonAgente(corpo: unknown, status = 200) {
  return NextResponse.json(corpo, { status, headers: { "Cache-Control": "no-store" } });
}

const limitador = criarLimitador(60, 60_000);

export async function comAgente(
  request: Request,
  fazer: (leitor: LeitorAgente) => Promise<Response>,
): Promise<Response> {
  const codigo = codigoAgenteDoPedido(request);
  if (!codigo) {
    return jsonAgente({ error: "Falta o código do agente (Authorization: Bearer fluxo_agente_...)." }, 401);
  }
  const hash = hashDoCodigo(codigo);
  if (!limitador.permitir(hash)) {
    return jsonAgente({ error: "Muitos pedidos em pouco tempo. Tente de novo em um minuto." }, 429);
  }
  try {
    return await fazer(leitorAgente(await createClient(), hash));
  } catch (e) {
    return erroAgente(e);
  }
}

/** Erro do banco para a resposta certa, sem vazar detalhe interno. */
export function erroAgente(e: unknown): Response {
  const code =
    e instanceof ErroAgente
      ? e.code
      : typeof e === "object" && e !== null && "code" in e
        ? String((e as { code: unknown }).code)
        : "";
  if (code === "28000") {
    return jsonAgente({ error: "Código inválido, revogado ou expirado. Gere outro na tela Casa do Fluxo." }, 401);
  }
  if (code === "42501") return jsonAgente({ error: "O código não tem permissão para esta leitura." }, 403);
  if (code === "22023") return jsonAgente({ error: "Parâmetro inválido." }, 400);
  if (code === "42883" || code === "PGRST202" || code === "42P01" || code === "PGRST205") {
    return jsonAgente({ error: "O Fluxo ainda não tem a atualização do banco do agente." }, 503);
  }
  console.error("[agente] falha na rota", { code });
  return jsonAgente({ error: "Falha no Fluxo." }, 500);
}

// ---------------------------------------------------------------------------
// Parametros
// ---------------------------------------------------------------------------

const mesSchema = z.string().refine(mesValido, "mes deve ser AAAA-MM");
const dataSchema = z.string().refine(dataValida, "data deve ser AAAA-MM-DD");
const uuidSchema = z.string().refine(ehUuid, "id inválido");

export const paramsMes = z.object({ mes: mesSchema.optional() });

export function lerParams<T extends z.ZodTypeAny>(
  request: Request,
  schema: T,
): { ok: true; params: z.infer<T> } | { ok: false; resposta: Response } {
  const url = new URL(request.url);
  const bruto: Record<string, string> = {};
  for (const [k, v] of url.searchParams) bruto[k] = v;
  const parsed = schema.safeParse(bruto);
  if (!parsed.success) {
    const detalhe = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    return { ok: false, resposta: jsonAgente({ error: `Parâmetro inválido (${detalhe}).` }, 400) };
  }
  return { ok: true, params: parsed.data };
}

/** O mes pedido, ou o mes corrente em Sao Paulo. */
export const mesOuAtual = (mes: string | undefined): MonthKey =>
  mes && mesValido(mes) ? mes : mesAtualSaoPaulo();

export const paramsLancamentos = z
  .object({
    mes: mesSchema.optional(),
    de: dataSchema.optional(),
    ate: dataSchema.optional(),
    categoria: z.union([z.literal("sem"), uuidSchema]).optional(),
    pessoa: uuidSchema.optional(),
    cartao: uuidSchema.optional(),
    busca: z.string().trim().min(1).max(100).optional(),
    limite: z.string().optional(),
  })
  .superRefine((p, ctx) => {
    if (limiteValido(p.limite) === null) {
      ctx.addIssue({ code: "custom", path: ["limite"], message: "limite deve ser inteiro de 1 a 500" });
    }
    if (p.de && p.ate && p.de > p.ate) {
      ctx.addIssue({ code: "custom", path: ["ate"], message: "ate deve ser depois de de" });
    }
    const deMes = (p.de ?? p.mes)?.slice(0, 7);
    const ateMes = (p.ate ?? p.mes)?.slice(0, 7);
    if (deMes && ateMes && monthDiff(deMes, ateMes) > 23) {
      ctx.addIssue({ code: "custom", path: ["ate"], message: "período máximo de 24 meses" });
    }
  });

export type ParamsLancamentos = z.infer<typeof paramsLancamentos>;

/** Periodo de meses da fatura a buscar para os filtros pedidos. */
export function periodoLancamentos(p: ParamsLancamentos): { de: MonthKey; ate: MonthKey } {
  if (p.mes) return { de: p.mes, ate: p.mes };
  const atual = mesAtualSaoPaulo();
  const de = (p.de as IsoDate | undefined)?.slice(0, 7) ?? atual;
  const ate = (p.ate as IsoDate | undefined)?.slice(0, 7) ?? de;
  return { de, ate };
}

export const paramsParcelas = z.object({
  mes: mesSchema.optional(),
  meses: z
    .string()
    .regex(/^\d+$/, "meses deve ser inteiro de 1 a 12")
    .transform(Number)
    .refine((n) => n >= 1 && n <= 12, "meses deve ser de 1 a 12")
    .optional(),
});

export const paramsTarefas = z.object({
  todas: z.enum(["0", "1", "true", "false"]).optional(),
});

export const paramsAssinaturas = z.object({
  todas: z.enum(["0", "1", "true", "false"]).optional(),
});

export const querTodas = (v: string | undefined) => v === "1" || v === "true";
