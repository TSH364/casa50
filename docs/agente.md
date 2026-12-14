# Fluxo para o agente (Muse)

A Muse lê as finanças da casa por uma API própria, com um código da casa —
nunca com o login de alguém, e separado do código do Home Assistant.
**Fase 1: somente leitura.** Não há rota que lance, edite ou exclua nada.

## Ligar

1. No Fluxo, abra **Casa → Agente (Muse) → Gerar o código do agente**.
2. O código (`fluxo_agente_...`) aparece uma vez só. Guarde no **cofre de
   credenciais da Muse** — nunca em chat, arquivo ou repositório. O banco
   guarda só o sha256 do código.
3. Perdeu o código, ou quer cortar o acesso? Na mesma tela, **Trocar o
   código** (o anterior para de valer na hora) ou **Revogar**.

O escopo desta fase é só `leitura`. O código não expira sozinho: vale até
ser trocado ou revogado, e a tela mostra quando foi a última consulta.

## Endereços

Todos `GET`, com `Authorization: Bearer <código>`, resposta JSON com
valores em **centavos inteiros** (`*Cents`) e o formatado ao lado quando
ajuda, datas ISO e mês no formato `AAAA-MM`. Sem `mes`, vale o mês
corrente em America/Sao_Paulo.

| Endereço | O que devolve |
| --- | --- |
| `/api/agent/resumo?mes=2026-12` | Gasto, previsto, % do previsto, ritmo, situação, receitas, saldo, por categoria, por pessoa, orçamentos, próximas contas e metas — calculado na hora, com as regras do Início. |
| `/api/agent/lancamentos?mes=&de=&ate=&categoria=&pessoa=&cartao=&busca=&limite=` | Lançamentos do período (mês da fatura; `de`/`ate` filtram a data da compra). `categoria` aceita o id da categoria (inclui subcategorias) ou `sem`. `limite` de 1 a 500, padrão 100; período máximo de 24 meses. |
| `/api/agent/cartoes` | Cartões: dono, fechamento, vencimento, limite, ativo. |
| `/api/agent/faturas?mes=2026-12` | Faturas importadas: total informado × calculado, diferença, status, vencimento. Sem `mes`, as mais recentes. |
| `/api/agent/parcelas?mes=2026-12&meses=6` | Parcelas comprometidas mês a mês, com os itens. `meses` de 1 a 12, padrão 6. |
| `/api/agent/assinaturas?todas=1` | Recorrências ativas (todas, com `todas=1`): valor, equivalente mensal, próximo vencimento, cartão e dono. |
| `/api/agent/orcamentos?mes=2026-12` | Limites vigentes no mês e o gasto de cada categoria. |
| `/api/agent/metas` | Metas: acumulado, alvo, falta, %, aporte e projeção. |
| `/api/agent/tarefas?todas=1` | Tarefas abertas (todas, com `todas=1`): título, coluna, prazo, pessoa e valor previsto. |

A leitura é completa, incluindo lançamentos marcados como individuais —
o campo `visibility` vai na resposta para o agente tratar com discrição.
Categorias marcadas como fora dos totais continuam fora do resumo e dos
orçamentos, como nas telas; os lançamentos delas aparecem na lista.

Exemplo:

```http
GET /api/agent/resumo?mes=2026-12
Authorization: Bearer fluxo_agente_...
```

```json
{
  "mes": "2026-12",
  "gastoCents": 842310,
  "gasto": "R$ 8.423,10",
  "previstoCents": 910000,
  "pctPrevisto": 93,
  "ritmoHoje": 45,
  "situacao": "acima do ritmo",
  "receitasCents": 1250000,
  "saldoCents": 407690,
  "porCategoria": [
    { "categoria": "Mercado", "gastoCents": 182450, "gasto": "R$ 1.824,50", "lancamentos": 12, "parte": 21.7 }
  ],
  "orcamentos": [
    { "categoria": "Restaurante", "limiteCents": 60000, "gastoCents": 71200, "pct": 119, "estourado": true }
  ],
  "proximasContas": [
    { "descricao": "Condomínio", "valorCents": 85000, "valor": "R$ 850,00", "vencimento": "2026-12-10" }
  ],
  "geradoEm": "2026-12-14T15:30:00.000Z"
}
```

## Erros

| Status | Quando |
| --- | --- |
| 400 | Parâmetro inválido (mês, data, id, limite, período). |
| 401 | Sem código, ou código desconhecido, revogado ou expirado. |
| 403 | Código válido, sem permissão para esta leitura. |
| 429 | Mais de 60 pedidos em um minuto com o mesmo código. |
| 503 | A atualização do banco do agente ainda não foi aplicada. |

## Como funciona por dentro

Mesmo desenho do Home Assistant: o código vira sha256 na rota, e as
funções `agente_*` do banco (security definer, sem chave de serviço)
acham a casa pelo hash, conferem escopo/revogação/expiração e devolvem
linhas filtradas por casa, período e limite. Total, previsto e progresso
são calculados no domínio (`src/domain/agente.ts` sobre `finance.ts` e
`forecast.ts`), para os números baterem com as telas.
