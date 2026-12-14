-- Histórico da bateria dos carros BYD. Só o que a automação precisa: sem chassi, placa ou localização (LGPD).
create table if not exists solar.carros_leituras (
  id bigint generated always as identity primary key,
  carro text not null,
  bateria_pct numeric(5,2) not null,
  autonomia_km numeric(7,1),
  lido_em timestamptz not null default now()
);
create index if not exists carros_leituras_carro_data on solar.carros_leituras (carro, lido_em desc);
alter table solar.carros_leituras enable row level security;
revoke all on solar.carros_leituras from anon, authenticated;
