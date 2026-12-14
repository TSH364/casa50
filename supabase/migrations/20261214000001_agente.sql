-- ===========================================================================
-- Agente (Muse): leitura programatica das financas da casa, Fase 1.
--
-- O agente chama o app sem sessao de ninguem, com um codigo proprio
-- (Bearer fluxo_agente_...), separado do codigo do Home Assistant. O banco
-- guarda so o sha256. As funcoes agente_* acham a casa pelo hash, conferem
-- escopo/revogacao/expiracao e devolvem LINHAS (jsonb) ja filtradas por
-- casa, periodo e limite: quem calcula total, previsto e progresso e o
-- dominio em TypeScript (src/domain), com as mesmas regras das telas.
-- Nenhum total e recalculado em SQL.
--
-- Somente leitura: nao existe funcao de escrita do agente nesta migracao, e
-- o unico escopo aceito e 'leitura'. Decisao do Vinicius (14/12/2026): a
-- leitura e completa, incluindo lancamentos visibility='individual'.
--
-- plpgsql, e nao sql: o corpo de uma funcao sql e conferido na criacao, e
-- varias funcoes usam a tabela criada nesta mesma migracao.
-- ===========================================================================

create table if not exists public.agente_integracoes (
  id                uuid primary key default gen_random_uuid(),
  house_id          uuid not null references public.houses (id) on delete cascade,
  nome              text not null check (btrim(nome) <> '' and char_length(nome) <= 60),
  token_hash        text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  escopos           text[] not null default array['leitura']
                      check (cardinality(escopos) > 0 and escopos <@ array['leitura']::text[]),
  criado_por        uuid references public.profiles (id) on delete set null,
  criado_em         timestamptz not null default now(),
  ultimo_acesso_em  timestamptz,
  expira_em         timestamptz,
  revogado_em       timestamptz,
  unique (house_id, nome)
);
alter table public.agente_integracoes enable row level security;
drop policy if exists agente_integracoes_select on public.agente_integracoes;
create policy agente_integracoes_select on public.agente_integracoes
  for select to authenticated using (app.is_member(house_id));
-- O hash fica fora do alcance do navegador; so as funcoes o leem.
revoke select on public.agente_integracoes from anon, authenticated;
grant select (id, house_id, nome, escopos, criado_em, ultimo_acesso_em, expira_em, revogado_em)
  on public.agente_integracoes to authenticated;

comment on table public.agente_integracoes is
  'Codigo do agente (Muse) por casa. So o sha256; escopo de leitura na Fase 1.';

-- --------------------------------------------------------------------------
-- Pela tela da Casa (com sessao)
-- --------------------------------------------------------------------------

-- Ligar, ou trocar o codigo: o antigo para de valer na hora. Gerar de novo
-- tambem desrevoga (revogado_em volta a nulo) e zera o ultimo acesso.
create or replace function public.agente_ativar(
  p_house uuid, p_nome text, p_hash text, p_escopos text[] default array['leitura']
)
returns void
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $fn$
begin
  if auth.uid() is null or app.can_write(p_house) is not true then
    raise exception 'Só quem participa da casa liga o agente.' using errcode = '42501';
  end if;
  if coalesce(p_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Código inválido.' using errcode = '22023';
  end if;
  if coalesce(btrim(p_nome), '') = '' or char_length(p_nome) > 60 then
    raise exception 'Nome inválido.' using errcode = '22023';
  end if;
  if p_escopos is null or cardinality(p_escopos) = 0
     or not (p_escopos <@ array['leitura']::text[]) then
    raise exception 'Escopo inválido.' using errcode = '22023';
  end if;
  insert into public.agente_integracoes (house_id, nome, token_hash, escopos, criado_por, criado_em)
  values (p_house, btrim(p_nome), p_hash, p_escopos, auth.uid(), now())
  on conflict (house_id, nome) do update
    set token_hash = excluded.token_hash,
        escopos = excluded.escopos,
        criado_por = excluded.criado_por,
        criado_em = now(),
        ultimo_acesso_em = null,
        expira_em = null,
        revogado_em = null;
end;
$fn$;

-- Revogar nao apaga a linha: a tela continua mostrando quando foi revogado,
-- e gerar outro codigo reusa o registro.
create or replace function public.agente_revogar(p_house uuid, p_nome text)
returns void
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $fn$
begin
  if app.can_write(p_house) is not true then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  update public.agente_integracoes
     set revogado_em = now()
   where house_id = p_house and nome = btrim(coalesce(p_nome, ''))
     and revogado_em is null;
end;
$fn$;

revoke execute on function public.agente_ativar(uuid, text, text, text[]) from public, anon;
revoke execute on function public.agente_revogar(uuid, text) from public, anon;
grant execute on function public.agente_ativar(uuid, text, text, text[]) to authenticated;
grant execute on function public.agente_revogar(uuid, text) to authenticated;

-- --------------------------------------------------------------------------
-- Pelo agente (sem sessao, com o codigo)
-- --------------------------------------------------------------------------

-- A casa do codigo, se ele vale para o escopo pedido. Codigo desconhecido,
-- revogado ou expirado: o mesmo erro generico (28000), sem dizer qual foi.
-- Codigo valido sem o escopo: 42501, que a rota traduz para 403.
create or replace function public.agente_casa_do_token(p_hash text, p_escopo text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $fn$
declare
  v_id     uuid;
  v_house  uuid;
  v_escopos text[];
begin
  select id, house_id, escopos into v_id, v_house, v_escopos
    from public.agente_integracoes
   where token_hash = lower(coalesce(p_hash, ''))
     and revogado_em is null
     and (expira_em is null or expira_em > now());
  if v_house is null then
    raise exception 'Código inválido.' using errcode = '28000';
  end if;
  if coalesce(p_escopo, '') = '' or not (p_escopo = any (v_escopos)) then
    raise exception 'Sem permissão para este escopo.' using errcode = '42501';
  end if;
  update public.agente_integracoes set ultimo_acesso_em = now() where id = v_id;
  return v_house;
end;
$fn$;
revoke execute on function public.agente_casa_do_token(text, text) from public, anon, authenticated;

-- Lancamentos do periodo (pelo mes da fatura, como as telas), do mais novo
-- para o mais antigo. O limite e teto duro: periodo grande demais volta
-- cortado, e a rota avisa pelo tamanho da lista.
create or replace function public.agente_transacoes(
  p_hash text, p_escopo text, p_de date, p_ate date, p_limite integer default 1000
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $fn$
declare
  v_house uuid := public.agente_casa_do_token(p_hash, p_escopo);
  v_limite integer := least(greatest(coalesce(p_limite, 1000), 1), 5000);
begin
  if p_de is null or p_ate is null or p_de > p_ate
     or p_ate > p_de + interval '25 months' then
    raise exception 'Período inválido.' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.date desc, x.created_at desc, x.id desc)
      from (
        select t.id, t.house_id, t.invoice_id, t.card_id, t.member_id, t.is_joint,
               t.date, t.invoice_month, t.description, t.merchant_original,
               t.merchant_normalized, t.merchant_alias, t.amount, t.currency,
               t.original_amount, t.original_currency, t.type, t.origin, t.status,
               t.category_id, t.subcategory_id, t.note, t.receipt_url, t.visibility,
               t.split_type, t.split_percentage, t.installment_current,
               t.installment_total, t.installment_value, t.calendar_event_id,
               t.event_link_decided, t.recurring_id, t.reconciled_with_id,
               t.is_hidden, t.is_reconciled, t.created_by, t.created_at, t.updated_at
          from public.transactions t
         where t.house_id = v_house
           and t.invoice_month >= date_trunc('month', p_de)::date
           and t.invoice_month <= date_trunc('month', p_ate)::date
         order by t.date desc, t.created_at desc, t.id desc
         limit v_limite
      ) x
  ), '[]'::jsonb);
end;
$fn$;

create or replace function public.agente_categorias(p_hash text, p_escopo text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $fn$
declare
  v_house uuid := public.agente_casa_do_token(p_hash, p_escopo);
begin
  -- Inclusive inativas: lancamento antigo pode apontar para uma, e o nome
  -- dela continua sendo a resposta certa.
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.sort_order, x.name)
      from (
        select c.id, c.house_id, c.name, c.color, c.icon, c.parent_id, c.is_active,
               c.excluded_from_totals, c.kind, c.sort_order
          from public.categories c
         where c.house_id = v_house
      ) x
  ), '[]'::jsonb);
end;
$fn$;

create or replace function public.agente_cartoes(p_hash text, p_escopo text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $fn$
declare
  v_house uuid := public.agente_casa_do_token(p_hash, p_escopo);
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.is_active desc, x.name)
      from (
        select c.id, c.house_id, c.name, c.institution, c.last_four, c.brand,
               c.owner_id, c.closing_day, c.due_day, c.credit_limit, c.is_active
          from public.cards c
         where c.house_id = v_house
      ) x
  ), '[]'::jsonb);
end;
$fn$;

-- Quem mora na casa, para dar nome a pessoa de cada lancamento. Sem e-mail:
-- o agente nao precisa dele para responder de quem e um gasto.
create or replace function public.agente_membros(p_hash text, p_escopo text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $fn$
declare
  v_house uuid := public.agente_casa_do_token(p_hash, p_escopo);
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.full_name)
      from (
        select p.id, p.full_name, m.role
          from public.house_members m
          join public.profiles p on p.id = m.user_id
         where m.house_id = v_house and m.status = 'active'
      ) x
  ), '[]'::jsonb);
end;
$fn$;

create or replace function public.agente_faturas(
  p_hash text, p_escopo text, p_mes date default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $fn$
declare
  v_house uuid := public.agente_casa_do_token(p_hash, p_escopo);
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc)
      from (
        select i.id, i.house_id, i.card_id, i.file_name, i.institution,
               i.invoice_month, i.closing_date, i.due_date, i.reported_total,
               i.computed_total, i.status, i.format, i.created_by, i.created_at,
               (select count(*) from public.transactions t
                 where t.invoice_id = i.id and t.house_id = v_house) as transaction_count
          from public.invoices i
         where i.house_id = v_house
           and (p_mes is null or i.invoice_month = date_trunc('month', p_mes)::date)
         order by i.created_at desc
         limit 100
      ) x
  ), '[]'::jsonb);
end;
$fn$;

create or replace function public.agente_recorrencias(p_hash text, p_escopo text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $fn$
declare
  v_house uuid := public.agente_casa_do_token(p_hash, p_escopo);
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.is_active desc, x.amount desc)
      from (
        select r.id, r.house_id, r.description, r.merchant, r.amount, r.category_id,
               r.card_id, r.owner_id, r.interval, r.next_date, r.expected_day,
               r.is_active, r.off_card, r.source
          from public.recurrences r
         where r.house_id = v_house
      ) x
  ), '[]'::jsonb);
end;
$fn$;

-- Todos os limites definidos ate o mes pedido: quem decide qual vale e
-- `limitesDoMes` no dominio, nao o SQL.
create or replace function public.agente_orcamentos(
  p_hash text, p_escopo text, p_mes date
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $fn$
declare
  v_house uuid := public.agente_casa_do_token(p_hash, p_escopo);
begin
  if p_mes is null then
    raise exception 'Mês inválido.' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.month)
      from (
        select b.id, b.house_id, b.category_id, b.month, b.limit_amount
          from public.budgets b
         where b.house_id = v_house
           and b.month <= date_trunc('month', p_mes)::date
      ) x
  ), '[]'::jsonb);
end;
$fn$;

-- Metas e depositos separados: o acumulado e soma dos depositos, feita na
-- rota com o dominio - nao uma coluna nem um sum() daqui.
create or replace function public.agente_metas(p_hash text, p_escopo text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $fn$
declare
  v_house uuid := public.agente_casa_do_token(p_hash, p_escopo);
begin
  return jsonb_build_object(
    'metas', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.status, x.created_at desc)
        from (
          select g.id, g.house_id, g.name, g.target_amount, g.target_date,
                 g.monthly_contribution, g.owner_id, g.note, g.status, g.created_at
            from public.goals g
           where g.house_id = v_house
        ) x
    ), '[]'::jsonb),
    'depositos', coalesce((
      select jsonb_agg(to_jsonb(y) order by y.date desc)
        from (
          select d.id, d.house_id, d.goal_id, d.amount, d.date, d.member_id, d.note
            from public.goal_deposits d
           where d.house_id = v_house
        ) y
    ), '[]'::jsonb)
  );
end;
$fn$;

create or replace function public.agente_tarefas(
  p_hash text, p_escopo text, p_incluir_concluidas boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $fn$
declare
  v_house uuid := public.agente_casa_do_token(p_hash, p_escopo);
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.coluna_posicao, x.position)
      from (
        select t.id, t.list_id, l.name as coluna, l.position as coluna_posicao,
               t.title, t.notes, t.position, t.member_id, t.is_joint,
               t.due_date, t.expected_amount, t.done
          from public.tasks t
          join public.task_lists l on l.id = t.list_id and l.house_id = t.house_id
         where t.house_id = v_house
           and (coalesce(p_incluir_concluidas, false) or not t.done)
         order by l.position, t.position
         limit 500
      ) x
  ), '[]'::jsonb);
end;
$fn$;

grant execute on function public.agente_transacoes(text, text, date, date, integer) to anon, authenticated;
grant execute on function public.agente_categorias(text, text) to anon, authenticated;
grant execute on function public.agente_cartoes(text, text) to anon, authenticated;
grant execute on function public.agente_membros(text, text) to anon, authenticated;
grant execute on function public.agente_faturas(text, text, date) to anon, authenticated;
grant execute on function public.agente_recorrencias(text, text) to anon, authenticated;
grant execute on function public.agente_orcamentos(text, text, date) to anon, authenticated;
grant execute on function public.agente_metas(text, text) to anon, authenticated;
grant execute on function public.agente_tarefas(text, text, boolean) to anon, authenticated;
