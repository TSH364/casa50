import "server-only";
import { randomBytes } from "node:crypto";
import { hashDoCodigo } from "@/lib/ha-codigo";

/**
 * O codigo com que o agente (Muse) fala com o app - separado do codigo do
 * Home Assistant, para revogar um sem desligar o outro. Mesmo desenho:
 * 32 bytes aleatorios, banco so com o sha256, prefixo proprio para o codigo
 * ser reconhecivel numa varredura de segredos.
 */

export { hashDoCodigo };

const FORMATO = /^fluxo_agente_[A-Za-z0-9_-]{43}$/;

export function novoCodigoAgente(): string {
  return `fluxo_agente_${randomBytes(32).toString("base64url")}`;
}

export function codigoAgenteValido(codigo: string): boolean {
  return FORMATO.test(codigo);
}

/** O codigo do cabecalho `Authorization: Bearer ...`, ou `null` se nao ha um valido. */
export function codigoAgenteDoPedido(request: Request): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization")?.trim() ?? "");
  const codigo = m?.[1] ?? null;
  return codigo && FORMATO.test(codigo) ? codigo : null;
}
