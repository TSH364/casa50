"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { hashDoCodigo, novoCodigoAgente } from "@/lib/agente-codigo";
import { ESCOPO_LEITURA, NOME_AGENTE } from "@/domain/agente";
import { tabelaAusente } from "@/data/radar";
import { requireHouseId } from "./shared";

/**
 * O agente (Muse) pela tela da Casa: gerar (ou trocar) o codigo e revogar.
 * Fase 1 e somente leitura - o escopo gravado e sempre ['leitura'].
 */

/** Liga, ou troca o codigo. O codigo volta UMA vez: o banco so guarda o hash. */
export async function gerarCodigoAgente(): Promise<{ codigo?: string; error?: string }> {
  const [houseId, supabase] = await Promise.all([requireHouseId(), createClient()]);
  const codigo = novoCodigoAgente();
  const { error } = await supabase.rpc("agente_ativar", {
    p_house: houseId,
    p_nome: NOME_AGENTE,
    p_hash: hashDoCodigo(codigo),
    p_escopos: [ESCOPO_LEITURA],
  });
  if (error) {
    if (tabelaAusente(error.code) || error.code === "PGRST202" || error.code === "42883") {
      return { error: "Falta aplicar a atualização do banco do agente." };
    }
    console.error("[agente] falha ao ligar", { code: error.code });
    return {
      error:
        error.code === "42501"
          ? "Só quem participa da casa liga o agente."
          : "Não foi possível gerar o código.",
    };
  }
  revalidatePath("/casa");
  return { codigo };
}

export async function revogarAgente(): Promise<{ error?: string }> {
  const [houseId, supabase] = await Promise.all([requireHouseId(), createClient()]);
  const { error } = await supabase.rpc("agente_revogar", {
    p_house: houseId,
    p_nome: NOME_AGENTE,
  });
  if (error) {
    console.error("[agente] falha ao revogar", { code: error.code });
    return { error: "Não foi possível revogar o código do agente." };
  }
  revalidatePath("/casa");
  return {};
}
