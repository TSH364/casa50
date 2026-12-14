-- Só verdadeiro/falso (LGPD). Nulo = o carro não informou na leitura.
alter table solar.carros_leituras add column if not exists travado boolean;
alter table solar.carros_leituras add column if not exists portas_abertas boolean;
