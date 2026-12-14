import type { Metadata } from "next";
import Link from "next/link";
import { CreditCard, History, Tags } from "lucide-react";
import {
  getActiveHouse,
  listMembers,
  listPendingInvitesForMe,
  listRoster,
} from "@/lib/houses";
import { listCalendarSources } from "@/data/queries";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { Card, CardHeader } from "@/components/ui/card";
import { MembersManager } from "@/components/house/members-manager";
import { CalendarsManager } from "@/components/calendar/calendars-manager";
import { PendingInvites } from "@/components/house/pending-invites";
import { AiSettings } from "@/components/house/ai-settings";
import { Bancos, type ConexaoResumo } from "@/components/house/bancos";
import { GmailConexao, type GmailResumo } from "@/components/secretario/gmail-conexao";
import { carregarSecretario } from "@/data/secretario";
import { estadoDasNotas } from "@/data/notas";
import { credenciaisGoogle } from "@/lib/gmail";
import { getAiStatus } from "@/lib/ai-config";
import { buildInfo, buildLabel } from "@/lib/version";
import { HomeAssistantCard } from "@/components/house/home-assistant";
import { estadoHA } from "@/data/home-assistant";
import { AgenteCard } from "@/components/house/agente";
import { estadoAgente } from "@/data/agente";
import { siteUrl } from "@/lib/env";

export const metadata: Metadata = { title: "Casa · Fluxo" };

export default async function CasaPage({
  searchParams,
}: {
  searchParams: Promise<{ gmail?: string }>;
}) {
  const { active } = await getActiveHouse();
  const params = await searchParams;
  const [roster, invites, user, members, calendars, ia] = await Promise.all([
    active ? listRoster(active.id) : Promise.resolve([]),
    listPendingInvitesForMe(),
    getCurrentUser(),
    active ? listMembers(active.id) : Promise.resolve([]),
    active ? listCalendarSources(active.id) : Promise.resolve([]),
    active ? getAiStatus(active.id) : Promise.resolve(null),
  ]);

  // As conexoes do Meu Pluggy: nada aqui e segredo (o Client Secret esta no Vault).
  const conexoes: ConexaoResumo[] = [];
  if (active) {
    const supabase = await createClient();
    const { data } = await supabase
      .from("bank_connections")
      .select("member_id, client_id, secret_hint, item_ids, last_sync_at, last_error")
      .eq("house_id", active.id);
    for (const c of data ?? []) {
      conexoes.push({
        memberId: c.member_id as string,
        nome: members.find((m) => m.userId === c.member_id)?.fullName.split(" ")[0] ?? "Alguém",
        clientId: c.client_id as string,
        secretHint: (c.secret_hint as string | null) ?? null,
        itemIds: (c.item_ids as string[] | null) ?? [],
        lastSyncAt: (c.last_sync_at as string | null) ?? null,
        lastError: (c.last_error as string | null) ?? null,
      });
    }
  }
  const minhaConexao = conexoes.find((c) => c.memberId === user?.id) ?? null;

  // O Home Assistant: so o estado - o codigo nunca volta do banco.
  const ha = active ? await estadoHA(active.id) : null;

  // O agente (Muse): idem, so o estado.
  const agente = active ? await estadoAgente(active.id) : null;

  // O Gmail do secretario: o refresh token esta no Vault; aqui, so o estado.
  const secretario = active ? await carregarSecretario(active.id, 0) : null;
  const notas = active && secretario?.conexoes.length ? await estadoDasNotas(await createClient(), active.id) : null;
  const minhaConexaoGoogle = secretario?.conexoes.find((c) => c.memberId === user?.id);
  const minhasNotas =
    notas && minhaConexaoGoogle
      ? { ...(notas.planilhas[minhaConexaoGoogle.id] ?? { sheetId: null, lastSyncAt: null, lastError: null }), total: notas.total, ligadas: notas.ligadas }
      : null;
  const gmails: GmailResumo[] = (secretario?.conexoes ?? []).map((c) => ({
    memberId: c.memberId,
    nome: members.find((m) => m.userId === c.memberId)?.fullName.split(" ")[0] ?? "Alguém",
    email: c.email,
    lastSyncAt: c.lastSyncAt,
    lastError: c.lastError,
  }));

  // Só dono e administrador convidam, mudam papel ou removem. O RLS recusaria
  // de qualquer forma; esconder os controles evita oferecer o que vai falhar.
  const canManage =
    active?.role === "owner" || active?.role === "admin";

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-xl font-semibold tracking-tight text-ink">
        {active?.name ?? "Casa"}
      </h1>

      <PendingInvites invites={invites} />

      {active ? (
        <MembersManager
          roster={roster}
          currentUserId={user?.id ?? null}
          canManage={canManage}
        />
      ) : null}

      {/* Mesma regra dos membros: a chave paga pelas chamadas, então só quem
          administra a casa a troca. Os demais veem o estado. */}
      {active && ia ? <AiSettings status={ia} canManage={canManage} /> : null}

      {active ? (
        <Bancos
          minha={minhaConexao}
          outras={conexoes.filter((c) => c.memberId !== user?.id)}
          podeConectar={active.role !== "viewer"}
        />
      ) : null}

      {active && secretario ? (
        <GmailConexao
          minha={gmails.find((g) => g.memberId === user?.id) ?? null}
          outras={gmails.filter((g) => g.memberId !== user?.id)}
          podeConectar={active.role !== "viewer"}
          configurado={credenciaisGoogle() !== null}
          disponivel={secretario.disponivel}
          aviso={params.gmail}
          notas={minhasNotas}
        />
      ) : null}

      {active && ha ? (
        <HomeAssistantCard estado={ha} podeConfigurar={active.role !== "viewer"} base={siteUrl()} />
      ) : null}

      {active && agente ? (
        <AgenteCard estado={agente} podeConfigurar={active.role !== "viewer"} />
      ) : null}

      {active ? (
        <CalendarsManager
          sources={calendars}
          members={members}
          canManage={active.role !== "viewer"}
        />
      ) : null}

      <Card>
        <CardHeader
          title="Cartões"
          description="Cadastro, dono, fechamento e vencimento."
        />
        <Link
          href="/cartoes"
          className="flex min-h-11 items-center gap-3 rounded-(--radius-control) bg-surface-2 px-3 text-sm text-ink transition-colors hover:bg-surface-3"
        >
          <CreditCard className="size-4 text-ink-muted" aria-hidden />
          Gerenciar cartões
        </Link>
      </Card>

      <Card>
        <CardHeader
          title="Categorias"
          description="Renomeie, recolora ou remova — inclusive as iniciais."
        />
        <Link
          href="/categorias"
          className="flex min-h-11 items-center gap-3 rounded-(--radius-control) bg-surface-2 px-3 text-sm text-ink transition-colors hover:bg-surface-3"
        >
          <Tags className="size-4 text-ink-muted" aria-hidden />
          Gerenciar categorias
        </Link>
      </Card>

      <Card>
        <CardHeader
          title="Histórico"
          description="Quem lançou, editou ou excluiu cada informação."
        />
        <Link
          href="/historico"
          className="flex min-h-11 items-center gap-3 rounded-(--radius-control) bg-surface-2 px-3 text-sm text-ink transition-colors hover:bg-surface-3"
        >
          <History className="size-4 text-ink-muted" aria-hidden />
          Ver histórico da casa
        </Link>
      </Card>

      {/*
        Versão por extenso. O cabeçalho mostra só o commit, e `title` não abre
        no toque - num app usado no celular, o detalhe precisa estar escrito.
      */}
      <p className="pb-2 text-center text-legenda text-ink-faint">
        {buildLabel(buildInfo())}
      </p>
    </div>
  );
}
