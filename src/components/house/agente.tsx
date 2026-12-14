"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Bot, Copy } from "lucide-react";
import { gerarCodigoAgente, revogarAgente } from "@/actions/agente";
import type { EstadoAgente } from "@/data/agente";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";

function quando(iso: string | null): string {
  if (!iso) return "ainda não consultou";
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 2) return "consultou agora há pouco";
  if (min < 60) return `consultou há ${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `consultou há ${h} h` : `consultou há ${Math.round(h / 24)} dia(s)`;
}

/**
 * O agente (Muse) na tela da Casa: um codigo proprio (aparece uma vez),
 * separado do Home Assistant, somente leitura nesta fase. O codigo vai para
 * o cofre de credenciais da Muse - nunca em chat, arquivo ou repositorio.
 */
export function AgenteCard({
  estado,
  podeConfigurar,
}: {
  estado: EstadoAgente;
  podeConfigurar: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [codigo, setCodigo] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState<"trocar" | "revogar" | null>(null);

  function gerar() {
    start(async () => {
      const r = await gerarCodigoAgente();
      setConfirmar(null);
      if (r.error || !r.codigo) {
        toast.error(r.error ?? "Não foi possível gerar o código.");
        return;
      }
      setCodigo(r.codigo);
      router.refresh();
    });
  }

  function revogar() {
    start(async () => {
      const r = await revogarAgente();
      setConfirmar(null);
      if (r.error) toast.error(r.error);
      else {
        setCodigo(null);
        toast.success("Código do agente revogado. Ele parou de valer na hora.");
      }
      router.refresh();
    });
  }

  async function copiar() {
    if (!codigo) return;
    try {
      await navigator.clipboard.writeText(codigo);
      toast.success("Copiado.");
    } catch {
      toast.error("Não deu para copiar. Selecione o código e copie à mão.");
    }
  }

  return (
    <Card>
      <div id="agente" className="scroll-mt-20" />
      <CardHeader
        title="Agente (Muse)"
        description="Leitura das finanças da casa pela Muse: resumo do mês, lançamentos, cartões, faturas, parcelas, assinaturas, orçamentos, metas e tarefas. Somente leitura."
      />

      {!estado.disponivel ? (
        <p className="text-corpo text-ink-muted">Falta aplicar a atualização do banco de dados do agente.</p>
      ) : (
        <div className="space-y-4">
          {estado.ativo ? (
            <div className="flex items-start gap-3 rounded-(--radius-control) bg-surface-2 px-3 py-2.5">
              <Bot className="mt-0.5 size-4 shrink-0 text-ink-muted" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-corpo text-ink">
                  Ligado desde {new Date(estado.criadoEm!).toLocaleDateString("pt-BR")} · escopo:{" "}
                  {estado.escopos.join(", ")}
                </p>
                <p className="text-legenda text-ink-faint">{quando(estado.ultimoAcessoEm)}</p>
              </div>
            </div>
          ) : estado.revogadoEm ? (
            <p className="text-corpo text-ink-muted">
              Revogado em {new Date(estado.revogadoEm).toLocaleDateString("pt-BR")}. Gere um código novo para ligar
              de novo.
            </p>
          ) : null}

          {codigo ? (
            <div className="space-y-3 rounded-(--radius-control) border border-attention/40 bg-attention-soft p-3">
              <p className="text-corpo text-attention">
                O código aparece só agora. Guarde no cofre de credenciais da Muse — nunca em chat, arquivo ou
                repositório. Se perder o código, gere outro.
              </p>
              <div className="flex items-center gap-2">
                <pre className="min-w-0 flex-1 overflow-auto rounded-(--radius-control) bg-surface-2 p-3 font-mono text-legenda text-ink">
                  {codigo}
                </pre>
                <Button type="button" size="sm" variant="ghost" onClick={copiar}>
                  <Copy aria-hidden /> Copiar
                </Button>
              </div>
            </div>
          ) : null}

          {podeConfigurar ? (
            <div className="flex flex-wrap gap-2">
              {estado.ativo ? (
                <>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmar("trocar")} disabled={pending}>
                    Trocar o código
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmar("revogar")} disabled={pending}>
                    Revogar
                  </Button>
                </>
              ) : (
                <Button size="sm" onClick={gerar} disabled={pending}>
                  Gerar o código do agente
                </Button>
              )}
            </div>
          ) : null}

          <p className="text-legenda text-ink-faint">
            O código é da casa e só lê: não lança, não edita e não exclui nada. É separado do código do Home
            Assistant — revogar um não desliga o outro.
          </p>
        </div>
      )}

      <ConfirmDialog
        open={confirmar !== null}
        onOpenChange={(aberto) => setConfirmar(aberto ? confirmar : null)}
        title={confirmar === "trocar" ? "Trocar o código" : "Revogar o código do agente"}
        itemLabel="Agente (Muse)"
        description={
          confirmar === "trocar"
            ? "O código atual para de valer na hora. A Muse só volta a ler o Fluxo com o código novo no cofre dela."
            : "A Muse para de ler o Fluxo na hora. Nada é apagado; gerar um código novo liga de novo."
        }
        confirmLabel={confirmar === "trocar" ? "Trocar" : "Revogar"}
        pending={pending}
        onConfirm={confirmar === "trocar" ? gerar : revogar}
      />
    </Card>
  );
}
