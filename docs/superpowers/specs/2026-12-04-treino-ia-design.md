# Treino criado pelo Claude — desenho

Data: 2026-12-04 · Estado: para aprovação

## Porquê

Os treinadores do clube ficam presos a preparar o treino **sem ideias e sem
formatos** de exercício novos — e sem a certeza de que o treino faz sentido
para a **intensidade** daquele dia. Escrever o plano já não é o problema: o
plano de treino da Rumia (`training-plan.js`) resolve isso. O que falta é um
adjunto com repertório: o treinador diz o objetivo, e recebe um treino
completo, do aquecimento ao retorno à calma, com a carga a subir e a descer
como deve, e com cada exercício **desenhado e animado** para o perceber antes
de chegar ao pavilhão.

O que distingue isto de pedir um treino a um chat genérico é o que a app já
sabe: o escalão, quantas atletas vêm (quem avisou que falta), as limitações
das que não estão a 100%, a fase da época e quando é o próximo jogo.

## Objetivos

- O treinador escolhe a **intensidade** (máxima, alta, média, baixa) e os
  **aspetos a treinar**; a app **aconselha** a intensidade pelo dia, sem
  decidir.
- O Claude devolve um treino detalhado em blocos, cada bloco com intensidade,
  duração, organização, desenvolvimento, pontos-chave e variantes.
- Cada bloco tem uma **animação** no campo (atletas, bola, cones, trajetórias).
- Uma **apresentação** em slides que se lê bem no **telemóvel e no tablet**.
- **"Trocar este exercício"** com o porquê, bloco a bloco.
- O treino fica no plano de treino que já existe: editável à mão, copiável
  para outro treino, guardável na biblioteca.

## Não-objetivos (agora)

- **Treino a partir do scout do último jogo.** É a fase seguinte. O pedido ao
  Claude é montado de forma a que os números do scout entrem depois como mais
  um "aspeto a treinar", sem refazer nada.
- Outras modalidades: o campo animado só desenha voleibol. A ferramenta só
  aparece com `settings.sport === 'voleibol'`.
- Conversa livre com o Claude sobre o treino.
- Mostrar o treino ou as animações às atletas no portal.
- Limites de uso, créditos ou faturação. Por agora só o clube do dono usa: o
  acesso é um **interruptor por clube** que só o admin da plataforma liga (ver
  Quem vê). Fica um **registo** de cada geração (ver Dados) em cima do qual os
  limites se constroem depois.
- Vídeo gerado.

## Anti-objetivos (falhou, mesmo que funcione)

- Um ecrã de espera de minutos no telemóvel, no pavilhão.
- Animações disparatadas (atletas fora do campo, a bola a atravessar a rede
  pelo chão) — lê-se como uma ferramenta que não percebe de voleibol, e
  deixa de ser aberta.
- A app a **decidir** a intensidade em vez do treinador.
- Nomes de atletas a sair do clube para a Anthropic.
- Um treino gerado que não se pode editar, copiar ou guardar como os outros.

## Abordagens consideradas

1. **Tudo numa chamada** (treino + animações de uma vez). Simples, mas 2–3
   minutos de espera e uma animação errada estraga tudo.
2. **Primeiro o treino, depois as animações em paralelo — ESCOLHIDA.** O
   treino aparece em menos de um minuto; cada bloco pede a sua animação logo a
   seguir, e vão surgindo. Uma animação falhada não estraga o treino; a troca
   refaz só um bloco. Custa ~20% mais e tem mais peças.
3. **Catálogo de desenhos fixos**, o Claude escolhe e ajusta. Nunca erra e é
   instantâneo, mas contraria a razão disto existir: faltam formatos NOVOS, e
   um catálogo esgota-se num mês.

## Como funciona — percurso do treinador

1. Abre o plano de um treino (o modal de sempre, a partir do Calendário, do
   Painel ou das Presenças). Com acesso à ferramenta aparece **"Criar com o
   Claude"** no topo do separador Plano. Se o plano já tem blocos, o botão
   continua lá, mas pede confirmação: o treino novo **substitui** os blocos.
2. Abre-se um formulário curto (um ecrã de telemóvel, sem scroll se possível):
   - **Intensidade**: quatro botões (Máxima · Alta · Média · Baixa). Nenhum
     vem escolhido; por cima, a linha de conselho (ver Regras do conselho).
   - **Aspetos a treinar**: botões de um toque (receção, serviço, passe,
     ataque, bloco, defesa, side-out, transição, contra-ataque, jogo
     reduzido…) + uma linha livre. Pelo menos um.
   - **Duração** (vem do evento; editável) e **atletas** (vem do plantel menos
     quem respondeu "não vou"; editável).
   - **Material**: vem de `training_plans.material` se existir; texto livre.
3. **"Criar treino"** → estado "A preparar o treino…" (tipicamente < 60 s). Os
   blocos aparecem gravados no plano; cada um com "A desenhar…" no sítio da
   animação.
4. As animações chegam em paralelo, uma por bloco, e são gravadas à medida
   que chegam.
5. **"Apresentação"** abre os slides (ver abaixo). Cada bloco, na lista e no
   slide, tem **"Trocar este exercício"**.

### Regras do conselho de intensidade

Calculado no browser, a partir de dados que já existem:
- dias até ao próximo **jogo** da equipa (`events`, tipo `jogo`);
- a **fase** da equipa nessa data (`training_phases`).

| Situação | Conselho |
|---|---|
| Fase `paragem` / `transicao` / `off_season` | baixa a média |
| Véspera de jogo (1 dia) | baixa |
| 2 dias antes | média |
| 3–4 dias antes | alta a máxima |
| 5+ dias / sem jogo à vista | alta |
| Fase `pre_epoca` e sem jogo a ≤ 2 dias | alta |

A linha diz a razão em palavras ("Jogo sábado com o X — a 2 dias costuma ser
dia de média"). É um conselho: nenhum botão vem pré-escolhido.

### Trocar este exercício

- No bloco (lista e slide): "Trocar este exercício" abre um diálogo pequeno com
  **motivos de um toque** ("Faltam bolas/material", "Muito longo", "Muito
  complexo", "Pouco intenso", "Demasiado intenso", "Já fizemos esta semana",
  "Não serve para o número de atletas") + linha livre. **O porquê é
  obrigatório** (um toque ou texto).
- O Claude recebe o treino inteiro, o bloco a trocar e o motivo; devolve UM
  bloco que mantém a duração aproximada e o lugar na curva de intensidade
  (salvo se o motivo for sobre intensidade). Substitui no mesmo `position`;
  depois pede a animação desse bloco.

### A apresentação

Ecrã inteiro (como o plano de treino já é no telemóvel), um slide por vez,
deslizar com o dedo e setas no tablet/teclado.

- **Slide 0 — o treino**: equipa, dia, duração total, aspetos, intensidade
  escolhida e a **curva de carga** (uma barra por bloco, altura = intensidade,
  largura = duração).
- **Um slide por bloco**: em cima, o **campo animado** (a tocar em ciclo, com
  pausa/passo a passo e a legenda do passo atual); por baixo, nome, categoria,
  duração, intensidade, organização, desenvolvimento, pontos-chave e variantes
  (progressão / simplificação). No telemóvel na vertical o campo ocupa a
  largura e o texto desliza por baixo; no tablet deitado ficam lado a lado.
- Funciona sem rede depois de aberto (tudo está em `state`).
- `prefers-reduced-motion`: as animações mostram os passos parados, com setas.

## Animações

### Formato (o que o Claude escreve, em `training_plan_items.animation`)

Coordenadas em **metros**, no sistema do `tactical-court.js` (`COURT`: x 0–9,
rede em y=3, o nosso campo para y maior até 12, o adversário até −6).

```json
{
  "view": "meio" | "inteiro",
  "pieces": [
    { "id": "a1", "kind": "atleta", "side": "nos" | "adv", "label": "R1" },
    { "id": "b",  "kind": "bola" },
    { "id": "c1", "kind": "cone" },
    { "id": "t",  "kind": "treinador" }
  ],
  "steps": [
    {
      "caption": "O treinador serve para a zona 5",
      "at": { "a1": [1.5, 10.5], "b": [4.5, -4], "t": [4.5, -4.5] },
      "arrows": [ { "from": [4.5, -4], "to": [1.5, 10.2], "kind": "bola" | "corrida" | "passe" } ]
    }
  ]
}
```

- O passo 0 dá a posição inicial de TODAS as peças; os seguintes só as que
  se movem. Entre passos as peças deslizam (~1,2 s por passo), e a animação
  repete.
- Máximo de 16 peças e 8 passos por animação.

### Validação (no servidor, antes de devolver)

- Coordenadas fora de x ∈ [−2, 11], y ∈ [−8, 14] → recusada.
- Ids de peças nos passos que não existem em `pieces` → recusada.
- Passo 0 sem todas as peças → recusada.
- Recusada = a função pede **uma** vez mais ao Claude com o erro; se falhar
  outra vez, o bloco fica com "Animação indisponível · Tentar de novo".
- (Isto não garante bom voleibol; garante que o desenho não é absurdo. O
  prompt é que tem de levar o voleibol.)

### Desenho

Módulo novo `src/drill-anim.js`: desenha a animação em SVG com as constantes
de `COURT` e as mesmas classes visuais do campo tático (`tb-*`), mais cone,
treinador e setas. Não reaproveita `courtSVG` (que é o modelo de decisão
ator/opções); reaproveita as constantes, o estilo e o `viewBox` calculado à
volta das peças (a ideia do `viewWindow`).

## Arquitetura

### Edge Function `generate-training` (com verificação de JWT)

Um endpoint, três ações:

| Ação | Entrada | Saída |
|---|---|---|
| `plan` | event_id, intensidade, aspetos, duração, nº atletas, material | blocos do treino (sem animação) |
| `animate` | event_id, um bloco | animação desse bloco |
| `swap` | event_id, treino atual, índice do bloco, motivo | um bloco novo |

- **Quem pode**: a função lê o perfil de quem chama (com o JWT dele, para o
  RLS valer) e recusa se o papel não for `coordenador` ou `treinador` com o
  treino numa das suas equipas, se o clube não tiver o **interruptor**
  `organizations.ai_training_enabled` ligado, ou se o clube não estiver
  ativo/trial válido. **Não** se usa o módulo `ia` do plano: os planos
  `trial`/`pro`/vazio mapeiam para Clube+ (`PLAN_ALIASES`, fail-open), e isso
  dava chamadas pagas sem limite a qualquer clube em demonstração.
- **O contexto do clube lê-se NO SERVIDOR** (com o JWT do utilizador): escalão
  e género da equipa, fase, dias até ao jogo, contagem por posição das
  atletas que vêm, as limitações. O browser só manda o que o treinador
  escolheu. Assim o browser não pode inventar contexto.
  - Se o treinador mudar o número de atletas no formulário, manda-se esse
    total e o servidor escala a contagem por posição na mesma proporção
    (decisão de quem desenhou: o treinador sabe quantas vêm; a distribuição
    por posição continua a vir do plantel).
- **A função NÃO escreve no plano.** Devolve JSON e é a app que grava, pelos
  caminhos de sempre (`upsertTrainingPlan`, `createRows`, `updateRow`) — o
  RLS de `training_plan_items` continua a ser quem decide.
- **Escreve só o registo de uso** (`ai_generations`), com a chave de serviço e
  `org_id` posto à mão.
- Segredo: `ANTHROPIC_API_KEY` (Edge Functions → Secrets). Nunca no browser.

### Chamada ao Claude

- SDK oficial (`npm:@anthropic-ai/sdk` no Deno), modelo `claude-opus-5-5`,
  pensamento adaptativo; esforço `medium` para `plan` e `swap`, `low` para
  `animate`. Saída estruturada (`output_config.format` com JSON Schema) —
  sem parsing de texto livre. `fallbacks` do lado do servidor ligado
  (`"default"`), e `stop_reason: "refusal"` tratado com mensagem em PT.
- Prompt de sistema fixo (o "treinador-adjunto de voleibol"): princípios de
  construção de um treino por intensidade, as categorias da app
  (`PLAN_CATEGORIES`), o sistema de coordenadas do campo, regras de
  animação, português europeu. Em cache (`cache_control`).
- Respostas em streaming do lado da função (evita timeouts); o browser recebe
  a resposta final.
- **Privacidade**: nenhum texto escrito sobre uma atleta sai do clube. Vai:
  escalão, género, número de atletas por posição, e a disponibilidade **só em
  contagens pelo estado** (`athlete_availability.status`: "2 limitadas, 1 em
  recuperação" — das que vêm ao treino). O campo `limitations` é texto livre
  da fisio e pode ter nome ou diagnóstico: **nunca** se envia. O prompt pede
  ao Claude que, havendo limitadas, inclua em cada bloco uma variante de
  menor impacto (sem saltos / sem contacto), que o treinador aplica a quem
  sabe que precisa.

### Campos de um bloco devolvidos pelo Claude

`name`, `category` (chaves de `PLAN_CATEGORIES`), `duration_min`, `intensity`,
`objective`, `organization`, `reps`, `material`, e o texto do bloco. O texto
grava-se em `description` com secções fixas ("Desenvolvimento", "Pontos-chave",
"Progressão", "Simplificação") — fica editável no formulário do bloco que já
existe, e viaja com o "Copiar de outro treino" e a biblioteca sem colunas
novas. A apresentação lê as secções pelos títulos.

## Dados (migração `supabase/treino-ia.sql`)

- `training_plans`: `intensity text` (check `maxima|alta|media|baixa`), `focus
  text[]` (os aspetos), `ai_generated_at timestamptz`.
- `training_plan_items`: `intensity text` (mesmo check), `animation jsonb`,
  `material text` (o bloco tinha `material` no Claude e na biblioteca mas não
  na linha do plano — decisão de quem desenhou: acrescenta-se, para a cópia
  da biblioteca continuar direta).
- `exercises`: `intensity text`, `animation jsonb` — "Guardar na biblioteca" e
  "Da biblioteca" copiam também a animação (a regra da cópia).
- `organizations.ai_training_enabled boolean not null default false` — o
  interruptor. Só se escreve pela RPC `admin_set_org_ai_training(p_org,
  p_enabled)`, `security definer`, que recusa quem não for
  `is_platform_admin()` (a lógica do `admin_set_org_status`).
  `admin_list_orgs` passa a devolver a coluna, e a lista de clubes em
  `admin.js` ganha o interruptor "Treino com o Claude".
- `ai_generations`: `id`, `org_id` (default `current_org_id()`, FK em
  cascata, política RESTRICTIVE de isolamento), `user_id`, `event_id`,
  `action` (`plan|animate|swap`), `model`, `input_tokens`, `output_tokens`,
  `ok boolean`, `error text`, `created_at`. Leitura só ao coordenador e ao
  admin da plataforma; sem política de escrita (só a função escreve).
- A app só oferece a ferramenta depois da migração (`state.aiTrainingReady`,
  sondado no `loadAll` como os outros `*Ready`).

## Quem vê

- Coordenador e treinador (nas suas equipas), num clube com o interruptor
  ligado e modalidade voleibol. A app lê o interruptor da organização já
  carregada (`state.org`/equivalente) para decidir se desenha o botão; a
  Edge Function volta a verificar. Não é uma secção configurável: é a ferramenta do
  próprio treinador, como os Pedidos e o Scout.
- O botão "Criar com o Claude" só aparece a quem pode escrever no plano
  (`canEdit` + RLS).

## Erros

- Sem rede / função em baixo / resposta recusada: mensagem em PT no
  formulário, nada gravado, os blocos antigos intactos (a substituição só
  acontece quando o treino novo chegou).
- Animação falhada: o bloco fica, com "Tentar de novo".
- Fechar o plano a meio das animações: as que chegarem já não se gravam; o
  bloco mostra "Gerar animação" da próxima vez.

## Deixado a quem constrói

- O texto exato do prompt de sistema e os JSON Schemas.
- O desenho visual dos slides e do campo (seguindo o design system da app).
- A lista final de "aspetos a treinar" de um toque.
- Como o "Gerar animação" em falta se mostra na lista do plano.
- Testar com 3–4 treinos reais do clube antes de dar por terminado.
