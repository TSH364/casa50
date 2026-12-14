-- Area isolada do robo solar (nada aqui mistura com as tabelas do app Fluxo)
create schema if not exists solar;
revoke all on schema solar from public, anon, authenticated;
grant usage on schema solar to service_role;

-- Token do SmartThings: muda a cada renovacao, por isso fica guardado aqui (linha unica)
create table solar.smartthings_tokens (
  id int primary key default 1 check (id = 1),
  access_token text,
  refresh_token text,
  expira_em timestamptz,
  atualizado_em timestamptz not null default now()
);

-- Historico das leituras do inversor (so numeros, sem dados pessoais)
create table solar.leituras (
  id bigint generated always as identity primary key,
  lido_em timestamptz not null default now(),
  potencia_w numeric,
  energia_hoje_kwh numeric,
  energia_total_kwh numeric
);
create index leituras_lido_em_idx on solar.leituras (lido_em desc);

-- Configuracoes simples (ex.: id do dispositivo virtual no SmartThings)
create table solar.config (
  chave text primary key,
  valor text not null,
  atualizado_em timestamptz not null default now()
);

-- Trava de seguranca: RLS ligado e nenhuma politica = ninguem le pela API publica
alter table solar.smartthings_tokens enable row level security;
alter table solar.leituras enable row level security;
alter table solar.config enable row level security;

revoke all on all tables in schema solar from public, anon, authenticated;
revoke all on all sequences in schema solar from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema solar to service_role;
grant usage, select on all sequences in schema solar to service_role;
