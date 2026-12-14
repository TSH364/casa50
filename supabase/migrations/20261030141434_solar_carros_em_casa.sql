-- Só verdadeiro/falso: nunca coordenadas (LGPD). Nulo = sem GPS válido na leitura.
alter table solar.carros_leituras add column if not exists em_casa boolean;
