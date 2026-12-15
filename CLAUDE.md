# CLAUDE.md — Arquitetura da Rumia

Guia para quem (humano ou IA) trabalhar neste projeto. Para instruções de
instalação e setup, ver [`README.md`](README.md).

## Visão geral

Aplicação web **vanilla JavaScript** (sem framework) servida pelo **Vite**.
A persistência e a autenticação são do **Supabase**.

**Modelo multi-tenant (SaaS):** cada clube é uma **organização** (`organizations`)
com os dados totalmente isolados dos outros. Todas as tabelas de dados têm
`org_id` (com `default current_org_id()`) e uma política **RESTRICTIVE** de
isolamento por clube, que se combina (AND) com as políticas de papel já
existentes — um clube nunca vê linhas de outro. Dentro de cada clube mantém-se
o modelo **partilhado por papel**: os utilizadores desse clube veem/editam
conforme o `role` + RLS. Ver `supabase/multitenant.sql` (corre DEPOIS de
`schema.sql` e `notifications.sql`).

- **Onboarding**: quem se regista sem convite fica "pendente" (perfil com
  `org_id` nulo) e cria o seu clube em `onboarding.js` (RPC `create_club`,
  arranca em período de demonstração/trial).
- **Convites**: o coordenador gera um link `?invite=<token>` (RPC
  `create_invitation`); o convidado regista-se e o token é resgatado no arranque
  (RPC `redeem_invitation`, ver `app-shell.js`), ligando a conta ao clube.
- **Convite de atleta** (`supabase/convite-atleta.sql`):
  `org_invitations.player_id` deixa o convite nascer **já ligado a uma ficha**.
  Gera-se no perfil do atleta ("Acesso ao portal"), onde o coordenador o escolhe
  pelo NOME; o resgate preenche `players.user_id` sozinho. Isto existe porque
  `profiles` **não guarda nome** — só email: sem isto o coordenador tinha de
  adivinhar, por um `familia.costa@sapo.pt`, qual das contas era a Maria, e um
  vínculo errado dá ao atleta as presenças, quotas e o **cartão QR** de outro.
  O servidor força `role='atleta'`, valida que a ficha é do clube e substitui
  qualquer convite pendente do mesmo atleta.
- **Quem chega por um link de convite não vê um ecrã de login qualquer**
  (`login.js`, `app-shell.js`, `onboarding.js`): o `main.js` guarda o
  `?invite=` em `localStorage` e limpa-o do endereço, e o resgate só acontece
  depois de haver sessão. Pelo meio, o ecrã de login era o normal — aberto em
  "Entrar", sem uma palavra sobre o convite — e uma família que nunca teve
  conta ficava a preencher um formulário de login com uma conta que não
  existe: o link parecia não fazer nada. Com convite pendente, o login abre em
  **"Criar conta"** e explica-o num aviso (os separadores continuam a poder
  trocar-se: o convite é resgatado à mesma se a conta já existir).
  - **Um convite que falha não pode cair no onboarding em silêncio**: sem
    clube, o passo seguinte é criar um — ou seja, um link expirado convidava
    uma família a **criar um clube**. O erro do resgate viaja para o
    `renderOnboarding` como `notice` e diz o que aconteceu e o que fazer.
  - **O `localStorage` sozinho não aguenta o percurso real.** O link abre no
    browser interno do WhatsApp; o email de confirmação abre no Safari — outro
    armazenamento, convite perdido. E perder o convite não dá erro nenhum: a
    conta fica sem clube e a app propõe-lhe **criar um clube**, que foi o que
    aconteceu às primeiras famílias convidadas. Por isso o token viaja também
    nos **metadados da conta** (`signUp` → `options.data.invite_token`, lido no
    arranque a partir da sessão) e no `emailRedirectTo`, que devolve o
    `?invite=` no endereço. Servidor e URL cobrem o que o dispositivo não
    guarda.
  - **O onboarding tem a saída de emergência**: "Tens um convite do teu
    clube?" — cola-se o link (ou só o código) e resgata-se ali. É onde a
    pessoa aterra quando tudo o resto falha, e sem isto a única ação
    disponível nesse ecrã era criar um clube que ela não quer. Serve também
    quem já criou conta antes disto existir.
  - **O token é apagado também quando NÃO é usado**: quem já tem clube (o
    coordenador a testar o link) deixava-o guardado para sempre no
    dispositivo, à espera de ser resgatado por outra conta mais tarde.
- **Convites de atleta em lote** (`supabase/convites-massa.sql`,
  `views/convites-portal.js`): ficha a ficha resolve um caso isolado e falha na
  escala real — dar acesso a um escalão eram vinte fichas abertas, vinte
  cliques e vinte links copiados um a um, com o clipboard a ser reescrito a
  cada clique. Nos Plantéis, cada equipa tem "Convidar para o portal" (com o
  número de atletas ainda sem conta): escolhem-se os atletas, `create_invitations_bulk`
  devolve um convite POR ATLETA numa só chamada, e cada linha traz o link
  pronto a enviar por email ou WhatsApp (o canal sai do `guardian_contact`, que
  é texto livre), a copiar, a exportar em `.csv` ou a imprimir em talões com QR
  (`invite-slips.js`).
  - **Continua a ser um link por ficha.** Um link "da equipa" que várias
    pessoas abrissem ligava contas ao atleta errado — que é exatamente o que o
    convite ligado à ficha existe para evitar. O lote só poupa cliques.
  - **Quem já tem conta ou não é do clube é ignorado em silêncio**, não faz
    falhar o lote: num grupo de vinte, rebentar tudo porque um atleta já
    entrava na app obrigava o coordenador a descobrir qual e a repetir a
    seleção. O número devolvido diz quantos convites saíram mesmo.
  - **Nada é enviado pelas costas de ninguém**: os botões abrem o email/WhatsApp
    com o texto escrito, e quem carrega vê a mensagem antes de a mandar.
- **Guia de entrada no portal** (`supabase/grupo-whatsapp.sql`,
  `join-guide.js`, `join-poster.js`, `views/guia-entrada.js`): o convite dá o
  acesso, mas não dá a app. Depois do link cada família ainda tem de instalar
  a Rumia no ecrã principal, ligar as notificações e entrar no grupo do
  escalão — e isso explicava-se **pessoa a pessoa**, vinte vezes por equipa,
  ficando por explicar a quem chegasse a meio da época.
  - **O convite e o guia são a MESMA mensagem.** Cada atleta continua a ter o
    SEU link, ligado à sua ficha (`create_invitations_bulk`) — o que mudou é
    que a mensagem que segue com ele já leva os passos seguintes. Mandar o
    link e deixar o resto "para depois" era mandar meia coisa: a segunda
    mensagem, na prática, nunca chegava a ser escrita. O guia sem link
    (mensagem do escalão e cartaz) é a mesma coisa com o primeiro passo
    genérico, para quem ainda não tem convite ou já entrou.
  - **Mensagem com todos** (`rosterInviteMessage`): uma mensagem só, com o link
    de cada atleta lá dentro, para publicar no grupo em vez de mandar vinte.
    Poupa vinte envios e **é uma troca**: numa mensagem partilhada cada família
    vê os links das outras, e um link aberto pela pessoa errada liga a conta à
    FICHA errada — presenças, quotas e cartão QR de outra atleta. Por isso o
    aviso vai no próprio texto (onde é lido por quem o recebe, e não só no
    painel do coordenador), a lista atleta a atleta continua a ser o caminho
    recomendado, e a mensagem mostra-se por inteiro antes de sair daqui.
  - **"Aberto" não é "enviado"**: a lista marca as linhas cujo envio já foi
    aberto, para não se perder o sítio a meio de vinte nomes. O envio decide-se
    dentro do WhatsApp/email, fora da app — por isso a marca vive na sessão do
    painel e não na base de dados, e diz-se o que é.
  - **Instalar não é conforto**: no iPhone a Apple só entrega push a uma PWA
    instalada (`push.js`). Sem esse passo o clube manda avisos que nunca
    chegam e ninguém dá por isso — por isso o passo é o segundo da lista e
    di-lo com todas as letras.
  - **Os passos vivem num sítio só** (`joinSteps`) e têm dois desenhos: a
    mensagem para colar no grupo e o cartaz A4 para afixar. Escritos duas
    vezes divergiam à primeira correção, e o cartaz é o que fica meses na
    parede.
  - **O cartaz existe porque a mensagem só chega a quem está no grupo**: o pai
    que veio buscar a filha e o atleta que entrou em janeiro são exatamente
    quem fica de fora. Leva o QR da app e o do grupo, e **nenhum link
    pessoal** — um cartaz é público e o convite está ligado a uma ficha.
  - **O link do grupo é da EQUIPA** (`teams.whatsapp_url`) e não das
    definições do clube: na formação os grupos são por escalão, e um link
    único mandava os pais dos infantis para o grupo dos séniores. É opcional —
    sem ele o guia sai à mesma, sem esse passo — e passa por `safeUrl`, como
    as ligações do plano de treino.
- **Site público do clube** (`supabase/site-publico.sql`,
  `supabase/site-conteudo.sql`, `site.html`, `src/site/`,
  `views/site-definicoes.js`, `views/site-conteudo.js`): `<clube>.rumia.pt`,
  sem login, para pais, adeptos e patrocinadores — carrossel de fotos dos
  jogos, calendário mensal, resultados e balanço por equipa, equipas (com
  plantel, se publicado), notícias, loja do clube, história, patrocinadores
  com logótipo, contactos e um formulário de inscrição. Os dados
  são os da app: o resultado de sábado aparece no site quando é registado.
  - **Nenhum atleta sai da app por omissão**: nem nome, nem número, nem foto,
    nem estatística. A única exceção é o plantel que o coordenador publica
    (ver abaixo). E só JOGOS: os treinos dizem onde estão crianças a horas
    fixas todas as semanas.
  - **As tabelas não ganham política para o `anon`** (uma política é por
    linha, não por coluna). O site lê por RPCs `security definer`
    (`public_club_site`, `public_site_signup`) que devolvem só os campos
    públicos e filtram o `org_id` à mão.
  - **Publicar é um gesto explícito**: `organizations.site_enabled` nasce falso
    e o endereço (`organizations.slug`, único entre clubes) só se escreve pela
    RPC `set_club_site`, do coordenador. O resto (secções, escalões
    escondidos, contactos) vive em `settings.site` (jsonb). Um clube suspenso
    ou com o trial expirado fica sem site.
  - **Pré-visualização**: aberto das Definições (`/site.html?clube=<slug>`, na
    origem da app) o site leva a sessão, e o servidor mostra o site do
    PRÓPRIO clube antes de publicado, com uma faixa a dizê-lo.
  - **O pedido de inscrição é um `prospect`** (`source = 'site'`) com aviso ao
    coordenador: consentimento obrigatório e escrito na ficha, teto de 20 por
    hora por clube e o mesmo nome+contacto não duplica no mesmo dia.
  - **O site não importa nada da app** (nem o supabase-js): poucas chamadas
    `fetch`, ~36 KB comprimido (o movimento e o 3D são código próprio, sem bibliotecas). É outro ponto de entrada do Vite
    (`vite.config.js`) e o `vercel.json` encaminha `*.rumia.pt` (fora
    `www`/`app`) para `site.html`.
  - **É uma página com rotas no hash** (`#/calendario`, `#/equipas/<id>`,
    `#/noticia/<id>`, `#/loja`, `#/historia`…): os dados chegam todos numa
    chamada, por isso mudar de secção não espera pela rede e cada endereço é
    partilhável. As âncoras da primeira versão (`#agenda`) continuam a abrir.
    **O menu só mostra o que tem conteúdo** — uma "Loja" que abre vazia lê-se
    como um site abandonado — e passa a gaveta quando não cabe na barra
    (`fitNav`): depende do comprimento do nome do clube, não de uma largura.
  - **Conteúdos do site** (`supabase/site-conteudo.sql`,
    `views/site-conteudo.js`, nas Definições → Site): galeria (`site_photos`,
    o carrossel do início, cada foto opcionalmente ligada a um jogo — a
    legenda "vs X · 3–1" sai do jogo), notícias (`site_posts`, só as
    publicadas; `published_at` carimbado pelo servidor na 1.ª publicação),
    loja (`site_products`) e pedidos da loja (`site_orders`). Imagens no
    bucket PÚBLICO `site-media` (é para toda a gente ver). História, marcos,
    plantéis publicados e logótipo/link de cada patrocinador vivem em
    `settings.site` (jsonb). Tudo só do coordenador. Não vão no `loadAll`:
    `loadSiteContent()` carrega-os ao abrir o ecrã (`state.siteContent`:
    `null` por carregar, `false` sem migração).
  - **A loja não cobra.** `public_shop_order` grava o pedido (com cópia do nome
    e do preço do artigo nesse momento) e avisa o coordenador, que combina
    pagamento e entrega — as mesmas defesas do pedido de inscrição
    (consentimento, 20/hora por clube, sem duplicar no mesmo dia).
  - **O visual é escuro, imersivo e em movimento** (`site.css`, `fx.js`):
    letra larga e pesada em itálico (Archivo variável, uma família só),
    vidro fosco, brilhos na cor do clube, fitas que deslizam e objetos em 3D.
    Tudo continua a sair das duas cores que o clube já escolhe nas Definições
    — o coordenador não configura nada a mais. Foi um site claro de blocos e
    riscas (Barlow Condensed); a estrutura, as rotas e os dados são os mesmos.
    - **Um fundo escuro não aguenta qualquer cor de clube**: um azul-marinho
      ou um preto não se leem em cima dele. `applyTheme` deriva `--hi` (a cor
      de destaque clareada até se ler) e `--glow` (a principal clareada, para
      os brilhos); `--brand`/`--accent` ficam para os blocos cheios. Só se
      clareia o que é mesmo escuro — um vermelho vivo fica vermelho, não rosa.
    - **Os logótipos dos patrocinadores ficam numa placa branca**: são
      desenhados para fundo claro, e num site escuro um logótipo preto
      desaparecia — que é o contrário do que o patrocinador pagou.
    - **Nada do movimento esconde conteúdo se falhar**: o CSS só esconde o que
      vai "entrar" com a classe `fx` no `<html>`, que é o JS que a põe.
    - **Só se anima a ENTRADA numa página** (`mountFx({ animate })`): trocar
      de escalão ou abrir "mostrar mais" re-desenha a mesma, e uma lista que
      entra outra vez a cada toque é ruído — a regra do «Movimento» da app.
      No fim da entrada o elemento perde o `data-rv`: a transformação da
      entrada não pode ficar a disputar a da inclinação 3D.
    - **O que mexe**: títulos que entram linha a linha (`kinetic`), blocos que
      se revelam ao deslizar (em escada), números que contam, a fita de
      resultados e a dos patrocinadores a dar a volta (a lista vai duas vezes;
      a segunda é `aria-hidden`), paralaxe e Ken Burns no topo, cartões que se
      inclinam com o rato e um foco de luz que o segue, a barra de progresso
      e a galeria em ecrã inteiro (`openLightbox`, em vez de abrir a foto
      noutro separador). Com `prefers-reduced-motion` cala-se tudo e as fitas
      passam a deslizar com o dedo.
  - **A loja é em 3D, a partir das FOTOS** (`stage3d` no `site.js`, a montra
    no `fx.js`): cada artigo é um objeto com espessura — a foto empilhada em
    nove camadas no eixo Z — que balança sozinho e roda com o dedo, o rato ou
    as setas, com inércia. Uma foto de fundo transparente (PNG) dá o recorte
    da peça; uma foto normal dá uma placa com espessura.
    - **É CSS 3D e não WebGL com modelos**: o clube tem fotos, não tem um
      `.glb` por artigo, e uma loja 3D que só funciona para quem modelar cada
      camisola é uma loja 3D que nenhum clube chega a ter. Também não
      descarrega biblioteca nenhuma. Modelos a sério (upload de `.glb`) são
      uma decisão à parte — pedem coluna, bucket e ecrã de upload.
    - **Cada artigo tem página própria** (`#/loja/<id>`, `productHTML`): a
      montra de um lado, o tamanho e "Encomendar" do outro. O tamanho
      escolhido lá segue para o diálogo do pedido. O primeiro artigo é a
      montra grande da loja e do bloco da loja no início (`showcaseHTML`).
    - **A montra só anima enquanto está à vista** (um `IntersectionObserver`
      liga e desliga o `requestAnimationFrame`).
  - **O topo do início muda com o dia** (`heroMoment`): há jogos HOJE ("Hoje
    há voleibol", o jogo seguinte e a hora a que começa), a última jornada
    acabou há três dias ou menos (o balanço dela, com os marcadores), o resto
    da semana (o próximo jogo) e, sem jogos à vista, o nome e o lema. Um clube
    vive ao ritmo do fim de semana, e uma página igual no sábado e na terça
    não dá razão nenhuma para voltar. Por cima, uma **faixa com os últimos
    resultados de todos os escalões**; por baixo, os jogos da semana com
    "Como chegar" e "Adicionar ao calendário" (`.ics` feito no browser, hora
    sem fuso). O que já está no topo não se repete nos blocos de baixo.
  - **O resultado sai do site em imagem** (`share-card.js`, carregado só ao
    carregar em "Partilhar"): um cartão 9:16 com as cores do clube, para as
    histórias do Instagram e o WhatsApp, que é de onde chega o público. É um
    `<canvas>` no browser — sem servidor. Abre-se uma pré-visualização e quem
    a vê escolhe partilhar ou descarregar. Um emblema noutro domínio sem CORS
    "suja" o canvas: aí a imagem sai sem emblema em vez de não sair.
  - **No telemóvel, "Inscreve-te" e "Como chegar" ficam fixos em baixo**
    (`dockHTML`): no fim de uma página longa ninguém chegava à faixa de
    inscrição. O patrocinador principal (o primeiro Ouro) tem lugar próprio no
    início, com "Patrocinar o clube".
  - **"O Clube"** (`#/clube`, `clubHTML`; `#/historia` abre lá): a mascote,
    o hino (letra, gravação a tocar no próprio site e/ou link), os símbolos (o
    emblema e as cores, com o que significam) e a história, numa página só —
    é o que os sites dos clubes têm numa página própria, e a mascote é o que
    os mais novos procuram, por isso também tem uma chamada no início.
    Escreve-se nas Definições → Site, no cartão "O Clube" (`settings.site`:
    `symbols`, `mascot`, `anthem`; secção `clube`), e o que ficar vazio não
    aparece — nem no menu. A gravação do hino vai para o mesmo bucket
    `site-media`, que passou a aceitar áudio até 12 MB (`uploadSiteAudio`; as
    imagens continuam a ser reduzidas antes de subir).
  - **A exceção à regra "nenhum atleta sai da app" é o plantel PUBLICADO**,
    escalão a escalão (`settings.site.roster_teams`, nasce vazio): número,
    posição e o nome abreviado ("Ana S."), cortado no SERVIDOR
    (`site_short_name`) — o nome completo nunca chega à rede. Nem foto da
    ficha, nem idade, nem estatística. Os treinadores (adultos, a cara pública
    do escalão) aparecem sempre.
- **Subscrições**: `organizations.status` (`trial`/`ativa`/`suspensa`/
  `cancelada`) + `trial_ends_at`. O *gate* em `app-shell.js` (`orgAccess()`)
  bloqueia clubes inativos (`subscription-blocked.js`).
- **Planos** (tabela `plans`, ver `supabase/plans.sql`): 3 níveis (Treinador,
  Clube, Clube+) via `organizations.plan`. Eram cinco — o nível de entrada mais
  barato ancorava o preço de todos os outros, e escolher entre "Essencial" e
  "Clube" obrigava o clube a decidir, antes de experimentar, se ia querer
  departamento médico. Os planos antigos (`solo`, `treinador_plus`,
  `essencial`) mapeiam sempre PARA CIMA em `PLAN_ALIASES`, e
  `supabase/plans-consolidacao.sql` move os clubes na base de dados: tirar um
  módulo a quem já o usava é a forma mais rápida de o perder. São
  **editáveis** pelo admin da plataforma em `admin.js` (Plataforma → Planos):
  módulos premium incluídos (`quotas`, `medico`, `fisica`, `equipamentos`,
  `encomendas`, `documentos`, `financeiro`, `ia` — catálogo em
  `PLAN_FEATURE_CATALOG`) e limites (`max_escaloes`, `max_users`). A app
  carrega-os em `state.plans`; `plans.js` lê daí (com `DEFAULT_PLANS` como
  recurso se a tabela ainda não existir). `canAccess()` combina papel +
  `planAllowsFeature`; os limites têm avisos de upgrade em `planteis.js`
  (escalões) e `utilizadores.js` (utilizadores). Planos legados (`pro`/`trial`)
  mapeiam para acesso total (fail-open). Gating é de UI — enforcement por plano
  no RLS/triggers é follow-up (os módulos sensíveis já têm RLS por papel).
- **Admin da plataforma** (o vendedor): tabela `platform_admins`, ACIMA do
  coordenador. A vista `admin.js` (entrada "Plataforma" no rodapé, só para
  `is_platform_admin()`) lista os clubes e gere planos/estados por billing
  manual (RPCs `admin_list_orgs`, `admin_set_org_status`).
- **Eliminar clubes e contas** (`supabase/eliminar-clubes.sql`): quem
  experimentou a demonstração e não ficou ficava para sempre na lista, a contar
  como cliente. Suspender esconde o problema; eliminar é decisão comercial
  normal e tem de existir na app — se só existir no SQL Editor, ou não se faz,
  ou faz-se à mão, que é onde se apaga o clube errado.
  - **Não é o arquivar (`archived_at`) das entidades do clube**: isto é
    irreversível. `admin_delete_org` apaga a linha de `organizations` e o
    `ON DELETE CASCADE` do `org_id` leva atrás TODOS os dados desse clube. Por
    isso o ficheiro começa por **acrescentar a FK em cascata** a qualquer tabela
    com `org_id` que ainda não a tenha: um `org_id` sem cascata deixava linhas
    órfãs de um cliente já apagado.
  - **As contas dos membros são uma decisão à parte** (`p_delete_users`): um
    clube de demonstração que nunca arrancou não deixa contas úteis; um clube
    que fechou mas cujo coordenador vai abrir outro deve manter a conta —
    `profiles.org_id` é `on delete set null`, por isso a pessoa volta ao
    onboarding em vez de ficar sem nada.
  - **Nunca apaga quem está a apagar**: a função recusa o clube do próprio admin
    e, ao limpar as contas, salta a sua e as dos outros `platform_admins`.
    Eliminar um clube não pode ser a forma de perder o acesso ao painel.
  - `admin_delete_user` trata das contas soltas (registou-se, espreitou e nunca
    voltou — perfil sem clube). Se for a dona de um clube, o clube fica sem dono
    (`owner_id` é `set null`) mas **não** é eliminado por arrasto.
  - **Fica registo** (`platform_deletions`, leitura só para admin, sem política
    de escrita): apagar sem deixar rasto é a única forma de nunca se saber o que
    aconteceu a um cliente. Guarda nome, contagens e quem apagou.
  - **Confirma-se escrevendo o nome do clube**, não com um `confirmDialog`: a
    lista tem os clubes todos lado a lado e um clique não distingue nomes
    parecidos. `admin_list_orgs` passou a devolver `last_activity` (último
    início de sessão dos membros) e há uma secção **Contas** com filtros "sem
    clube" e "sem entrar há 30+ dias" — sem isso o painel não distingue o clube
    que trabalha todos os dias do que entrou uma vez em março, e é essa
    diferença que decide o que se elimina.
- **Convites (UI)**: em `utilizadores.js` o coordenador cria convites (papel +
  acessos), copia o link `?invite=<token>` e revoga-os. A lista vem de
  `state.invitations`.
- **Eliminar utilizadores do clube** (`supabase/remover-utilizadores.sql`, RPC
  `delete_org_member`): a lista de Utilizadores só CRESCIA. O treinador que
  saiu em dezembro, a conta de teste de um convite colado duas vezes, a atleta
  que mudou de clube — ficavam lá todos, com papel e acessos, a ocupar lugares
  do limite do plano e a poluir os seletores de vínculo. Baixar o papel para
  "Leitura" não resolve: continua a ser uma conta com entrada no clube.
  - **É irreversível e apaga a CONTA** (`auth.users`), não só o vínculo. Não é
    o arquivar (`archived_at`) das entidades do clube.
  - **A FICHA não morre com a conta**: `coaches.user_id` e `players.user_id`
    são `on delete set null`, por isso o histórico do treinador e as presenças,
    quotas e cartão QR da atleta ficam intactos — o que se perde é o acesso.
    Apagar a conta de uma atleta não pode apagar a atleta, e o diálogo diz-lhe
    isso pelo nome antes de confirmar.
  - **Três contas que o servidor recusa sempre**, porque cada uma é uma forma
    de o clube ficar sem ninguém a poder repor o engano: a própria, a **dona
    do clube** (`organizations.owner_id`) e um admin da plataforma. A UI
    explica-as em vez de esconder o botão — um botão em falta lê-se como uma
    avaria.
  - **Confirma-se escrevendo o email**, não com um `confirmDialog`: a lista são
    emails parecidos lado a lado e um clique não os distingue. É a mesma
    decisão do `admin_delete_org`.
  - **Fica registo** em `platform_deletions` (leitura só do admin da
    plataforma), com o papel e quantas fichas ficaram sem conta. O `insert` vai
    dentro de um bloco de exceção: o histórico é desejável, não pode ser o que
    faz falhar a eliminação.
  - O RPC é `security definer`, por isso **filtra `org_id` à mão** — a mesma
    regra do `check_in_by_qr`.
- **Filtrar Utilizadores e Arquivados**: as duas listas que só crescem. Num
  clube com 120 atletas o agrupamento por papel resolve metade do problema (o
  grupo "Atleta" é o plantel inteiro) e o arquivo acumula uma viragem de época
  de cada vez. Ambas ganharam a `.filter-bar` das outras vistas, com o
  contador "X de Y" sempre visível: um filtro que esconde 118 linhas sem o
  dizer parece um ecrã vazio, e conclui-se que se perderam as contas.
  - **A pesquisa procura pelo NOME da ficha vinculada**, e não só pelo email:
    `profiles` não guarda nome, e ninguém reconhece a Maria num
    `familia.costa@sapo.pt`. A ficha é o único sítio onde o nome existe.
  - **Filtrar abre os grupos todos**: quem pesquisou já disse o que procura, e
    ter de abrir à mão o `<details>` onde o resultado caiu é repetir o
    trabalho.
  - **O filtro "Por vincular"** encontra o caso que dá erro sem dar sinal: um
    perfil de atleta sem ficha não vê nada no portal. Um perfil de leitura sem
    ficha está certo, por isso não conta.
  - Nos Arquivados cada tipo mostra os 25 mais recentes com "Mostrar os
    restantes N": a lista vem ordenada por data de arquivo, e um grupo de 200
    atletas aberto por inteiro empurrava os outros cinco para fora do ecrã.
- **Trabalhos com chave de serviço**: o `attendance-reminder` (Edge Function e
  versão pg_cron) e o `send_weekly_digest` correm sem `auth.uid()`, por isso
  **não passam pelo RLS**: cada um define o `org_id` à mão a partir da linha de
  origem (o evento, o clube). É a mesma regra do `check_in_by_qr` — num job com
  chave de serviço, o isolamento entre clubes é escrito à mão ou não existe.

## Estrutura de pastas

```
index.html              Ponto de entrada HTML; carrega as fontes e src/main.js
src/
  main.js               Arranque: config -> login -> app shell (router de sessão)
  supabase.js           Cria o cliente Supabase e deteta variáveis em falta
  auth.js               Login/logout/sessão + mensagens de erro em PT
  store.js              Camada de dados: cache em memória, CRUD, eventos
  compute.js            Cálculos derivados (totais, próximos eventos, nomes…)
  permissions.js        Papéis e capacidades (canEdit, canManageUsers…)
  constants.js          Valores partilhados (níveis, estados, escalões, etc.)
  ui.js                 Utilitários de UI (esc, euros, loading/erro/vazio, logo)
  toast.js              Avisos efémeros de confirmação/erro (toastOk/toastError)
  modal.js              Modal de formulário reutilizável + diálogo de confirmação
  style.css             Design system completo (tokens + componentes)
  players-xlsx.js       Importar atletas de .xlsx + gerar modelo (SheetJS lazy)
  demo-data.js          Clube de exemplo: semear e limpar (marca em settings.demo_seed)
  push.js               Web Push: subscrever o dispositivo, iOS/instalação, logout
  qrcode.js             Cartões QR: gerar, ler pela câmara, traduzir (libs lazy)
  players-qr.js         Folha de cartões QR imprimíveis (A4, tamanho cartão)
  invite-slips.js       Talões de convite ao portal imprimíveis (A4, QR do link)
  join-guide.js         Guia de entrada no portal: passos comuns + mensagem do escalão
  birthday-message.js   Mensagem de parabéns à família (cartão de aniversário)
  sizes-message.js      Mensagem à família para confirmar os dados da encomenda
  encomenda-fornecedor-xlsx.js Folha da encomenda no formato do fornecedor (ExcelJS lazy)
  join-poster.js        Cartaz A4 do guia de entrada (QR da app + QR do grupo)
  site/                 Site público do clube (<clube>.rumia.pt): site.js + site.css + fx.js (movimento e 3D) (+ share-card.js), sem dependências da app
  marketing-dates.js    Catálogo de datas para as redes sociais (fixas + móveis)
  player-photo.js       Foto de perfil nos avatares (endereços assinados em lote)
  offline-card.js       Cartão QR guardado no dispositivo (ecrã de recurso sem rede)
  tactical-court.js     Campo em SVG + exercício de decisão (todas as posições)
  report-sheet.js       Folha A4 imprimível: janela, estilos e blocos comuns
  athlete-report.js     Ficha do atleta imprimível (usa report-sheet)
  game-report.js        Resumo pós-jogo imprimível (usa report-sheet)
  scout-engine.js       Scout ao vivo: lógica pura (marcador, rotação, líbero, estatísticas)
  scout-export.js       Scout: Excel (.xlsx, SheetJS lazy) e folha A4 do jogo/época
  scout-insights.js     Scout: análise pós-jogo (dicas ao treinador) e nomes das rotações
  scout-patterns.js     Scout: padrões do jogo (séries, final de set, serviço, zonas…), lógica pura
  scout-positions.js    Scout: por posição (distribuidoras, atacantes, recetoras, sequências), lógica pura
  assets/logo.svg       Logótipo do clube (emblema SVG)
  views/
    config-help.js      Ecrã quando faltam as variáveis do Supabase
    login.js            Ecrã de login
    app-shell.js        Layout (top bar + barra lateral colapsável + router)
    inicio.js           Secção Painel (separadores Resumo + Objetivos)
    painel.js           Vista Painel (o resumo, diferente por papel)
    patrocinios.js      Separador Patrocínios (dentro do Financeiro)
    planteis.js         Vista Plantéis (CRUD + importar atletas via .xlsx)
    convites-portal.js  Convites ao portal de um plantel inteiro (links + envio)
    guia-entrada.js     Guia de entrada de um escalão (mensagem para o grupo + cartaz)
    parabens.js         Cartão de aniversário (contacto + mensagem de parabéns)
    pedidos.js          Pedidos de equipamento do treinador ao clube (separador)
    athlete-profile.js  Perfil do Atleta (modal unificado com separadores)
    avaliacao.js        Vista Avaliação de plantel (Mantém/Sai/Pendente)
    saude.js            Vista Saúde & Física (orquestra Médico + Prep. Física)
    medico.js           Separador Fisioterapia (atletas + pedidos + agenda + histórico)
    physio-requests.js  Pedidos de fisioterapia (o treinador avisa, a fisio tria)
    clinical-file.js    Área de Fisioterapia do perfil (episódios, sessões, atendimentos)
    preparacao.js       Separador Prep. física (atletas + musculação + periodização + mapa de jogos)
    physical-file.js    Área de Prep. física do perfil (dados físicos, avaliações, controlo)
    referencias.js      Editor das faixas de referência das avaliações físicas
    calendario.js       Vista Calendário
    jogos.js            Secção Jogos (lista de jogos com o percurso de cada um + separador Scout)
    agenda-sync.js      Link de subscrição da agenda da fisio (Google/iPhone)
    presencas.js        Presenças dos treinos (por fechar, todos presentes, estatísticas, marcar do Painel)
    convocatoria.js     Convocatória de um jogo (diálogo aberto dos Jogos e do Painel)
    portal.js           Portal do atleta (a sua página pessoal, mobile-first)
    quiosque.js         Modo quiosque: câmara à entrada regista presenças por QR
    resultado.js        Registo do resultado de um jogo (parciais + participação)
    scout.js            Scout ao vivo: secção (jogos por equipa, época) + ecrã de jogo
    scout-positions.js  Scout → Por posição: as atletas da mesma posição lado a lado
    treino.js           Secção Treino (separadores Exercícios + Decisão Tática)
    tatica.js           Decisão Tática (cenários por posição; atleta responde no portal)
    exercicios.js       Biblioteca de exercícios do clube (+ escolher da biblioteca)
    treinadores.js      Vista Treinadores
    definicoes.js       Vista Definições (época, meta, escalões, limiares)
    nova-epoca.js       Assistente de viragem de época (só coordenador)
    utilizadores.js     Vista Utilizadores (gestão de papéis — só coordenador)
    arquivados.js       Vista Arquivados (registos inativos + repor — só coordenador)
    site-definicoes.js  Definições → Site: endereço, publicar, secções, escalões, plantéis, história e contactos
    site-conteudo.js    Definições → Site: galeria, notícias, loja, pedidos da loja, logótipos dos patrocinadores e "O Clube" (mascote, hino, símbolos)
    marketing.js        Datas & iniciativas para as redes sociais (só coordenador)
supabase/schema.sql     Tabelas, índices, RLS e dados iniciais (correr no Supabase)
supabase/qrcode-presencas.sql  Presenças por QR: token do atleta + RPCs de check-in
supabase/fecho-presencas.sql   Fecho automático das sessões ao fim de 3 dias (pg_cron)
supabase/convites-massa.sql    Convites de atleta em lote (RPC create_invitations_bulk)
supabase/convocatoria-simples.sql Convocatória só com convocado/não convocado
supabase/musculacao.sql        Sessões de musculação: evento com o plantel escolhido (event_players)
supabase/pedidos-fisioterapia.sql Pedidos de fisioterapia (treinador -> fisio) + triagem
supabase/atendimentos-atleta.sql A atleta vê o SEU atendimento de fisioterapia (+ alta)
supabase/resposta-atendimento.sql A atleta responde ao atendimento (vou / não posso)
supabase/calendario-subscricao.sql Token do link de subscrição da agenda (Edge Function calendar-feed)
supabase/plano-recuperacao.sql Exercícios de reabilitação do episódio, lidos no portal
supabase/referencias-testes.sql Faixas de referência das avaliações físicas (por teste e sexo)
supabase/decimais-fisicos.sql  Altura e peso com 2 casas decimais (não arredondar a medição)
supabase/grupo-whatsapp.sql    Link do grupo de WhatsApp da equipa (guia de entrada)
supabase/pedidos-equipamento.sql  Pedidos de equipamento (treinador -> clube) + notificações
supabase/artigos-configuraveis.sql Artigos e tamanhos de equipamento definidos pelo clube
supabase/pedidos-atleta.sql    A atleta pede equipamento do portal; decide o coordenador/direção
supabase/circuito-pedidos.sql  Paragens de um pedido (encomendado/pronto) + o que está por pagar
supabase/confirmacao-tamanhos.sql A família confirma número, nomes de camisola e tamanhos
supabase/pagamento-encomenda.sql Quem já pagou a encomenda e quanto falta cobrar
supabase/fotos-artigos.sql     Bucket público com a foto de cada artigo de equipamento
supabase/variante-equipamento.sql Cor/modelo do equipamento por escalão (resumo dos pedidos)
supabase/aniversarios.sql      Data de nascimento do atleta (aniversários + quem falta)
supabase/dados-atleta.sql      Foto de perfil + a atleta completa a sua ficha (foto, data, CC)
supabase/remover-utilizadores.sql Eliminar contas do clube (RPC delete_org_member)
supabase/portal-atleta.sql     Portal: o atleta lê a sua própria disponibilidade
supabase/comunicacao.sql       Respostas do atleta a eventos + avisos do clube
supabase/notificacoes-atleta.sql Notificações para o atleta (agenda + convocatória)
supabase/resultados.sql        Resultado dos jogos (final + parciais) e pontos jogados
supabase/tatica.sql            Decisão Tática: cenários de leitura de jogo + respostas
supabase/scout.sql             Scout ao vivo: uma linha por jogo, ações em jsonb (RLS por equipa)
supabase/inicio-epoca.sql      Dia em que a época começa (settings.season_start)
supabase/autoavaliacao.sql     Autoavaliação pós-jogo da atleta (12h depois do jogo) + aviso por pg_cron
supabase/exercicios.sql        Biblioteca de exercícios (tabela + ligação ao plano de treino)
supabase/plano-links.sql       Ligações (URL) no plano de treino, nos blocos e na biblioteca
supabase/painel-avisos.sql     Limiares do clube + avisos escolhidos por utilizador
supabase/resumo-semanal.sql    Resumo semanal (notificação + push) e limiares de queda
supabase/web-push.sql          Web Push: trigger em notifications -> Edge Function send-push
supabase/dados-exemplo.sql     Marca do clube de exemplo (settings.demo_seed)
supabase/site-publico.sql      Site público: endereço do clube + RPCs públicas (página e inscrição)
supabase/site-conteudo.sql     Site público: galeria, notícias, loja, plantéis publicados + RPC do pedido da loja
supabase/marketing.sql         Datas & iniciativas do clube (iniciativas, datas próprias, ocultas)
public/                 Ficheiros estáticos (modelo-atletas-rumia.xlsx)
```

## Fluxo de arranque (`main.js`)

1. Sem variáveis do Supabase → `renderConfigHelp` (ecrã de ajuda).
2. Sem sessão → `renderLogin`.
3. Com sessão → `renderAppShell`, que carrega todos os dados e mostra as vistas.

`onAuthChange` reage a login/logout (inclusive noutros separadores).

## Navegação (rotas no endereço)

A secção atual vive no **hash do endereço** (`#/planteis`), e o perfil de um
atleta em `#/atleta/<id>[/<separador>]`. O `app-shell` trata o endereço como a
fonte de verdade: `go()` e `setHash()` **escrevem** no hash e é o `hashchange`
que desenha (`applyHash`). Assim, recarregar mantém o sítio, o botão "voltar" do
browser desfaz o último passo e os links são partilháveis.

- Uma rota desconhecida ou sem permissão cai na primeira secção permitida.
- Quando o `paint()` muda de rota por sua conta, `syncHash()` corrige o endereço
  com `replaceState` (sem criar passo no histórico).
- **No telemóvel a navegação é uma barra em baixo** (`.tabbar`, `TAB_PRIORITY`
  no `app-shell`): até aos 820px, os QUATRO sítios mais usados por cada papel
  estão sempre à mão e "Mais" abre a gaveta com tudo. Era só a gaveta, com
  treze entradas atrás de um hambúrguer no canto mais longe do polegar — e
  marcar presenças, que o treinador faz todos os dias, eram dois toques e uma
  lista para ler. A lista é por PAPEL (as Presenças são o segundo sítio do
  treinador e nem existem para a direção), filtrada pelo que a pessoa pode
  ver; quem tem cinco secções ou menos vê-as todas, sem "Mais"; quem tem uma
  só (o atleta, `.app--solo`) não tem barra.
  - "Mais" fica aceso quando a secção atual só existe na gaveta — senão a
    barra não dizia onde se está. Tocar no separador atual volta ao topo.
  - Com a barra, o hambúrguer e o "Sair" saem do topo (`:root.has-tabbar`): o
    "Sair" é a ação mais rara da app e passou para o fim da gaveta.
  - A altura da barra é a variável `--tabbar-h` (zero sem barra): a gaveta, a
    cortina, os toasts e o fundo do conteúdo medem-se por ela.
- **Tablet deitado: a barra lateral abre com um botão** (`.app--rail`,
  `rumia.rail` no `localStorage`). Só expandia com `:hover`, que ao dedo não
  existe: ficavam treze ícones sem legenda. Onde não há rato (`hover: none`) o
  botão do menu volta a aparecer; a barra nasce aberta a partir dos 1024px.
- **Zonas seguras** (`--safe-*`, `--topbar-h`): instalada num iPhone a app
  desenha por baixo da barra de estado (`black-translucent` +
  `viewport-fit=cover`), por isso o topo, a barra inferior, os modais, o
  quiosque e o scout levam as margens `env(safe-area-inset-*)`. Alturas de
  ecrã usam `dvh` (com `vh` como recurso). O manifesto não prende a
  orientação: o scout e o quiosque usam-se com o tablet deitado.
- O `renderAppShell` pode ser montado mais do que uma vez (ex.: fim do
  onboarding); `disposeGlobals` limpa os listeners de `window`/`document` e a
  subscrição ao store da montagem anterior.
- **Nada se desenha antes de os dados chegarem** (`paint()` e o `hashchange`
  esperam por `state.loaded`; a moldura nasce com `app--loading`). Tocar num
  menu a meio do carregamento desenhava a secção com o estado VAZIO — o Painel
  dizia "0 atletas, 0% de 15 000 €", números que não são do clube — e a barra
  lateral mostrava todas as entradas (até "A minha página" do atleta) com o
  papel "leitura", para depois encolher. O `applyHash()` do fim do `loadAll()`
  abre onde o endereço disser.

## Camada de dados (`store.js`)

- `state` — objeto em memória com `settings`, `coaches`, `teams`, `players`,
  `sponsors`, `events` e `loaded`.
- `loadAll()` — vai buscar tudo ao Supabase em paralelo (uma vez).
  **O Supabase devolve no máximo 1000 linhas por pedido e corta sem erro.**
  As tabelas que crescem com a época (presenças, quotas, respostas, eventos,
  minutos de jogo…) vão por `selectAll()`, que pagina com ordem estável.
  Sem isso, a meio de setembro as presenças mais recentes deixaram de
  aparecer a quem recarregava a app. Uma tabela nova que cresça por evento ou
  por atleta entra nessa lista.
- `createRow / updateRow / deleteRow` — operações genéricas que atualizam o
  Supabase **e** a cache local, e depois notificam.
- `saveSettings`.
  Não há exportar/importar backup em `.json`: existiu, exportava seis das mais
  de quarenta tabelas e a importação apagava eventos, atletas, equipas,
  patrocínios e treinadores (com tudo o que deles dependia, em cascata). Um
  ficheiro chamado "backup" que restaura um quinto dos dados e destrói o resto
  é pior do que não existir. A exportação dos dados de um titular (RGPD) é
  coisa à parte, por atleta, e está por fazer.
- `subscribe(fn)` — padrão observador. O `app-shell` subscreve e re-desenha a
  vista atual sempre que os dados mudam. **Não há estado de UI na base de
  dados** — só dados.

### Padrão de uma vista

Cada `views/*.js` exporta `renderXxx(container)` que:
1. Lê de `state` (e de `compute.js`) e escreve HTML em `container`.
2. Liga os eventos (cliques, filtros) depois de inserir o HTML.
3. Para criar/editar usa `openModal({ fields, onSubmit })` de `modal.js`;
   para remover usa `confirmDialog(...)`. O modal aceita `intro` (uma frase
   sobre o formulário inteiro, no topo e antes do primeiro campo): o `hint` é
   de um CAMPO, e pendurar nele a instrução de como se preenche o formulário
   — foi o que aconteceu ao pedido de equipamento do portal — lê-se como se
   fosse uma nota sobre esse campo. Cada campo aceita `hint` (texto de
   ajuda por baixo, ligado por `aria-describedby`), `qty` (uma quantidade
   estreita ao lado do controlo principal, quando é a mesma pergunta sobre a
   mesma coisa — que tamanho e quantas), `step` (num campo numérico) e
   `reactive: true` — este
   avisa por `onFieldChange(nome, valores)` assim que muda, para a vista poder
   reconstruir o formulário (ex.: mudar o tipo de objetivo troca os campos
   seguintes). Reconstruir na gravação não serve: os campos obrigatórios ainda
   vazios fazem a validação nativa bloquear o submit antes de lá chegar.
   **Um `type: 'number'` sem `step` recusa decimais**: o browser assume
   `step=1` e "28,5" deixa o formulário inválido sem dizer porquê — foi o que
   impediu, durante meses, que se escrevesse a casa decimal de uma preensão ou
   de um sprint, que é onde ela É a medição. O passo declara a precisão
   aceite, e é a MESMA que a coluna guarda: um campo que deixa escrever mais
   casas do que a base de dados grava arredonda pelas costas de quem mediu
   (ver `supabase/decimais-fisicos.sql`). Com um passo decimal vai também
   `inputmode="decimal"`, que é o que põe a vírgula no teclado de um telemóvel.
4. Após uma operação no `store`, a notificação re-desenha a vista — por isso
   as vistas **não** atualizam o DOM manualmente após guardar.
5. A **confirmação visível** da gravação vem do `store`, não da vista: as
   operações genéricas (`createRow`, `updateRow`, `deleteRow`, `archiveRow`,
   `restoreRow`, `saveSettings`) mostram um toast com o nome da entidade
   (`ENTITY_LABEL` em `store.js`). Uma vista só chama `toastOk`/`toastError`
   diretamente para ações que não passem por estas funções.

O `modal.js` fecha com guarda: sair de um formulário com alterações por gravar
pede confirmação. Os diálogos formam uma **pilha** (só o do topo reage ao
Escape), prendem o foco (Tab não sai do modal) e devolvem-no ao elemento de
origem. No `confirmDialog` o foco começa no **Cancelar**, para o Enter reflexo
nunca confirmar uma ação destrutiva.

- **Um diálogo de corpo livre usa `wireDialog(overlay, { initialFocus,
  onClose })`**, não a sua própria moldura. O `openModal` é orientado a campos
  e não serve para um corpo em HTML arbitrário (o detalhe do dia no
  Calendário, o plano de treino, os convites) — mas a moldura é a mesma:
  entra na pilha, Escape só no do topo, Tab preso, foco devolvido, fecha no X
  e no clique fora. Vinte diálogos reimplementavam cada um a parte de que se
  lembraram: dois sem Escape, nove sem devolver o foco, nenhum a prender o
  Tab — e para quem navega por teclado a app tinha duas personalidades
  conforme o ecrã. **A exceção é o quiosque**, que desenha os seus diálogos
  dentro do próprio elemento em ecrã inteiro (ver mais abaixo).
- **No telemóvel um diálogo é uma folha que sobe de baixo** (até aos 640px,
  no fim do `style.css`): largura toda, cabeçalho e `.modal__actions` fixos
  (`sticky`) e o corpo a deslizar entre os dois. Como cartão centrado, o
  "Guardar" de um formulário de oito campos ficava fora do ecrã, no fim de um
  scroll dentro de outro. É só CSS, por isso vale para o `openModal` e para
  os diálogos de corpo livre do `wireDialog`. Ficam de fora o `confirmDialog`
  (duas linhas e dois botões, ao centro) e o plano de treino, que já ocupa o
  ecrã inteiro.
  - **A folha fecha-se puxando-a pelo cabeçalho** (`wireSheetDrag` em
    `modal.js`): é o gesto que a pega no topo promete. Só no cabeçalho — no
    corpo, puxar para baixo é deslizar o conteúdo — e quem fecha é o `close`
    de quem chama, por isso a guarda de alterações por gravar continua a valer.
- **O estado vazio leva a ação que o resolve**: `emptyHTML(mensagem, { icone,
  action })` + `wireEmptyAction(container, chave, fn)`. Sem isso, o ecrã que
  um clube novo vê mais vezes na primeira sessão dizia "ainda não há equipas"
  e mandava procurar o botão noutro canto. A ação viaja como
  `data-empty-action` porque as vistas escrevem HTML e só depois ligam os
  eventos — uma função passada ali não sobreviveria ao `innerHTML`. Só se
  mostra a quem tem a permissão de criar.

Filtros e estados locais de UI (ex.: equipas expandidas) vivem em variáveis no
topo do módulo da vista.

## Objetivos / KPIs

`objectives` guarda as metas da época. Cada objetivo cruza um **tipo** com um
**âmbito**:

| Tipo | O que é |
|------|---------|
| `auto`   | a app calcula o valor (ver `OBJECTIVE_METRICS` em `compute.js`) |
| `manual` | o coordenador escreve o alvo e vai atualizando `current` |
| `marco`  | binário, sem alvo nem barra — `done_at` nulo = por atingir |

| Âmbito | O que faz |
|--------|-----------|
| `clube`  | um número para todo o clube (é o valor por omissão, e o dos registos antigos) |
| `equipa` | uma equipa concreta (`team_id`) |
| `todas`  | a MESMA definição medida em CADA plantel — o cartão abre numa linha por equipa (`objectiveRows`) |

- **Indicadores** declaram `scope` (`clube` ou `ambos`) e recebem `teamId`;
  `metricsForScope()` filtra os que sabem medir uma equipa. Declaram também
  `cumulative` — ver a seguir.
- **Estado** (`objectiveStatus`): `atingido`, `falhado` (prazo passou),
  `risco`, `abaixo`, `progresso`. A distinção que importa é entre indicadores
  que **acumulam** (dinheiro angariado) e **taxas** (retenção, presenças):
  num acumulável o risco compara o progresso com o tempo já gasto; numa taxa
  isso não faz sentido — estar a 75% de um alvo de 90% a meio da época não é ir
  atrasado, é estar `abaixo`. Só sobe a `risco` no último quarto do prazo.
  Sem `deadline` não há ritmo que se meça.
- **Retenção do plantel** (`squad_retention`) lê `players.review_status`:
  `mantem ÷ total`. Os `pendente` contam para o denominador de propósito, e o
  cartão mostra quantos faltam decidir. Mede a **decisão** do coordenador, não a
  inscrição efetiva na época seguinte.
- O Painel mostra os que estão em `risco`/`falhado` na lista "A precisar da tua
  atenção" (`objectivesNeedingAttention`).
- **Quem vê o quê**: o treinador vê os objetivos de `clube` e de `todas`, e os
  de `equipa` só das SUAS equipas (`canSeeObjective`). Num cartão de `todas` vê
  apenas a linha do seu plantel e o alvo — sem as outras equipas nem a contagem
  "X de Y a cumprir": o alvo é partilhado, a comparação entre treinadores não.
  Os papéis de âmbito de clube (`isClubWide`) veem tudo. Isto **não é só UI**:
  a política `obj_read` cruza `team_coaches`, por isso o servidor recusa os
  objetivos de outras equipas.

## Secções que orquestram separadores

Três entradas da barra lateral não desenham conteúdo próprio: montam uma barra
de separadores e delegam o corpo a outras vistas, que mantêm o seu cabeçalho e
o seu botão de ação. Cada separador tem a **sua** permissão, e a barra só
aparece quando há mais do que um visível — quem tem acesso a um só não ganha
camada extra.

| Secção         | Separadores (permissão)                                             |
|----------------|---------------------------------------------------------------------|
| `painel`       | Resumo (`painel`) · Objetivos (`objetivos`)                          |
| `treino`       | Exercícios (`exercicios`) · Decisão tática (`tatica`)                |
| `jogos`        | Jogos (`calendario`) · Scout (`scout`)                               |
| `financeiro`   | Livro-razão (`financeiro`) · Patrocínios (`patrocinios`) · Quotas (`quotas`) |
| `saude`        | Fisioterapia (`medico`) · Prep. física (`fisica`)                    |
| `equipamentos` | Inventário (`equipamentos`) · Pedidos (`pedidos`) · Encomendas (`encomendas`) |

A entrada só aparece se **alguma** das suas permissões passar (ver `can` no
`NAV`). `openFinanceiroTab()` / `openSaudeTab()` deixam outra vista escolher o
separador antes de navegar (usado pelos cartões do Painel).

- **Endereços antigos**: `LEGACY_ROUTES` no `app-shell` redirecciona `#/medico`,
  `#/fisica`, `#/quotas`, `#/patrocinios`, `#/exercicios`, `#/tatica`,
  `#/objetivos` e `#/scout` para a secção que os absorveu, já no separador certo — links
  partilhados e favoritos continuam a funcionar. Pelo mesmo motivo, o `navTo()`
  do Painel escreve no hash quando a rota já não tem botão na barra lateral.
- **Pesquisa**: cada entrada do `NAV` pode ter `alias` com o que vive lá dentro
  (ex.: "quotas patrocínios" no Financeiro), para quem procura pelo nome da
  coisa e não pelo da secção.

## Permissões (papéis)

- Cada utilizador tem um perfil na tabela `profiles` com um `role`:
  `coordenador` (tudo), `direcao` (órgão diretivo: supervisão de todo o clube +
  gestão de patrocínios, financeiro e definições — sem trabalho técnico nem
  gestão de utilizadores), `treinador` (edita Plantéis e marca presenças; vê o
  Calendário mas só o coordenador cria/edita eventos),
  `seccionista` (secretariado da secção: gestão administrativa de atletas,
  quotas, equipamentos e recrutamento; acessos por secção configuráveis como o
  `leitura`), `fisioterapeuta` (Departamento Médico + calendário de treinos),
  `preparador` (preparador físico: Preparação Física + mapa de jogos),
  `atleta` (portal pessoal) ou `leitura` (só vê). Quem se regista começa em
  `leitura`.
- A **Direção** (`direcao`) vê todas as secções de gestão e técnicas (exceto o
  detalhe confidencial do Dept. Médico e da Prep. Física, as Encomendas e o
  portal do atleta) e edita a área de gestão (`sponsors`, `finances`,
  `settings`); não arquiva/repõe registos nem gere utilizadores (fica no
  coordenador). O **Seccionista** (`seccionista`) tem acessos por secção
  escolhidos pelo coordenador (como o `leitura`) e escreve, ao nível do clube,
  nas entidades administrativas (`players`, `quotas`, `equipment`, `prospects`,
  `sizes`); não arquiva registos (decisão do coordenador) e **não vê nem
  decide os Pedidos de equipamento** — decidir um pedido é comprometer verba,
  e isso ficou no coordenador e na direção. `isClubWide()` em
  `permissions.js` marca os papéis que veem todas as equipas/escalões (todos
  menos o treinador e o atleta).
- O **Departamento Médico** (`medico`) não é uma secção configurável: é
  exclusivo do coordenador e do fisioterapeuta (ver `canAccess` em
  `permissions.js`). Os dados clínicos têm o seu próprio RLS (`med_rw`):
  leitura/escrita só para esses dois papéis.
- A **Preparação Física** (`fisica`) é exclusiva do coordenador e do
  preparador físico (também `canAccess`). O preparador é ainda o único papel,
  além do coordenador, que escreve no calendário — e só em eventos do tipo
  `musculacao` (ver «Musculação»). O perfil físico e a periodização têm
  RLS próprio (`phys_*`/`prep_*`). A **história clínica** é editada pela
  fisio/coordenador (`mh_write`) e o preparador só a consulta (`mh_read`).
- O **RLS** no Supabase é a fonte de verdade (ver `schema.sql`): leitura para
  todos os autenticados; escrita conforme o papel via a função `app_role()`.
- Na interface, `src/permissions.js` (`canEdit`, `canManageUsers`,
  `canManageSettings`) esconde/mostra ações. É só conveniência de UI — mesmo
  que algo escapasse, o RLS recusa a operação.
- `store.js` carrega o perfil atual em `state.profile` e (se coordenador) todos
  os perfis em `state.profiles`. A vista `utilizadores.js` permite ao
  coordenador mudar papéis. As entradas Definições e Utilizadores na barra
  lateral só aparecem ao coordenador.

## Perfil do Atleta (vista unificada)

- `athlete-profile.js` (`openAthleteProfile`) é o ponto único de entrada para
  ver um atleta (abre dos Plantéis, do Dept. Médico e da Preparação Física).
  Tem separadores mostrados conforme as permissões de quem vê:
  - **Geral** — sempre. Dados pessoais, equipa, avaliação, **disponibilidade**
    (estado + limitações ao treino, de `athlete_availability`), resumo de dados
    físicos + última avaliação, presenças e quotas.
  - **Fisioterapia** — só `canAccess('medico')` (coordenador + fisioterapeuta);
    renderizada por `renderClinicalInto` (`clinical-file.js`).
  - **Prep. física** — só `canAccess('fisica')` (coordenador + preparador);
    renderizada por `renderPhysicalInto` (`physical-file.js`).
- O **treinador** vê só o separador Geral, com o resumo de disponibilidade e
  limitações (sem o detalhe clínico) e a última avaliação física —
  `athlete_availability` e `physical_tests` têm leitura para a equipa técnica
  (não para o atleta); o detalhe clínico continua reservado (`med_rw`).

## Regras de negócio

- **Arquivar em vez de apagar (soft-delete)**: as entidades principais
  (`players`, `teams`, `coaches`, `sponsors`, `events`, `prospects`) **nunca
  são apagadas** — ficam inativas via `archived_at` (timestamp). A app só
  carrega registos ativos (`archived_at is null`); `pruneOrphans` em `store.js`
  esconde da cache os filhos de pais arquivados (ex.: atletas de uma equipa
  arquivada). `archiveRow`/`restoreRow` marcam/limpam `archived_at` e recarregam
  tudo. Arquivar/repor é **decisão do coordenador**: `canDelete()` na UI e o
  trigger `guard_archive` no Supabase impedem o treinador de arquivar atletas/
  recrutamentos (que ainda pode editar). A vista `arquivados.js` (só
  coordenador) lista os inativos e permite repô-los. Converter um prospeto em
  atleta também o arquiva (`status='inscrito'`), preservando o funil.
- **Aniversários** (`supabase/aniversarios.sql`): a ficha só guardava o ANO de
  nascimento — chega para o escalão e para a idade aproximada, mas não diz
  quando é o aniversário, que é a única coisa que se faz com esta data no dia a
  dia de um clube de formação. `players.birth_date` é a data completa.
  - **O ano NÃO é apagado.** É o que está preenchido em todas as fichas
    existentes e continua a servir quem só sabe o ano (uma importação antiga,
    um atleta que chegou a meio da época). `playerAge()` usa a data quando
    existe e recorre ao ano quando não existe — e a idade vinda só do ano
    aparece com "~", porque é a idade do ano civil e não a real.
  - **De um ano não se inventa um dia**: nada é preenchido por retroação. Uma
    data adivinhada dá os parabéns na altura errada, o que é pior do que não
    dar. Por isso há sempre DUAS listas — os aniversários e quem falta
    preencher (`playersWithoutBirthday`). Uma lista de aniversários curta tanto
    pode ser um mês calmo como metade do plantel sem data, e só a segunda lista
    distingue as duas coisas: vivem no mesmo diálogo (Plantéis →
    "Aniversários", com o número em falta no próprio botão) e são dois avisos
    do Painel (`aniversarios`, `aniversarios_falta`).
  - **As duas colunas não podem divergir**: com data completa, o ano é derivado
    dela (no formulário, na importação `.xlsx` e num trigger na base de dados).
    O escalão é calculado pelo ano — uma ficha a dizer 2008 no ano e 2009 na
    data decidia o escalão pelo campo errado.
  - **A app só oferece o campo depois da migração** (`birthDateReady()`, na
    linha do `'qr_checkin_enabled' in state.settings`): sem a coluna, gravar a
    data rebentava a ficha inteira. Pela mesma razão, o clube de exemplo
    reinsere os atletas sem a data se ela ainda não existir — vale mais um
    exemplo sem aniversários do que nenhum clube.
  - **Quem vê o quê: um aniversário é do CLUBE e vê-se por inteiro.** Esteve
    recortado pela regra de `myTeams()` (o treinador só via os das suas
    equipas), e o que isso fazia era esconder a Carolina do treinador dos
    infantis que a cruza no pavilhão todas as terças, e da fisio que lhe trata
    o tornozelo. Dar os parabéns não é uma decisão técnica sobre um plantel: é
    a coisa mais pública que um clube faz, e um clube onde só o coordenador
    sabe que hoje é o dia de alguém não dá os parabéns a ninguém. O recorte
    fica onde é TRABALHO: `playersWithoutBirthday` (as datas por preencher)
    continua a usar `birthdayWorkScope()`, a regra de `myTeams()` — ver todos
    os aniversários não é ganhar fichas dos plantéis dos outros para
    corrigir.
- **Total angariado** = soma do valor do nível dos patrocínios com
  `status = 'confirmado'` (Ouro 3000 / Prata 1500 / Bronze 500).
- **Confirmar exige nível**: validado em `patrocinios.js` no `onSubmit`.
- **Contactos em curso** = estados `email`, `telefone`, `conversacao`.
- Arquivar uma equipa esconde também os seus atletas das listas ativas
  (`pruneOrphans`), sem os apagar; repor a equipa repõe-nos. As FKs em cascata
  (`deleteRow`) só atuam nas entidades que continuam a ser apagadas de vez
  (equipamentos, dados clínicos/físicos, presenças, etc.).
- **Escalões configuráveis**: guardados em `settings.escaloes` (JSON). A lista
  em vigor obtém-se por `compute.escaloes()` (recorre a `DEFAULT_ESCALOES` se
  vazio). Geridos nas Definições; usados no formulário de equipa dos Plantéis.
- **Modalidade e posições configuráveis**: a modalidade do clube vive em
  `settings.sport` (voleibol/futebol/futsal/andebol/basquetebol/outro — catálogo
  `SPORTS` em `constants.js`) e as posições em `settings.positions` (JSON). A
  lista em vigor obtém-se por `compute.positions()`: usa `settings.positions` se
  for personalizada, senão deriva as posições por omissão da modalidade
  (`SPORT_POSITIONS`). Assim, mudar de modalidade muda logo as posições sem seed.
  Escolhida no onboarding (RPC `create_club` aceita `p_sport`) e editável nas
  Definições; usada nos Plantéis, Recrutamento e Avaliação.
- **Credenciação do treinador**: `coaches.license_number` (Nº da Licença) e
  `coaches.tptd` são texto livre, opcionais; mostrados na ficha do treinador.
- **Como se vê o plantel é escolha de quem olha** (`planteis.js`): a barra de
  filtros tem **Vista** (cartões ou lista), **Colunas** (quantos cartões por
  linha) e **Por página** (12/24/48/todos). Os cartões servem para reconhecer
  um atleta; a lista serve para percorrer vinte de uma vez ou comparar
  comparência — e nenhuma das duas é a certa para toda a gente.
  - **A preferência vive no dispositivo** (`localStorage`, chave
    `rumia.planteis.view`) e não na base de dados: é estado de UI (a regra do
    `store.js`) e depende do ecrã, não do clube. O portátil do treinador leva
    quatro colunas; o telemóvel do adjunto, na mesma conta, não leva nenhuma.
    Ler/escrever vai dentro de `try/catch` — em janela privada o
    `localStorage` rebenta, e uma preferência de vista não pode impedir os
    Plantéis de abrir.
  - **Abaixo dos 700px o número de colunas é ignorado** e o seletor
    desaparece: três colunas num telemóvel não são três colunas, são três
    cartões ilegíveis — e um controlo que não faz nada é pior do que controlo
    nenhum.
  - **No telemóvel os escalões são uma fita que desliza** (`.team-pills`),
    com o escolhido sempre à vista: em quatro linhas tortas empurravam o
    plantel para o segundo ecrã.
- **Pedidos de equipamento** (`supabase/pedidos-equipamento.sql`,
  `views/pedidos.js`): o Inventário diz o que o clube TEM e as Encomendas dizem
  o tamanho de cada atleta. Nenhum dos dois responde à pergunta que aparece
  mesmo, a meio da época — "a Ana rasgou as meias, arranjas-lhe umas?". Isso
  vivia em mensagens de telemóvel: quem pede não sabe se foi tratado e quem
  trata não tem lista nenhuma para trabalhar.
  - **Quem PEDE não é quem DECIDE.** O treinador e a própria atleta pedem; o
    coordenador e a **direção** aprovam, entregam ou recusam (é quem responde
    pela verba). Não é separação de UI: a política de UPDATE deixa o treinador
    corrigir o SEU pedido enquanto está pendente, e era isso, sozinho, que lhe
    deixava escrever `status='aprovado'` — o trigger `guard_request_decision`
    fecha-o, na mesma lógica do `guard_archive`.
  - **Um pedido é UM artigo para UM atleta**, porque é assim que é entregue e é
    assim que se decide: aprovar as meias de uma e recusar o blusão de outro
    não pode obrigar a decidir os dois de uma vez. Isto é sobre a LINHA, não
    sobre o formulário: o portal da atleta pede vários artigos de uma vez e
    grava **uma linha por artigo** (`createEquipmentRequests`, na lógica do
    `createRows` da importação de atletas — uma escrita, um toast). As
    decisões continuam independentes; o que se poupa é o preenchimento.
  - **O tamanho vem da ficha, mas é editável** (`player_sizes`): o treinador não
    devia ter de decorar que a Ana veste M. Trocar de atleta ou de artigo
    recalcula a sugestão — deixar lá o "M" do artigo anterior é pior do que não
    sugerir nada. As opções são as que o clube definiu PARA AQUELE ARTIGO
    (ver «Artigos e tamanhos configuráveis»). E é editável porque metade dos pedidos existem precisamente
    porque o tamanho registado deixou de servir (`reason = 'tamanho'`).
  - **Não há coluna `team_id`**: a equipa lê-se do atleta. Guardá-la aqui seria
    um segundo dono do mesmo dado, e um atleta que muda de escalão ficava com o
    pedido preso à equipa antiga.
  - **O pedido percorre o circuito real do material**
    (`supabase/circuito-pedidos.sql`, `REQUEST_STATUSES` e `REQUEST_NEXT_STEPS`
    em `constants.js`): `pendente` → `aprovado` ("Confirmado") →
    `encomendado` → `pronto` (a levantar) → `entregue`, com `recusado` como o
    fim da linha do outro lado. Eram quatro estados, e entre "aprovado" e
    "entregue" passavam-se semanas em que a app dizia sempre a mesma coisa:
    já foi encomendado? já posso ir buscar? A pergunta saía da app para o
    telemóvel, que é exatamente o que este módulo veio resolver.
    - **A regra antiga não caiu, mudou de caso.** "Um estado a mais ('em
      conferência') é mais um sítio onde um pedido fica parado sem ninguém
      reparar" continua a valer: o que faz uma paragem ganhar lugar é haver
      alguém do outro lado cuja ação muda. `pronto` é a única que pede alguma
      coisa ao ATLETA (ir buscar) e `encomendado` é a única que responde à
      pergunta da espera. Nenhuma das duas é uma gaveta administrativa.
    - **A chave `aprovado` fica; só a etiqueta passou a "Confirmado"** — a
      mesma regra dos artigos de equipamento (a chave é imutável, a etiqueta é
      que se lê), e está guardada em todos os pedidos já feitos.
    - **Mostra-se o passo SEGUINTE e mais nenhum**: um seletor com os estados
      todos é a forma de um pedido saltar de "confirmado" para "entregue" sem
      nunca ter passado pelo fornecedor. De "Confirmado" há DOIS caminhos, e
      só dois, porque há dois casos reais: o artigo que está em armazém passa
      direto a "pronto a levantar" e o que é preciso comprar vai ao
      fornecedor — obrigar o material que já está na prateleira a passar por
      "encomendado" era escrever na app uma encomenda que ninguém fez.
    - **Cada paragem avisa quem pediu.** Um circuito de cinco paragens que só
      avisa em duas é o silêncio de antes com mais ecrãs — e a que mais
      importa é a `pronto`: material que fica no gabinete à espera de quem não
      sabe que já chegou é o mesmo que não ter chegado. No portal, essa é a
      única que sai da lista da encomenda para uma linha própria no topo do
      cartão: é a única coisa ali que lhe pede uma ação, e entre quatro
      crachás parecidos lia-se como mais um estado.
    - **A app só oferece as paragens novas depois da migração**
      (`state.requestFlowReady`, sondado com um `select id,paid_at` de uma
      linha no `loadAll`): sem ela o `check` da tabela recusa `encomendado` e
      a coluna `paid_at` não existe. É a mesma linha do `birthDateReady()` —
      um botão que dá erro é pior do que um botão que não existe. Não se
      adivinha pelos dados: uma lista vazia não diz nada sobre as colunas que
      tem.
  - **O que está por pagar é uma MARCA no pedido** (`paid_at`/`paid_by`), e
    não uma tabela de pagamentos nem um lançamento no Financeiro. O material
    aprovado é quase sempre cobrado à família, e isso vivia numa folha de
    cálculo que ninguém cruzava com os pedidos — daí saía o material entregue
    sem ninguém cobrar e o cobrado duas vezes. Quem dá a quitação é quem
    decide (o `guard_request_decision` fecha o `paid_at` como já fechava o
    `status`: sem isso, a política de UPDATE deixava uma atleta marcar como
    pago o que não pagou).
    - **Entregar não é receber**: um pedido entregue continua a contar como
      por cobrar. Foi por confundir as duas coisas que houve material
      entregue que ninguém cobrou.
    - **É a mesma estimativa ao preço de HOJE** dos restantes números do
      módulo (o preço do artigo nas Definições), e não um registo de despesa.
      Ligar isto ao livro-razão é uma decisão à parte.
    - **Marca-se tudo de uma vez por atleta** (`setRequestsPaid`, uma escrita
      por linha mas um só toast e um só re-desenho, na lógica do
      `closeAttendanceSessions`), no cartão da vista «Por atleta»: ao balcão
      ninguém paga as meias e depois o blusão.
  - **As paragens também se dão EM LOTE** (`decideEquipmentRequests` no
    `store.js`, caixas de seleção na Lista, só para quem decide): com
    duzentos pedidos, a caixa das meias que chegou eram trinta cliques em
    "Chegou ao clube", linha a linha, a perder a conta a meio. Filtra-se
    (há filtro por **Artigo**), escolhe-se a página ou "os N do filtro", e a
    barra mostra um botão por paragem de destino com a quantos se aplica.
    **A regra do passo seguinte não cai**: cada botão só mexe nos escolhidos
    para os quais aquela paragem é o passo seguinte, por isso um pedido por
    decidir no meio de uma seleção "entregar" não salta o fornecedor. Uma
    escrita só, mas os gatilhos são por linha — cada atleta recebe o seu
    aviso, e por isso um lote de mais de um pede confirmação. A recusa fica
    de fora: pede motivo, e o motivo é de cada pedido. Na vista «Por atleta»
    há "Entregar tudo" por atleta e por equipa, ao lado da quitação.
  - **A recusa pede motivo** e viaja de volta por notificação: uma recusa sem
    explicação volta como o mesmo pedido na semana seguinte. Pelo mesmo motivo
    há notificação nos dois sentidos — pedido novo para quem decide, decisão
    para quem pediu. Um pedido a que ninguém responde ensina o treinador a não
    voltar a pedir, e volta tudo para o telemóvel.
  - **A atleta pede o SEU material do portal** (`supabase/pedidos-atleta.sql`):
    quem sabe que a camisola de treino já não serve é quem a veste, e nos
    escalões com conta ligada essa pessoa já está na app. O caminho "digo ao
    treinador, o treinador lança" é uma mensagem de telemóvel a mais no meio,
    com a mesma perda que o módulo veio resolver.
    - **É o MESMO pedido**: mesma tabela, mesmo circuito, mesma
      decisão. O formulário é que perde dois campos — a equipa e a atleta já
      se sabem.
    - **Pede vários artigos de uma vez.** Quem chega em setembro sem nada
      precisa de quatro coisas, e quatro voltas ao mesmo formulário num
      telemóvel é a maneira de a quarta nunca ser pedida. A seleção é o
      próprio TAMANHO e não uma caixa a marcar antes: escolher um tamanho já
      diz que precisa daquilo, deixar em branco diz que não — uma caixa mais
      um tamanho eram dois gestos para dizer uma coisa só. É a forma do modal
      de tamanhos das Encomendas, que é o mesmo gesto.
    - **A quantidade vai ao lado do tamanho** (`qty` no campo do
      `openModal`): três camisolas do mesmo tamanho são UM pedido de três, e
      sem isto a única saída era pedir uma e voltar ao formulário — que num
      telemóvel é a maneira de a terceira nunca ser pedida. É a mesma coluna
      `quantity` que o ecrã do treinador já preenchia. Fica no MESMO campo do
      tamanho, e estreita: que tamanho e quantas são duas respostas sobre a
      mesma peça, e um campo à parte por artigo duplicava o formulário.
    - **A caixa da quantidade aparece nos artigos que o clube escolher**
      (`multiple` em `settings.equipment_articles`, no formulário do artigo
      nas Definições): três pares de meias num pedido é normal, três blusões
      é engano — e o blusão é o que custa 37 €. É a mesma lógica do
      `requestable`: o que trava o volume não é um tudo-ou-nada, é a decisão
      artigo a artigo de quem paga. **Por omissão não há caixa**, e não por
      estar "por configurar" — um controlo que só pode dizer "uma" é um
      controlo a mais num formulário de telemóvel; sem ela grava-se 1, e a
      instrução do topo do formulário só fala de quantidades se algum artigo
      as tiver. Com caixa, o valor é limitado a 20 na gravação: o `max` do
      input é uma sugestão do browser. O ecrã do TREINADOR não tem esta
      configuração (1 a 50, o limite da base de dados) — quem lança lá é o
      clube a decidir por si próprio, não a pedir.
    - **Não se pergunta PORQUÊ.** O ecrã do treinador tem a lista de motivos
      (danificado, tamanho, perdido…) porque é ELE que lança o pedido de
      outra pessoa e o clube precisa de saber de onde veio. Aqui quem pede é
      quem veste a roupa, e um seletor obrigatório entre cinco rótulos, antes
      de deixar pedir, é uma pergunta a que quase toda a gente responde ao
      calhas — um motivo escolhido ao calhas ajuda a decidir menos do que
      nenhum. Fica um campo de **Notas**, opcional, do pedido inteiro (quem
      pede várias coisas de uma vez pede-as quase sempre pela mesma razão), e
      lá cabe a verdade toda em vez da gaveta mais parecida. A coluna `reason`
      é `not null` e continua a existir para o ecrã do treinador: destes
      pedidos vai `outro`, que diz exatamente o que se passa — carimbar
      "Atleta sem o artigo" era pôr na boca da atleta uma razão que ela não
      deu, e é sobre ela que o clube decide.
    - **O tamanho NÃO vem da ficha dela**, ao contrário do ecrã do treinador
      (que não tem de decorar que a Ana veste M). Aqui quem preenche é quem
      veste a roupa, e uma sugestão só serviria para ela aceitar sem pensar o
      número que já não lhe serve — que é metade da razão por que os pedidos
      existem. Por isso é **obrigatório**: sem recurso à ficha, um tamanho em
      branco não deixa encomendar nada.
    - **O que ela pode pedir escolhe-o o coordenador**, artigo a artigo
      (`requestable` em `settings.equipment_articles`): as camisolas de treino
      sim, a camisola de jogo com o número dela não — essa não se pede, vem na
      encomenda. Um artigo novo nasce **não** pedível: pôr um artigo no
      catálogo e abri-lo aos pedidos são duas decisões, e a segunda custa
      dinheiro. É isto — e não um tudo-ou-nada — que trava o volume, que era o
      risco real de dar um botão "pedir" a duzentas atletas.
    - **A regra antiga não caiu, mudou de caso.** "O atleta não vê isto,
      porque cria a expectativa de que o material está a caminho antes de
      alguém o ter decidido" vale para o pedido que OUTRO fez por ela — não
      para o que ela própria escreveu. Quem pede sabe que pediu; o que lhe
      faltava era saber em que ficou.
    - **A recusa passa a ser lida por uma criança.** O `decision_note` já
      viajava por notificação para quem pediu; com a atleta do outro lado, a
      lista marca o pedido como sendo "(a própria)" para quem decide saber a
      quem está a responder.
  - **O mesmo ecrã tem TRÊS leituras dos mesmos pedidos** (seletor "Ver"),
    porque são três momentos do mesmo trabalho e nenhuma serve para o outro:
    - **Lista** — "o que decido a seguir", pedido a pedido.
    - **Resumo para encomendar** — "quantas camisolas de treino M, ao todo",
      o número que se leva ao fornecedor. Somar quarenta linhas à mão numa
      folha à parte é exatamente onde as encomendas se perdem.
    - **Por atleta** — chegou a caixa: o que leva cada uma, o que já pagou e
      o que fica a dever. Na lista, os pedidos da Ana estão espalhados por
      três páginas entre os das outras vinte, e a entrega faz-se atleta a
      atleta com ela à frente. O valor é o do artigo ao preço de hoje
      (`requestCost`, o mesmo do resto do ecrã); os artigos sem preço
      contam-se à parte em vez de entrarem como zero, e a quitação dá-se aqui
      linha a linha, por atleta ou pela equipa toda.
      **Agrupa-se por EQUIPA** (`<details class="group">`, a forma das listas
      longas): sessenta cartões de atleta em coluna eram um scroll sem fim, e
      a entrega nunca é do clube inteiro — é do escalão que está no pavilhão
      naquela tarde. Os grupos nascem fechados com o que interessa já no
      cabeçalho (quantas atletas, quanto há a cobrar), para a primeira coisa
      que se vê ser a escolha do escalão; com uma equipa só — do clube ou do
      filtro — abre, que não há nada para escolher.

    As três contam o que estiver no FILTRO em cima ("Por pagar" dá quem tem
    contas em aberto, "Por resolver" dá o cenário se tudo for aprovado) — um âmbito próprio seria dois números
    a discordar no mesmo ecrã — e a `quantity` de cada pedido conta.
    Reaproveitam o desenho do resumo das Encomendas (`enc-resumo-*`) e a lista
    de pedidos do portal (`portal-req-*`).
  - **A mesma camisola não é a mesma peça em todos os escalões**
    (`supabase/variante-equipamento.sql`, `articleVariant()`): os sub-21 usam-na
    azul e os restantes branca, e um total que junte as duas não se pode
    encomendar — o erro só aparece quando a caixa chega. A regra vive no
    ARTIGO (`variant` nas Definições: "Branca") e a equipa só a contradiz
    quando foge a ela (`teams.kit_variant`: "Azul"); ao contrário, era preciso
    escrever a cor em todas as equipas para que a exceção de uma se lesse. É
    **texto livre** — noutro clube isto é "modelo antigo" ou o nome do
    patrocinador — e **um artigo sem variante declarada não se separa de
    todo**: a mochila é a mesma para toda a gente, e uma contagem partida em
    duas colunas iguais é ruído. Enquanto NENHUM artigo tiver variante, o
    resumo diz onde se configura: um total a dizer "Camisola de Treino: 15"
    não mostra que ali estão duas cores por separar, nem que a app o sabe
    fazer. A dica sai assim que o clube o fizer, e só aparece a quem pode ir
    às Definições.
  - **Quem vê o quadro TODO são o coordenador e a direção.** Saíram o
    seccionista, o leitura, a fisio e o preparador: nenhum deles tem nada a
    fazer com um pedido de equipamento, e uma lista que toda a gente vê deixa
    de ser um sítio onde se escreve "a Ana rasgou as meias". Ao lado disso há
    duas leituras recortadas — o treinador vê os das SUAS equipas (um pedido
    que quem pediu não pode acompanhar é a mensagem de telemóvel outra vez) e
    a atleta vê os SEUS.
  - **O separador conta os que faltam decidir** ("Pedidos (3)") e o Painel tem o
    aviso `pedidos_equipamento` — mas só para quem decide: ao treinador, o
    contador seria o seu próprio pedido a olhar para ele.
  - **A etiqueta do artigo na notificação lê a lista do clube**
    (`equipment_article_label`): tinha os nove artigos de origem escritos num
    `CASE`, por isso um artigo criado nas Definições chegava ao telemóvel como
    `joelheiras`. Com a atleta a receber estas notificações, isso passava a ser
    lido por quem não faz ideia do que é uma chave.
  - Não é uma secção configurável (`canAccess('pedidos')`): é a ferramenta do
    próprio treinador, e tirar-lha não é uma escolha que faça sentido pôr ao
    coordenador. Segue o módulo `equipamentos` no plano — não há plano com
    inventário e sem pedidos.
- **Artigos e tamanhos de equipamento configuráveis**
  (`supabase/artigos-configuraveis.sql`): a lista de artigos vivia cravada no
  código e os tamanhos eram XS–XXL para todos. Um clube que dá joelheiras, ou
  que compra camisolas em tamanhos de criança (6/8/10/12), não tinha onde o
  dizer — e o que a app não sabe registar acaba registado numa folha de Excel
  à parte, que é onde as encomendas se perdem. A lista em vigor obtém-se por
  `compute.equipmentArticles()` (recorre a `DEFAULT_EQUIPMENT_ARTICLES` se o
  clube não tiver a sua), no mesmo padrão dos escalões e das posições. Editada
  nas Definições → Estrutura, só pelo coordenador: é estrutura do clube, e
  mudar a lista afeta as Encomendas, os Pedidos e o histórico de toda a gente.
  - **O obstáculo era o FORMATO, não a UI**: `player_sizes` tinha uma coluna
    por artigo, por isso criar um artigo novo exigia um `ALTER TABLE` — e um
    coordenador não corre `ALTER TABLE`. Os tamanhos passam todos para
    `player_sizes.sizes` (jsonb), com a chave do artigo como chave do objeto.
    É jsonb e não uma tabela filha porque isto lê-se sempre inteiro (a tabela
    das Encomendas é uma linha por atleta com todas as colunas) e nunca por
    artigo isolado.
  - **A chave é imutável; a etiqueta é que se edita.** A chave está guardada
    nos tamanhos de cada atleta e em `equipment_requests.article`: renomear
    "Blusão" para "Casaco" muda o que se lê, mas mudar a chave perdia os
    tamanhos todos.
  - **Um artigo tira-se de circulação, não se apaga** (`active: false`):
    deixa de se poder preencher e sai das Encomendas, mas a definição fica.
    Sem ela, um pedido de dezembro passava a dizer `blusao` no lugar de
    "Blusão" — `articleLabel()` procura de propósito também nos desativados e
    na lista de origem.
  - **Cada artigo pode ter FOTO** (`supabase/fotos-artigos.sql`): "Casaco Fato
    de Treino", "Blusão" e "Camisola de Treino" são três etiquetas que só
    distinguem o material a quem já o conhece — e quem escolhe entre elas no
    portal é uma atleta que entrou em setembro. Escolher o artigo errado
    gasta um pedido, uma decisão e uma entrega, para depois recomeçar.
    - **Storage e não data URL**, ao contrário do emblema do clube: o logótipo
      é UM ficheiro de 256 KB; nove artigos na linha das definições eram
      megabytes lidos em cada `loadAll()`, por toda a gente e em cada
      arranque. O caminho vive em `settings.equipment_articles[].photo` e a
      imagem carrega-se preguiçosamente.
    - **O bucket é PÚBLICO**, ao contrário do `player-docs`. Um URL assinado
      expira numa hora e isto desenha-se numa lista que se re-desenha a cada
      notificação do store; e quem mais precisa de ver é a ATLETA, que não
      tem leitura no `player-docs` — abrir esse bucket para aqui caber a foto
      de um casaco punha as fotocópias do cartão de cidadão do lado errado da
      porta. A foto de um casaco de treino não é dado pessoal.
    - **O nome do ficheiro leva um sufixo aleatório** a cada gravação. O
      bucket serve-se por CDN: substituir a foto num caminho fixo continuava
      a mostrar a antiga durante horas, e o coordenador concluía que a
      gravação tinha falhado.
    - **A foto fica ao lado da ETIQUETA e o controlo por baixo**, a toda a
      largura: ao lado, o seletor de tamanho ficava espremido na coluna que
      sobrava da miniatura — num telemóvel, o campo mais estreito do
      formulário.
    - **A miniatura abre por inteiro ao clique** (`openImageViewer` em
      `modal.js`, ligado uma vez no documento por `initImageZoom` — há
      miniaturas que nascem dentro de modais muito depois do primeiro
      desenho): 56px de casaco preto não distinguem um blusão de uma sweat,
      que é precisamente a pergunta que a foto veio responder. É um `<button>`
      e não uma imagem solta, para quem navega por teclado lá chegar, e o
      visualizador usa a moldura de todos os outros diálogos (`wireDialog`),
      por cima do modal de onde saiu.
    - **Reduz-se no browser antes de subir** (`shrinkImage`, ~600px): o que
      se quer poupar é a subida — quem tira a foto está no pavilhão, com a
      mesma rede fraca do quiosque — e a descida, que é a atleta com dados
      móveis a puxar uma miniatura de 56px.
    - **Sobe no momento em que se aplica o artigo**, não no "Guardar
      artigos": a miniatura aparece logo na lista e confirma que foi a imagem
      certa. Uma foto que fique no bucket porque o coordenador desistiu a
      seguir é lixo de 60 KB; uma gravação que só mostra o resultado no fim
      é pior.
  - **Cada artigo pode ter PREÇO unitário** (`price`, em euros, no mesmo JSON
    — não precisa de migração). Serve três sítios, todos eles a mesma
    pergunta feita por pessoas diferentes: quanto custa isto?
    - **O resumo da encomenda** passa a dar o custo da equipa inteira, por
      artigo e no total. É o número que se leva à direção, por isso está à
      cabeça do resumo e não no fim de uma lista de cartões; o `.xlsx` leva
      preço unitário, subtotal e total.
    - **Quem decide um pedido vê quanto custa** — hoje decidia às cegas. O
      cartão "Por decidir" soma o que está em cima da mesa: sete "sins"
      pequenos são uma despesa que ninguém chegou a aprovar de uma vez.
    - **A atleta vê o preço ANTES de pedir**, na etiqueta de cada artigo do
      formulário do portal — ao mesmo tempo que lê o nome, não depois de
      escolher. O objetivo é esse: quem pede sabe o que está a pedir ao
      clube.
    - **`null` e zero são coisas diferentes, e a distinção percorre tudo**:
      zero é "o clube dá de graça" (um número, que soma), `null` é "ainda
      não sei quanto custa" (a ausência, que não soma). Os artigos sem preço
      contam-se à parte e **dizem-se pelo nome** — um orçamento que engole
      em silêncio três artigos por orçamentar é um número que alguém leva à
      direção a pensar que está fechado. No `.xlsx` ficam células vazias e
      não zeros, que numa folha de cálculo somam.
    - **É uma estimativa ao preço de HOJE, não um registo de despesa.**
      Mudar o preço nas Definições muda estes números, de propósito: a
      pergunta é "quanto vou gastar", não "quanto gastei". O que se gastou é
      do Financeiro, e nada disto escreve lá — ligar as duas coisas é uma
      decisão à parte.
  - **`active` e `requestable` são perguntas diferentes**: a primeira diz se o
    artigo existe no clube, a segunda se uma atleta o pode pedir do portal
    (ver «Pedidos de equipamento»). Um artigo pode existir e não ser pedível —
    é o caso da camisola de jogo.
  - **Os tamanhos são do ARTIGO e não do clube**: um conjunto único não serve,
    porque as meias são `35-38` e a camisola é `M`. Lista vazia = texto livre.
    E a ORDEM em que o coordenador os escreve é a ordem em que aparecem — é
    ela que diz que XS vem antes de S, sem a app ter de conhecer escala
    nenhuma (`sortSizes`). Um tamanho registado antes de o artigo mudar vai
    para o fim da lista em vez de desaparecer.
  - **Enquanto a migração não correr, nada muda**: `equipmentArticlesReady()`
    esconde o editor e o `upsertPlayerSizes` volta a escrever nas colunas
    antigas — é a mesma linha do `birthDateReady()`. As colunas antigas ficam
    na base de dados de propósito: uma migração que apaga a origem no mesmo
    passo em que copia não tem volta se a cópia correr mal.

- **A família confirma os dados da encomenda**
  (`supabase/confirmacao-tamanhos.sql`, `src/sizes-message.js`,
  `views/encomendas.js`): a tabela das Encomendas é a lista que vai ao
  fornecedor, e o que lá está não foi confirmado por ninguém. O número, o nome
  a estampar e os tamanhos foram escritos de memória pelo treinador ou saíram
  de uma medição da época passada — e o erro só aparece quando a caixa chega:
  "MARIA" em vez de "MARIANA", um M que devia ser S. Uma camisola estampada
  não se troca.
  - **Uma mensagem por ATLETA**, com os dados dela lá dentro, pronta a abrir
    no WhatsApp ou no email da ficha (`guardian_contact`, o mesmo canal dos
    convites ao portal — `contactChannel` vive agora num sítio só). Uma
    mensagem do escalão com vinte fichas lá dentro não recebe vinte
    respostas, recebe duas.
  - **Mostra o que já está preenchido e pede que confirmem ou corrijam.** Uma
    mensagem que só pergunta ("que tamanho vestes?") obriga cada família a
    pensar do zero, e responde-se muito menos do que a uma que diz "temos
    isto, está certo?".
  - **Leva SÓ o que está preenchido.** As linhas em branco chegaram a ir com
    um "(por preencher)" ao lado, para que quem lê dissesse o que falta — e o
    que saía era uma lista de buracos: oito linhas, seis vazias, e as duas que
    havia mesmo para verificar perdidas no meio. Uma mensagem assim lê-se como
    um formulário por preencher e responde-se como a um formulário: não se
    responde. O que falta continua a ver-se onde é trabalho de quem o
    preenche — na tabela, com o contador e o "—" em cada célula. Com a ficha
    INTEIRA em branco a mensagem muda de forma e pergunta (é a única altura em
    que o faz): confirmar sobre o vazio não é confirmar nada.
  - **Nem todos os artigos entram na mensagem** (`no_confirm`, o ✉ na lista de
    artigos das Definições): há peças que o clube trata sozinho e sobre as
    quais não faz pergunta nenhuma à família. Continuam na encomenda, no
    resumo e no `.xlsx` — o que sai é só a pergunta. É por artigo e não uma
    lista de nomes no código: os artigos são do clube, e a app não sabe o que
    é uma sweat. Por omissão entra, que o que se está a confirmar é a
    encomenda toda.
  - **O nome a estampar NÃO cai para o nome do atleta** na mensagem. É isso
    que se está a perguntar, e apresentar um palpite como se fosse dado é uma
    confirmação que confirma o engano. (No formulário de edição o nome do
    atleta continua a ser a sugestão: aí quem escreve é o coordenador, e vê
    o que está a gravar.)
  - **Nada é enviado pelas costas de ninguém**: o botão abre a app do canal
    com o texto escrito, e quem carrega vê a mensagem antes de a mandar. Sem
    contacto reconhecível na ficha fica só o "Copiar msg.".
  - **O pisco vive na linha** (`player_sizes.confirmed_at`/`confirmed_by`).
    A confirmação já se fazia por WhatsApp; o que faltava era saber, olhando
    para a lista, em qual das vinte famílias é que se ia. É uma MARCA e não
    um registo da conversa: a resposta chega fora da app, e guardá-la aqui
    seria um segundo sítio para a mesma coisa. `confirmed_by` é quem
    CARIMBOU, não quem confirmou — quem confirma é a família, que muitas
    vezes nem tem conta.
  - **Uma confirmação é sobre VALORES concretos**: mudar um tamanho ou um
    nome a estampar depois de carimbado limpa a marca (trigger
    `clear_sizes_confirmation`). Uma linha a dizer "confirmado" sobre dados
    que ninguém viu é pior do que marca nenhuma — ninguém volta a perguntar.
  - **"Preenchido" e "confirmado" são duas perguntas diferentes**, e a
    segunda é a que decide se se pode encomendar: uma tabela cheia de
    tamanhos que ninguém validou parece pronta e não está. Por isso são dois
    contadores no topo, e no `.xlsx` a coluna "Confirmado" vai à FRENTE dos
    tamanhos.
  - Sem a migração o pisco não aparece de todo (`state.sizesConfirmReady`,
    sondado no `loadAll`): uma marca que não grava é pior do que marca
    nenhuma. A mensagem funciona à mesma — não depende de coluna nova.

- **A folha do fornecedor** (`encomenda-fornecedor-xlsx.js`, botão "Folha do
  fornecedor" nas Encomendas): a exportação normal é a folha de TRABALHO do
  clube (confirmado, pago, valor); o fornecedor quer a dele — uma secção por
  escalão, uma linha por camisola a estampar (kit, nº, nome, tamanhos), e era
  copiada à mão da app para o modelo dele, que é onde um "S" passa a "M".
  - **É do clube inteiro** (todas as equipas num ficheiro): é uma encomenda só.
    Atletas sem nada preenchido ficam de fora, e as colunas de tamanho são só
    os artigos que alguém tem preenchidos.
  - **A camisola alternativa com outro nome (ou tamanho) sai numa linha
    própria** logo a seguir, e o número entra na nota "N.B." do fim — é o que o
    fornecedor lê para não estampar o nome errado. Com o mesmo nome é uma linha
    só ("Equipamento Principal e Camisola alternativa").
  - **Usa o ExcelJS e não o SheetJS**: o modelo tem cores e células unidas, e a
    versão livre do SheetJS não escreve estilos. Carrega-se só ao clicar.

- **Quem já pagou a encomenda** (`supabase/pagamento-encomenda.sql`,
  `player_sizes.paid_at`/`paid_by`, `setSizesPaid` no `store.js`): a tabela
  das Encomendas sabia o que cada atleta veste e quanto custa encomendá-lo, e
  não sabia quem já tinha pago. Essa metade vivia numa folha de cálculo ou num
  caderno ao balcão, que ninguém cruzava com a lista que foi ao fornecedor — e
  daí saía sempre o mesmo: material entregue que ninguém cobrou, e uma família
  a pagar duas vezes porque quem recebeu na terça não era quem estava lá no
  sábado.
  - **É a mesma decisão do `paid_at` dos Pedidos**: uma MARCA na linha da
    encomenda, não uma tabela de pagamentos nem um lançamento no Financeiro.
    Ligar isto ao livro-razão é uma decisão à parte, como já acontece com o
    preço dos artigos.
  - **O VALOR não se guarda** (`orderCost`): é a soma dos artigos que a atleta
    tem preenchidos, ao preço de HOJE — a mesma estimativa do resumo da
    encomenda e do custo dos pedidos. Gravado na linha seria um segundo dono
    do mesmo número, a discordar do resumo no dia em que o preço mudasse. Os
    artigos sem preço contam-se à parte e **dizem-se pelo nome**: do outro
    lado está uma família a preparar o dinheiro, e o crachá leva o "+" quando
    o valor que mostra é menor do que o real.
  - **Mudar um tamanho NÃO desmarca o pagamento**, ao contrário da
    confirmação da família. Uma confirmação é sobre valores concretos e tem de
    cair quando eles mudam; o dinheiro foi entregue, e corrigir depois uma
    gralha no nome a estampar não o desentrega — desmarcar mandava cobrar
    outra vez a quem já pagou, que é o erro que isto vem resolver. Por isso o
    trigger `clear_sizes_confirmation` não lhe toca.
  - **Só tem encomenda quem tem alguma coisa preenchida**: numa ficha em
    branco, "Por pagar" seria uma dívida inventada — não há botão nem crachá.
  - **Quem falta pagar é um FILTRO na lista, e não um ecrã novo**: num escalão
    de vinte, procurar o crachá linha a linha é o trabalho que se faz com a
    família à frente. O filtro (com o "X de Y" sempre visível, como nas outras
    vistas) nunca toca no separador Resumo — essa é a lista que vai ao
    fornecedor, que entrega a encomenda toda, tenha ou não sido paga.
    O filtro "Pagos" é o avesso — quem já pagou, para responder "a Ana já
    pagou?" sem percorrer a lista; nos Pedidos há o mesmo par no seletor
    Estado ("Por pagar" / "Pagos", este só com `state.requestFlowReady`).
  - **A cobrança não é de uma equipa só**: quem trata dela tem dez escalões e
    não abre dez separadores para saber quanto lhe falta receber. O cartão do
    topo leva a linha do clube inteiro; a LISTA continua por equipa, porque é
    assim que se cobra — com o escalão à frente, no pavilhão daquela tarde.
  - **A quitação é de quem já escreve nesta tabela** (coordenador e
    seccionista, `sizes_write`), e por isso não leva trigger de guarda. Nos
    Pedidos era preciso um (`guard_request_decision`) porque lá a política de
    UPDATE deixa quem PEDIU corrigir o seu pedido — incluindo uma atleta, que
    assim se marcava como paga. Aqui ninguém de fora do secretariado escreve,
    e é o mesmo secretariado que já dá a quitação das quotas.
  - **No `.xlsx` vão "Pago" e "Valor"**, à frente dos tamanhos como a coluna
    "Confirmado": esta folha também se leva ao balcão, e quem a leva procura o
    nome e o que falta receber. Um atleta sem artigos com preço deixa a célula
    VAZIA e não zero, que numa folha de cálculo soma.
  - Sem a migração não aparece nada disto (`state.sizesPaidReady`, sondado no
    `loadAll`) — é a mesma linha do `birthDateReady()`.

- **Musculação: a sessão com o plantel ESCOLHIDO**
  (`supabase/musculacao.sql`, tipo de evento `musculacao`, `event_players`): a
  Preparação Física tinha periodização, avaliações e perfis — tudo menos o
  trabalho que as atletas fazem mesmo. A sessão de ginásio das 19h de terça
  vivia num papel colado à porta e num grupo de WhatsApp: quem não estava lá
  na terça não sabia se lhe tinha calhado, e o calendário do clube dizia que
  àquela hora não havia nada.
  - **É um EVENTO e não uma tabela nova.** É essa decisão que a põe no
    calendário, na página de cada atleta, nas presenças e nas notificações —
    caminhos que já existem e já funcionam para eventos. Uma tabela à parte
    obrigava a reescrever cada um deles para ganhar zero.
  - **O que muda é o PLANTEL, e é só isso.** Um treino é da equipa toda; uma
    sessão de musculação é dos atletas escolhidos para aquele horário
    (`event_players`, uma linha por atleta — estar no grupo é ter linha, como
    na convocatória). O ginásio tem seis bancos e não vinte: escrever a sessão
    para a equipa inteira era dizer a doze atletas que têm ginásio à mesma
    hora no mesmo sítio. Escolhe-se a EQUIPA e depois quem entra —
    `eventRoster()` em `compute.js` é a regra escrita uma vez, e é ela que as
    presenças, o portal, as respostas e as notificações leem.
  - **Uma sessão sem ninguém não se grava.** O formulário recusa-a (e o
    Painel do preparador assinala as agendadas que ficaram sem grupo): uma
    sessão sem atletas não aparece a atleta nenhuma, e quem a marcou fica à
    espera de gente que nunca soube que tinha ginásio.
  - **Recorrente, porque é um horário e não um evento.** O criador de
    recorrentes do Calendário ganhou o tipo: escolhem-se os dias da semana, o
    período e o grupo, e sai o mesmo grupo em todas as sessões. Lançar à
    unidade eram trinta formulários para dizer três coisas.
  - **Quem a monta é o PREPARADOR FÍSICO** (`EDIT_ROLES.musculacao`, política
    `events_musculacao` no RLS). O calendário continua a ser do coordenador —
    esta é a exceção, e é de domínio: obrigá-lo a pedir que lhe lancem cada
    sessão devolvia o horário ao papel colado à porta. O `with check` prende o
    tipo nos dois sentidos, senão criava-se uma sessão e editava-se para
    "jogo", ficando com escrita no calendário inteiro por uma porta lateral. O
    treinador fica de fora: dois donos do mesmo horário é a forma de ninguém
    saber quem o mudou.
  - **A musculação NÃO tem presenças** (desde nov. 2026). Tinha — na mesma
    tabela `attendances`, marcadas nas Presenças e na Preparação Física — e
    era mais uma lista por fechar ao lado das dos treinos, que ninguém
    fechava. O grupo de cada horário (`event_players`) é o registo; quem foi
    ao ginásio deixou de se marcar. As linhas antigas ficaram na base de
    dados, mas a app já não as escreve nem as mostra, e o Painel do
    preparador já não avisa "sessão sem presenças". A comparência da equipa
    sempre contou só os TREINOS (`attendanceStats`).
  - **O quiosque QR não entra aqui**, de propósito: o `check_in_by_qr` procura
    o TREINO da equipa do atleta mais perto de agora, e um quiosque que
    "adivinhasse" o grupo marcava presença a quem passou pela porta sem estar
    escalado. A app também não oferece o botão nestas sessões.
  - **Entrar e sair do grupo avisam AMBOS** (trigger em `event_players`), a
    mesma regra da convocatória: avisar só a entrada deixava a atleta a contar
    com uma sessão de que já tinha sido tirada. Pelo mesmo motivo, o "evento
    novo" NÃO notifica nas sessões de musculação — elas nascem sem ninguém
    (os participantes são linhas escritas logo a seguir), e o aviso sairia
    para um grupo vazio.
  - **Quem recebe as respostas é o preparador** e não o treinador da equipa
    (`event_response_audience`): é ele que conta os bancos. E a atleta só
    responde se estiver no grupo — o `respond_to_event` recusa o resto, e o
    portal nem desenha os botões (`canRespondToEvent`).
  - **A app só oferece o tipo depois da migração** (`state.musculacaoReady`,
    sondado no `loadAll`): sem `event_players` não há forma de dizer quem lá
    vai, que é a única coisa que distingue esta sessão de um treino. É a mesma
    linha do `birthDateReady()`.
- **A ficha completa-se do lado do atleta**
  (`supabase/dados-atleta.sql`, `src/player-photo.js`, `playerDataGaps` em
  `compute.js`): três dados faltavam em quase todas as fichas — a
  **fotografia**, a **data de nascimento** e a **fotocópia do CC**. São os três
  que o clube precisa de ter para inscrever uma atleta, e os três que o
  coordenador não consegue preencher sozinho: a foto está no telemóvel da
  família, o dia do aniversário está no cartão dela e a fotocópia é um ficheiro
  que alguém tem de digitalizar. Pedi-los por mensagem, atleta a atleta, é o
  trabalho que nunca acaba — e as fichas ficam a meio a época inteira.
  - **Quem tem conta ligada preenche-os do PORTAL**, num cartão que fica no
    topo ATÉ estar preenchido e desaparece sozinho quando estiver. É o único
    bloco que se põe à frente do "A seguir", e ganha esse lugar precisamente
    por ser temporário: um aviso permanente no cimo deixa de ser lido ao
    terceiro dia. O clube continua a poder preencher tudo pela ficha.
  - **A foto é um CAMINHO no Storage** (`players.photo_path`), não uma data
    URL: é a decisão das fotos dos artigos. Cento e vinte fichas com a imagem
    na linha seriam megabytes lidos em cada `loadAll()`, por toda a gente, para
    mostrar 38 píxeis de cara.
  - **O bucket é PRIVADO**, ao contrário do `equipment-photos`. A foto de um
    casaco de treino não é dado pessoal; a cara de uma atleta de catorze anos
    é — e um bucket público é um endereço que, uma vez descoberto, não tem dono
    nem expira. O custo assume-se: os endereços assinam-se, e por isso
    assinam-se em LOTE e guardam-se em memória enquanto forem válidos
    (`photoUrls` no `store.js`) — os Plantéis re-desenham a cada notificação do
    store, e sessenta assinaturas por re-desenho eram a rede a trabalhar para
    mostrar o mesmo ecrã. O isolamento entre clubes não vem do caminho: a
    política lê `players`, cujo RLS já é RESTRICTIVE por `org_id`.
  - **As iniciais não desaparecem, ficam por baixo** (`photoAvatarHTML` +
    `hydratePhotos`): entre o HTML e a assinatura há sempre um intervalo, e
    nesse intervalo vê-se o avatar de sempre em vez de um buraco. Uma foto que
    falhe deixa o ecrã exatamente como estava antes de existirem fotos.
  - **`players` NÃO ganha política de UPDATE para o atleta.** Uma política de
    update é por LINHA e não por coluna: abrir a linha dela para a foto abria-a
    para a equipa, o número e o `review_status` — ou seja, a atleta podia
    mudar-se de escalão. Escreve-se pela RPC `update_my_player_data`, que é a
    mesma decisão do `set_painel_prefs` em `profiles`.
  - **A data de nascimento PREENCHE-SE, não se corrige** (o servidor recusa
    quando já lá está): é ela que decide o escalão em que a atleta joga, e
    mudá-la é decisão do clube, na ficha, onde se vê o que se está a gravar.
    - **Mas a DATA manda no ano, e não ao contrário.** O formulário do portal
      chegou a recusar uma data cujo ano não batesse certo com o
      `birth_year` da ficha, para proteger o escalão — e o que isso fazia era
      barrar exatamente quem tinha o ano errado: a atleta lia "fala com o
      clube" e ficava sem preencher nada, que é o problema que isto veio
      resolver. O ano da ficha é muitas vezes um palpite de uma importação
      antiga; a data vem do cartão de cidadão dela. O trigger
      `players_sync_birth_year` acerta o ano a partir da data, por isso as
      duas colunas continuam a não divergir — o que muda é qual delas é a
      fonte.
  - **Do CC ela ESCREVE só o CC.** Vê os seus documentos todos (que o exame
    médico caduca em março é exatamente o que ela tem de saber), mas o exame e
    o seguro são documentos que o clube emite ou recebe: deixá-la substituí-los
    era deixá-la substituir a prova de que está apta a jogar. Apagar o próprio
    CC é o que permite substituir uma fotocópia ilegível — que é metade das
    fotocópias tiradas com um telemóvel.
  - **"Substituir" passou a substituir mesmo**: o `uploadPlayerDocument`
    inseria, por isso a segunda fotocópia nascia como uma SEGUNDA linha do
    mesmo tipo, a lista continuava a mostrar a primeira e o ficheiro velho
    ficava no bucket para sempre. A antiga só se apaga depois de a nova estar
    gravada: ao contrário, uma falha a meio deixava o atleta sem documento
    nenhum.
  - **O que chega de um telemóvel não é um ficheiro qualquer.** Três coisas
    partiam o envio da fotocópia, e as três só se veem num iPhone real:
    - **Zero bytes.** O seletor devolvia um ficheiro vazio — a foto ainda
      está na iCloud e não no dispositivo, ou o input estava SOLTO (fora do
      documento) e o browser recolheu-o enquanto o seletor estava aberto. O
      Storage responde "no content provided", que não diz nada a quem o lê.
      O `pickFile` (em `ui.js`, um só para a app toda) põe o input no
      documento e só o tira depois da escolha, e o `store` recusa o ficheiro
      vazio com uma frase que diz o que fazer.
    - **HEIC.** As fotos de um iPhone não são JPEG, e o bucket só aceita
      jpeg/png/webp: o envio era recusado por um formato que a pessoa não
      escolheu nem sabe que tem. `uploadPlayerDocument` converte qualquer
      imagem para JPEG (a 1600px — é um DOCUMENTO, tem de dar para ler o
      número do cartão), e converte no STORE e não em cada ecrã, para o
      portal e a ficha se comportarem da mesma maneira.
    - **O `accept`.** Uma lista de extensões (`.jpg,.png`) deixava as fotos a
      cinzento no seletor do iPhone — a fotocópia que a pessoa tinha para dar
      era precisamente a que não conseguia escolher. É `image/*`.
  - **O que entra tem de poder SAIR.** Uma inscrição na federação faz-se com a
    foto e a fotocópia do CC em ficheiros, e nenhum dos dois tinha por onde sair
    da app: o CC só tinha "Ver" (abre num separador, e guardar passava a ser
    problema do browser — num telemóvel, de um visualizador que não deixa) e a
    foto desenha-se como FUNDO de um avatar, onde nem o "guardar imagem como"
    lá chega. O download é o mesmo endereço assinado com `{ download }`, ou
    seja, é o Storage a devolver `Content-Disposition: attachment` — o atributo
    `download` de um `<a>` é ignorado quando o ficheiro vem de outra origem, que
    é sempre o caso aqui.
    - **O nome é reconstruído** ("CC - Ana Silva.pdf", "Foto - Ana Silva.jpg") e
      não é o `filename` de origem: o que sai do telemóvel de uma família
      chama-se `IMG_20240912_0001.jpg`, e uma pasta de inscrições com vinte
      desses não se lê. Do original guarda-se a extensão, que é a única parte
      dele que é informação.
    - O endereço da foto assina-se por **2 minutos** e não por uma hora: é para
      guardar agora, não para partilhar.
  - **Quem olha para a ficha vê o que falta** (`gapsLine`, no cabeçalho do
    perfil) e o Painel diz quantas estão a meio (`fichas_incompletas`, degrau
    `depois`, com os nomes no subtítulo). O trabalho aqui não é preencher — é
    saber a quem telefonar. A pergunta do CC só se faz a quem lê documentos:
    para os outros papéis `player_documents` chega VAZIO, e responder por essa
    lista era dizer que o clube inteiro não tem fotocópia nenhuma.
  - **Antes da migração nada disto aparece** (`playerPhotoReady()`): sem a
    coluna e sem as políticas, o cartão pedia três coisas e as três davam erro.
    É a mesma linha do `birthDateReady()`.
- **Importar atletas (.xlsx)**: nos Plantéis, cada equipa tem "Importar (xlsx)".
  `players-xlsx.js` lê o ficheiro com SheetJS (carregado dinamicamente) e mapeia
  as colunas por cabeçalho (Nome, Número, Ano de nascimento, Posição; aceita
  variações). Linhas sem nome são ignoradas. Insere em lote via `createRows`.
  O modelo descarrega-se por "Descarregar modelo" (ou de `public/`).
- **Presenças por QR (modo quiosque)**: cada atleta tem um `players.qr_token`
  (ver `supabase/qrcode-presencas.sql`). Um tablet à entrada fica em modo
  quiosque (`quiosque.js`, aberto das Presenças) com a câmara ligada; o atleta
  passa o cartão e a presença é registada sozinha.
  - **O QR não leva o `id` do atleta**, leva o `qr_token` — que se regenera no
    perfil do atleta quando um cartão se perde, sem tocar no registo.
  - **A decisão é toda do servidor** (RPC `check_in_by_qr`, `security definer`):
    que treino, se conta como `presente` ou `atraso`, e se o atleta é mesmo
    daquela equipa e clube. O quiosque nunca escreve na tabela. Como o
    `security definer` **não passa pelo RLS**, a função filtra `org_id` à mão —
    incluindo ao ler as definições, senão herdava a tolerância de outro clube.
  - **Sem treino escolhido**, a RPC procura o treino da equipa DO ATLETA mais
    próximo de agora, dentro da janela configurada. É o que permite um só
    quiosque à entrada a servir vários escalões ao mesmo tempo.
  - **A decisão humana ganha à câmara**: um estado já marcado como `presente`,
    `atraso` ou `justificado` não é sobreposto (passar o cartão duas vezes
    devolve "já registado"); uma `falta` é corrigida pela leitura.
  - `attendances.source` (`manual`|`qr`) e `checked_in_at` guardam a origem; a
    lista de presenças mostra "Cartão QR" e a hora da passagem.
  - **Fechar sessão** (`close_attendance_session`) marca `falta` a quem ficou
    sem registo nenhum — sem isso os ausentes ficavam só "sem registo", que não
    conta para a taxa de comparência.
  - **Cartões**: `players-qr.js` gera uma folha A4 imprimível por equipa (nos
    Plantéis, "Cartões QR"), para os escalões sem telemóvel; quem tem conta vê
    o mesmo código no portal do atleta. As bibliotecas (`qrcode`, `jsqr`) são
    carregadas dinamicamente — o quiosque e os cartões são chunks à parte.
  - **Sem rede** (pavilhão com wifi fraca) as leituras ficam numa fila em
    `localStorage` e são enviadas quando a ligação volta.
  - **O cartão do atleta sobrevive à falta de rede** (`offline-card.js`): o
    portal guarda o SVG já desenhado no dispositivo, e se os dados não
    carregarem o `app-shell` mostra um ecrã só com o cartão. Guarda-se o SVG e
    não só o token para não depender de a biblioteca do QR estar em cache. O
    service worker (`public/sw.js`) faz cache do próprio site (rede primeiro,
    cache como recurso) e assume o controlo logo na 1.ª visita
    (`skipWaiting`+`clients.claim`) — sem isso a primeira visita não guardava
    nada. Sair da conta apaga o cartão guardado.
  - **O palco do quiosque é desenhado uma vez.** Trocar de sessão ou de câmara
    atualiza pontos concretos do DOM — reescrever o `innerHTML` destruía o
    `<video>` e obrigava a repedir a câmara. O seletor da barra lista os treinos
    de HOJE (lidos a cada abertura), para cada treinador que chega escolher o
    seu sem sair do quiosque.
  - **Os diálogos do quiosque vivem dentro do próprio quiosque** (`kioskPanel`),
    e não via `confirmDialog`: em ecrã inteiro só é desenhado o que está dentro
    do elemento em ecrã inteiro. O `.kiosk` está em `z-index: 90` — acima do
    layout, abaixo dos modais (100) e dos toasts (400).
  - Definições do clube: ligar/desligar, tolerância e janela do quiosque. A UI
    só as mostra depois de a migração correr (`'qr_checkin_enabled' in
    state.settings`).
- **Decisão Tática** (`supabase/tatica.sql`, `tactical-court.js`): treino de
  DECISÃO — não de execução — para TODAS as posições. O treinador monta o
  cenário arrastando as peças (`views/tatica.js`); a atleta responde no portal
  com **um só gesto**.
  - **Uma forma serve todas as posições.** Todas as decisões de voleibol são:
    um campo, qualquer coisa que se move e congela, um conjunto de opções
    classificadas, e um token que se arrasta. O que muda é só o token e as
    opções — daí `TACTICAL_ROLES` em `constants.js` ter apenas `token`
    (`bola`|`atleta`) e `optionKind` (`jogadora`|`zona`|`posicao`):

    | Família | Posições | Pergunta | Gesto |
    |---|---|---|---|
    | para onde vai a bola | distribuidora, atacante, serviço | para quem / que zona? | arrasta a **bola** |
    | onde me coloco | bloco, defesa, receção | fecho ou fico? | arrasta a **sua peça** |

  - **As opções são MARCADAS pelo treinador**, também nas de posicionamento.
    Medir a distância a um sítio "certo" reintroduzia uma resposta única com
    tolerância — e uma central 40 cm ao lado não errou nada.
  - **O cenário move-se e congela.** QUALQUER peça tem posição inicial (`x`,`y`)
    e final (`x2`,`y2`); animam 1,5 s e param. É o MOVIMENTO que se lê em jogo:
    duas centrais podem ocupar o mesmo sítio numa fotografia e significar coisas
    opostas. Não há lista de "blocadoras": numa jogada de central quem se desloca
    é o distribuidor adversário, numa receção é a própria bola — uma lista com
    nome de posição fixava a ferramenta numa só pergunta.
  - **Não há resposta certa**: cada opção é `otima|aceitavel|ma` com uma razão
    escrita, e a atleta vê-as todas depois de responder. Por isso
    `tactical_answers` **não tem coluna de pontuação** e o resumo
    (`answerSummary`) conta por OPÇÃO e nunca por atleta: meio plantel a jogar
    na ponta com a central livre é um problema de treino, não uma nota.
  - **Só a primeira resposta é dado**: `unique (scenario_id, player_id)` e
    nenhuma política de UPDATE. Repetir depois de ver a correção é treino
    legítimo (a app deixa), mas já não é uma leitura — o conflito é engolido em
    silêncio, que o atleta não fez nada de errado.
  - **A fatia de campo é calculada, não configurada** (`viewWindow`): o viewBox
    ajusta-se às peças do cenário, com a rede sempre visível. Desenhar os 18 m
    encolhia o que interessa, mas uma janela fixa por posição partia-se assim
    que o treinador arrastasse uma peça para fora dela — foi o que aconteceu
    com o serviço, que atravessa o campo todo.
  - **As peças ligam-se a fichas reais** (`player_id`) e mostram a altura de
    `physical_profiles`: é o que faz o matchup deixar de ser abstrato, e o que
    justifica isto viver na Rumia em vez de ser uma app de tática à parte.
    Mudar a equipa do cenário desliga as fichas (são de outro plantel).
  - **Rascunho vs publicado**: só `published` chega ao portal. Um cenário meio
    feito ensinaria o erro. O RLS reforça-o — o atleta só lê publicados da sua
    equipa.
  - **Quem escreve o quê**: o treinador cria cenários SÓ nas suas equipas
    (`team_coaches`); um cenário sem equipa é do clube — chega a todos os
    escalões — e é exclusivo do coordenador. A política `tsc_write` é por isso
    assimétrica em relação à `tsc_read`: o treinador **lê** os de clube mas não
    os pode escrever. Sem isso, um treinador de séniores publicava um cenário
    aos infantis.
  - **No portal a atleta vê primeiro os da SUA posição** (`TACTICAL_ROLE_MATCH`
    cruza `players.position` por palavra-chave, porque `settings.positions` é
    configurável pelo clube), com um botão para abrir os restantes: perceber a
    decisão de quem lhe joga a bola é dos usos mais valiosos.
  - **Posições em METROS** do campo real (largura 0–9, rede em y=3, o nosso
    campo a crescer para y maior) e não em píxeis, para o mesmo cenário desenhar
    bem no telemóvel e no projetor.
  - O arrasto usa **pointer events** e não `dragstart` do HTML5 — tem de
    funcionar ao toque, que é onde vai ser usado.
  - A gravação é automática e **silenciosa** (`saveScenario` no `store.js`,
    exceção deliberada à regra dos toasts): montar um cenário são dezenas de
    escritas em segundos, e um aviso por gesto tornava o ecrã ilegível.
- **Resultados de jogo** (`supabase/resultados.sql`): `game_results` (final em
  sets, na perspetiva do clube) + `game_sets` (parciais). Quem regista é o
  **treinador**, depois do jogo — e é por isso que o resultado NÃO vive em
  `events`, que só o coordenador pode editar: as tabelas novas têm política
  própria (coordenador, ou treinador nos jogos das suas equipas).
  - **Os parciais mandam no final**: um trigger (`sync_game_result`) reconta
    `sets_for`/`sets_against` a partir deles. Sem parciais, fica o que o
    treinador escreveu à mão. Um valor com dois donos acaba em divergência.
  - **No voleibol não há relógio**: a participação mede-se em PONTOS
    (`game_minutes.points`), não em minutos. A coluna `minutes` mantém-se para
    as modalidades com cronómetro — a app é multi-modalidade e `settings.sport`
    decide qual aparece. O nome da tabela ficou herdado.
  - **Os parciais são o denominador**: "jogou 96 pontos" só significa alguma
    coisa contra os pontos disputados no jogo, que é a soma dos parciais. Sem
    eles, `playerGameShare` devolve `share: null` — prefere-se não mostrar nada
    a inventar uma percentagem.
  - Um jogo cuja participação NUNCA foi preenchida não entra no cálculo: contá-lo
    como "zero pontos" penalizava o atleta pelo registo que o treinador ainda não
    fez. Quando há registo de alguém, quem não tem linha é porque não jogou. Os
    pontos de um atleta são ainda limitados ao total do jogo — mais do que isso é
    engano de digitação (validado também no ecrã de registo).
- **Jogos: o trabalho de um jogo num sítio só** (`views/jogos.js`): o
  Calendário servia para ver QUANDO é o quê e tinha passado a ser o ecrã onde
  se trabalhava cada jogo — com o Scout, a linha de um jogo chegava a sete
  botões (plano, convocar, scout, resultado, resumo, editar, remover) ao lado
  de treinos com um ou dois, e a semana deixava de se ler.
  - **Os passos são uma ORDEM, não uma fila de botões iguais**: plano →
    convocatória → scout → resultado → resumo. Cada jogo mostra os feitos com
    ✓ e destaca o passo SEGUINTE (`gameSteps`), que é o que responde a "o que
    falta neste jogo?". O que já não faz sentido não aparece: um plano ou uma
    convocatória por fazer depois do jogo não são nem uma coisa nem outra.
  - **"Por fechar" vem antes dos "Próximos"**: um jogo que passou sem
    resultado é trabalho por fazer, não histórico. Os terminados mostram os
    10 mais recentes, com "Mostrar os restantes N".
  - **Os "Próximos" são os dos próximos 14 dias** (pelo menos 3), com
    "Mostrar os restantes N (até …)": com a época lançada eram 56 jogos de uma
    vez, até março, e o fim de semana que se prepara ficava enterrado.
  - **O Calendário fica com "Abrir jogo"** (`openGame`), que abre a lista com
    aquele jogo à vista — um filtro de equipa ou o corte dos terminados não o
    escondem. O crachá do resultado e o número de convocados continuam na
    linha do calendário: são informação, não trabalho.
  - **O Scout passou a separador desta secção** (`#/scout` redirecciona). O
    estado do scout de cada jogo ("a decorrer") vem de `state.scouts`, que a
    lista carrega em segundo plano quando ainda ninguém abriu o Scout.
  - O treinador vê os jogos das SUAS equipas (`myTeams`); a secção aparece a
    quem tem o Calendário ou o Scout.
  - **Eliminar um jogo é arquivá-lo** (`removeEvent` em `calendario.js`, o
    mesmo botão do Calendário): sai dos Jogos, do Calendário, do portal e do
    site, mas a convocatória, o resultado e o scout ficam com ele e voltam se
    for reposto nos Arquivados. Apagar de vez levava em cascata as presenças e
    os pontos jogados. A confirmação diz QUE jogo é (equipa, adversário, dia):
    os cartões da lista são todos iguais.
  - **A convocatória é um diálogo** (`convocatoria.js`), com as respostas dos
    atletas ao lado de cada nome: um convocado que avisou que não pode ir é o
    cruzamento que interessa ver. Estar convocado é ter linha em
    `squad_players` (`SQUAD_CALLED`, `supabase/convocatoria-simples.sql`) —
    duas respostas, não três. Houve `titular` e `suplente`, e eram a decisão
    errada no sítio errado: o 6 inicial decide-se no pavilhão e muda no
    aquecimento, mas o portal mostrava-o como facto dias antes do jogo. A
    coluna `status` fica (com um só valor) para não mexer na chave única.
  - **"Repetir a do último jogo"** (`previousSquad`): a convocatória do jogo
    anterior da mesma equipa, num toque, enquanto esta ainda está vazia.
    Montar vinte nomes de raiz todas as semanas para trocar dois era o gesto
    mais repetido do treinador. Só entra quem continua no plantel, e quem
    avisou que não vem a ESTE jogo fica de fora e diz-se no aviso — a regra do
    "Todos presentes". Este botão e o "Convocar todos" gravam numa só escrita
    (`addSquadPlayers`); os gatilhos continuam por linha, cada atleta recebe o
    seu aviso.
- **Scout ao vivo** (`supabase/scout.sql`, `scout-engine.js`, `scout-export.js`,
  `views/scout.js`): durante o jogo o treinador toca na atleta e na ação
  (receção, passe, ataque, serviço, bloco, defesa, com a qualidade `# + − / =`
  do DataVolley) e a app conta o marcador, roda a equipa e mete a líbero.
  Substitui a folha de Google Sheets com Apps Script que cada escalão copiava
  por jogo — com plantel escrito à mão, arquivo num Drive com link público e
  dados que nunca se cruzavam com o resto do clube.
  - **O jogo é a sequência de ações, e só ela se guarda** (`game_scouts.data`).
    Marcador, rotação, quem está em campo e estatísticas derivam dela em
    `scout-engine.js` (lógica pura, sem DOM). Guardar totais ao lado era ter
    dois donos para o mesmo número, e o "anular última" passava a desfazer
    contas em vários sítios. Uma linha por ação eram ~600 escritas por jogo,
    cada uma à espera de rede no pavilhão.
  - **`summary` é uma cópia para a LISTA** (parciais, sets, formação inicial
    do 1º set) — a secção não descarrega as ações de uma época para mostrar
    uma lista. Nunca é fonte de verdade; reescreve-se a cada gravação.
  - **As ações não vão no `loadAll`**: `state.scouts` (`null` até se abrir a
    secção) só tem os resumos. As ações de um jogo carregam-se ao abri-lo, e
    as da época ao pedir os totais.
  - **O roster é uma CÓPIA no início do jogo** (`data.roster`): o jogo é um
    registo histórico, e uma atleta que mude de número ou saia do clube não
    pode reescrever o que se jogou — a mesma razão de o plano de treino copiar
    da biblioteca em vez de referenciar.
  - **A gravação é silenciosa e com cópia no dispositivo** (`saveScoutData`,
    exceção deliberada como o `saveScenario`): marca-se uma ação a cada dois
    segundos. Cada toque vai primeiro para o `localStorage`
    (`rumia-scout:<id>`) e sobe à nuvem com um atraso curto, uma escrita de
    cada vez; sem rede, o placard diz "Sem rede: guardado no dispositivo" e
    volta a tentar sozinho a cada 15 s (o evento `online` não chega: no
    pavilhão a rede "existe" e não responde, e o browser nunca dá pela falha).
    **Sair grava sempre o que estiver por subir** — a pergunta é "há
    alterações por enviar?" (`dirty`) e não "a última gravação correu bem?":
    com a segunda, um toque feito menos de um segundo antes de "Sair"
    encontrava a gravação anterior "ok", o temporizador cancelado, e a ação
    ficava só no dispositivo. Fechar a app ou o separador (`pagehide`) faz uma
    última tentativa. Ao reabrir, a cópia do dispositivo ganha **só se a
    nuvem ainda for a versão de onde ela partiu** (`base`, o `updated_at` que
    o dispositivo conhecia) — e não por ser "mais recente": isso comparava o
    relógio do telemóvel com o do servidor, e um telemóvel adiantado reabria
    uma cópia velha por cima do que outro dispositivo marcou. Se a nuvem
    mudou entretanto, fica a nuvem e diz-se. A cópia apaga-se quando tudo
    subiu, por isso uma cópia encontrada quer dizer "ações por enviar". O jogo em curso fica marcado no dispositivo
    (`rumia-scout-active`) e a secção oferece "Retomar".
  - **Um dispositivo marca de cada vez; os outros veem ao vivo.** Dois
    telemóveis a gravar o mesmo jogo era o último a gravar a apagar o que o
    outro marcou, sem aviso. O jogo tem DONO (`writer_device`, um id aleatório
    do dispositivo em `rumia-device-id`; `writer_name`; `writer_at`, o último
    sinal de vida, carimbado com a hora do SERVIDOR por trigger — relógios de
    telemóveis desacertados davam "sem sinal" a um jogo a decorrer). O dono é
    o dispositivo e não a pessoa: o mesmo treinador com telemóvel e tablet
    abertos são dois a gravar por cima um do outro.
    - **Quem decide é o servidor**: cada gravação vai com `where
      writer_device = <o meu>`, e um dispositivo a quem tiraram o jogo vê a
      gravação recusada mesmo que o aviso em tempo real não lhe tenha chegado
      (rede do pavilhão). Aí passa a ver e apaga a cópia local — senão, ao
      reabrir, ganhava à nuvem e reescrevia o que o outro marcou.
    - **Quem chega pergunta-se** ("Continuar", "Retomar", botão do
      calendário): "Ver ao vivo" ou "Passar a marcar aqui", com o último sinal
      do outro à vista. Não há expiração automática: um jogo parado há dois
      minutos tanto é bateria morta como um time-out longo, e quem decide é
      quem está no pavilhão. Passar a marcar só tira o jogo ao dono que se viu
      na pergunta (`claimScout(…, prev)`): quem volta da falta de rede com uma
      tentativa antiga não o rouba a quem ficou com ele entretanto.
    - **Ver ao vivo** é o mesmo ecrã em só leitura: Realtime (`game_scouts` na
      publicação `supabase_realtime`, o RLS de leitura aplica-se) e, como
      recurso, uma pergunta leve a cada 10 s pelo carimbo — só descarrega as
      ações quando ele mudou. Quem marca manda um sinal de vida a cada 20 s
      sem toques, e larga o jogo ao sair, mas só DEPOIS de a última gravação
      subir.
  - **Liga-se a um jogo do calendário** (passo "Fazer scout" do jogo, na
    secção Jogos, no próprio dia — durante o aquecimento acerta-se a formação). Ao terminar, os
    parciais vão para `game_sets` (o trigger reconta o final) e os **pontos
    jogados** de cada atleta para `game_minutes.points`, contados pela
    rotação: estava em campo quando o ponto acabou. É a mesma medida do
    registo manual, mas exata. Um particular fora do calendário (que o
    treinador não pode criar) também se scouta, só não preenche resultado.
  - **Escolhe-se que ações marcar, por jogo** (`data.cols`, `activeCols()` em
    `scout-engine.js`): sozinho no banco, marcar bloco e defesa a cada rally é
    a forma de falhar o resto, e um scout "de receção e ataque" é um scout
    legítimo. A escolha aparece no modal de formação do 1.º set e no botão
    "Ações" do ecrã de jogo, e vai no `summary.base`: o jogo seguinte da
    equipa começa com a mesma. O **Adversário fica sempre** — é por ele que
    entram os pontos que não são de nenhuma atleta nossa, e sem ele o
    marcador deixava de bater certo. Desligar uma ação a meio do jogo **não
    apaga** o que já se marcou nela: os botões saem, os registos ficam.
    - **As estatísticas mostram só as ações marcadas** (`usedCols`: as
      escolhidas em algum jogo + as que têm registos), no ecrã e na folha A4:
      "Bloco 0" num jogo em que não se scoutou bloco lê-se como "não fez
      nenhum bloco". O **Excel leva sempre todas** — serve para cruzar jogos
      numa tabela dinâmica, e aí as colunas têm de ser as mesmas em todos.
    - Jogos sem escolha gravada (os de antes disto) marcam todas.
  - **Um set acabado não leva mais ações** (`setOver`): com o "Set ganho" no
    ecrã os botões continuavam a contar, e quem se esquecia do "Novo set"
    metia os pontos seguintes no set errado (26–20, 27–20…). A ação pergunta
    se passa ao set seguinte (ou termina o jogo, no 5.º) e não se grava; um
    set dado por acabar por engano desfaz-se com "Anular última". O "Fim de
    jogo" diz quando o último set ficou a meio. No cartão da época as
    derrotas CONTAM-SE (um 1–1 de um jogo por acabar não é derrota) e esses
    jogos dizem-se à parte, "sem vencedor".
  - **A formação vive num MODAL** e não no ecrã de jogo: acerta-se no
    aquecimento e entre sets, e durante o rally o ecrã é do campo e das ações.
    Abre sozinho quando o set ainda não tem formação ou quem serve. Antes do
    1.º ponto do set mudam-se as posições à vontade; depois disso as posições
    de partida ficam fixas e trocar uma atleta é uma **substituição** — um
    formulário "Sai / Entra" (ou o botão "Substituir" ao lado da atleta
    selecionada), que entra na sequência de ações (`t: 'SUB'`). Mudar a
    posição de partida a meio do set reescrevia a rotação de todos os pontos
    já jogados, e com eles os pontos jogados de cada atleta. O modal conta as
    substituições do set contra as 6 do regulamento, mas não bloqueia: na
    formação as regras de substituição variam por escalão.
    - **O set seguinte nasce com a formação do anterior** (com as
      substituições feitas), e mexe-se nela em vez de a refazer: escolher uma
      atleta que já está noutra posição TROCA as duas, "Rodar ↻" passa a
      formação uma posição (a da 2 vai para a 1) e "Limpar" esvazia as seis.
      Recusar a atleta repetida obrigava a esvaziar posições e a voltar a pôr
      as seis a cada set. Não se limpa sozinha: na maioria dos sets entram as
      mesmas seis, e começar vazio era escolhê-las todas outra vez.
  - **A líbero** entra no lugar das atletas marcadas nas zonas 5, 6 e 1, e
    sai quando é a vez delas servirem (`positions()` em `scout-engine.js`).
    **Pode haver duas** (`libero` + `liberoDef`, `activeLibero()`): a de
    receção joga quando o adversário serve e a de defesa quando servimos nós —
    é como muitas equipas de formação as usam. A de defesa é opcional; sem
    ela, `libero` serve as duas fases, que é também como se leem os jogos
    gravados antes de existir a segunda. Escolher só a de defesa passa-a a
    `libero`: uma líbero sozinha é a única, chame-se o campo como se chamar.
  - **Quem**: o treinador nas suas equipas e o coordenador escrevem; a
    direção lê (RLS `gsc_*`). Não é secção configurável: é a ferramenta do
    próprio treinador no banco, como os Pedidos (`roleCanAccess`).
  - **A atleta vê as SUAS estatísticas e as da EQUIPA, nunca as das colegas**
    (RPC `my_scout_games`, separador «Jogos» do portal).
    Comparar-se à colega do lado não ajuda ninguém a melhorar, e numa equipa
    de formação é a forma mais rápida de alguém deixar de vir.
    - **Não lê `game_scouts`**: uma política é por LINHA e não por coluna, e a
      linha de um jogo leva as ações de todas. A RPC (`security definer`,
      filtra `org_id` à mão) devolve os jogos da equipa dela com as ações das
      outras SEM `pid` — continuam a contar para o marcador e para os totais
      da equipa, mas deixam de ter dono. O recorte é no SERVIDOR: o que não
      chega ao telemóvel não se pode mostrar por engano. Do plantel só vai
      ela; as formações e as substituições ficam, porque é com elas que se
      contam os pontos que ela jogou (quem esteve em campo viu-se do banco).
    - **Só jogos TERMINADOS**: um jogo a meio, lido no balneário, é uma nota
      sem conversa nenhuma à volta.
    - **São os jogos DELA, não os da equipa atual**: a RPC procura-a no
      plantel copiado para o jogo (`data.roster`). Filtrava pela equipa, e na
      viragem de época quem subia de escalão perdia o histórico todo e
      passava a ver a época passada da equipa nova — jogos onde nunca esteve,
      a dizer "não jogaste".
    - **O adversário tem o género da equipa** (`maleTeam`/`W()` em
      `portal.js`, de `teams.gender`): as frases falam dele a toda a hora ("o
      bloco delas", "quando elas serviam") e estavam escritas só no feminino.
      Sem género na equipa fica o feminino.
    - **É um separador e não uma secção de «A época»**: é a parte do portal
      que ela abre por gosto, depois de cada jogo, e trinta jogos entre as
      presenças e o material afogavam o resto. Aparece a quem tem jogos JÁ
      JOGADOS no calendário da equipa (`hasPlayedGames`, lido dos eventos em
      memória): saber se há scout obrigava a descarregar as ações da época
      só para decidir se se desenha um botão. Sem scout ainda, o separador
      diz porquê.
    - **O jogo abre numa PÁGINA com três vistas** (nov. 2026, decidido sobre
      uma maqueta — `gamePageHTML`, `mineViewHTML`, `errorsViewHTML`,
      `teamViewHTML` em `portal.js`): «O meu jogo», «Erros» e «A equipa»,
      num segmentado com a pílula que desliza, e "Os meus jogos" para
      voltar. As atletas diziam que **não percebiam que erros tinham feito**:
      o portal escondia-os de propósito (um "Para a próxima" no máximo, e as
      bolas "em cada 10" deixavam 2 erros em 42 receções sem bola nenhuma).
      Passou a mostrar a informação TODA, com as regras que ficam: tudo
      comparado com ELA própria, nunca com as colegas, e a equipa sem nomes.
      Aberto por baixo da linha da lista, como estava, eram três vistas num
      scroll sem fim entre dois jogos.
      - **«O meu jogo»**: a frase (`heroParts`), quatro números exatos
        (ações, pontos dela, erros, pontos em campo) — os "pontos dela" só a
        quem ataca, serve ou bloqueia; a quem não (a líbero) vão as **boas
        ações** (`myHeadline`), que um zero a verde lia-se como não ter
        jogado — e, por fundamento, uma
        **barra exata** (`fundCardHTML`) com todas as ações e os números por
        baixo. O erro tem largura mínima e riscas (a forma além da cor): é
        por ele nunca desaparecer que a barra substituiu as bolas no jogo.
        O campo desenhado continua a seguir.
      - **«Erros»**: o total contra o costume DELA (`myErrorAverages`), filtro
        por ação, uma linha por set com cada erro no momento em que
        aconteceu, "O que se repetiu" (o set com mais erros, a ação acima do
        costume dela, o mesmo tipo de erro duas vezes) e a lista **lance a
        lance** (`myLances`): ação, set e o marcador de ANTES do ponto, que é
        o que ela reconhece ("aquele serviço com 18–17"), lido do `replay`.
        O **ataque bloqueado** aparece à parte e diz que não é erro dela — o
        bloco delas é mérito delas. "À rede"/"fora" só existe quando o
        treinador marca o tipo de erro (hoje uns 3% dos erros), e diz-se.
      - **«A equipa»**: o resultado, de onde vieram os pontos (ataque, bloco,
        ases, erros delas) e para onde foram (pontos delas, erros nossos por
        ação), a equipa em cada ação com a mesma barra exata, side-out e
        break-point ("quando elas serviam / servíamos nós"), set a set e as
        séries. Só totais: as ações das colegas chegam sem dono.
      - O movimento é só ao abrir o jogo e ao trocar de vista
        (`gameViewAnim`, `gmSlideFrom`); o filtro dos erros não anima nada.
      - **A lista** (`gameListRow`) diz em cada linha o que ela fez e
        quantos erros, com "Novo" no último jogo dos 3 dias. Na época entrou
        **"Os meus erros por jogo"** (`errorsTrendHTML`), contra ela própria;
        o "Antes e agora" e os gráficos de evolução ficam como estavam.
      - **No «Hoje», "O teu último jogo"** (`lastGameCardHTML`) aparece nos 3
        dias a seguir a um jogo (`LAST_GAME_DAYS`) e abre-o: ninguém tem de
        saber que existe um separador «Jogos» para lá chegar. As ações da
        época só se descarregam quando há um jogo recente da equipa no
        calendário (`recentTeamGame`).
      - O que vem a seguir (os "três passos" com bolas) continua a valer para
        a época; no jogo aberto foi substituído por isto.
    - **Um jogo conta-se em três passos, e não com barras** (decidido sobre
      uma maqueta com três versões — `gameBody`, `gameHero`, `fundRow`,
      `courtCardHTML` em `portal.js`). As barras proporcionais com
      percentagens e os mapas com "Z5" não se liam aos 14 anos: o mesmo número
      aparecia três vezes, tudo tinha o mesmo peso e cada desenho precisava de
      uma nota a explicar como se lia.
      1. **A frase** num cartão escuro no topo ("Boa receção! 27 de 42 foram
         boas. Mais do que costumas.") e, no máximo, um "Para a próxima" — de
         preferência o erro que se repetiu ("2 dos teus 8 serviços foram à
         rede"), que é o que diz o que treinar.
      2. **Bolas, uma por ação**, com FORMA além da cor: verde cheia (correu
         bem, a régua de `QUALITY`), círculo vazio (continuou), quadrado
         laranja (bloqueado), vermelha com × (erro). **Uma fila nunca passa de
         10 bolas**: com 10 ações ou mais é "em cada 10", na proporção certa
         (maior resto), com os números reais escritos por baixo. A proporção
         é FIEL — um erro em 42 pode não ter bola, e o texto di-lo.
      3. **O campo desenhado** ("lado delas", rede, "o nosso lado"), sem
         números de zona: as frases dizem o sítio por palavras ("o fundo do
         campo delas, à esquerda"). Até 6 ações numa zona desenham-se as
         bolas; acima disso, a fração ("12 de 15 boas"). Serviço e Receção
         trocam-se num seletor que só re-desenha esse cartão (`wireCourts`) —
         re-desenhar o portal fechava o jogo aberto.
      A equipa vem a seguir (os parciais e a série mais difícil) e o resto —
      fundamentos com menos de 5 ações, os tipos de erro, a barra dos pontos
      da equipa — fica num "Ver mais" fechado.
    - **A época é "antes e agora"** (`seasonHero`, `seasonBallsHTML`): por
      fundamento, 10 bolas dos primeiros jogos e 10 dos últimos (até 3 de
      cada lado), sempre "em cada 10", para as duas filas se compararem à
      vista. A frase do topo é a maior melhoria (1 bola em cada 10, com 10
      ações de cada lado); sem melhoria, o fundamento em que ela mais joga,
      como facto. Com menos de 4 jogos não há antes e agora: mostra-se a
      época numa fila só. A evolução jogo a jogo foi para o "Ver mais".
    - **Mostra o que ela fez, não uma posição**: números grandes (jogos,
      pontos em campo e a QUALIDADE do fundamento em que mais mexe na bola)
      — a evolução é contra ela própria. Nenhum ranking, e só os fundamentos
      que se marcaram (`usedCols`).
    - **Qualidade e não quantidade** (`QUALITY`/`qualityOf` no motor, a régua
      única do que é "bem feito" em cada fundamento: receção/defesa/passe #
      e +, ataque que deu ponto, serviço que entrou, bloco # e +). Havia um
      gráfico dos pontos dela jogo a jogo e um "pontos teus" no topo, e a
      líbero via sempre zero, como se não tivesse jogado; um jogo de 5 sets
      parecia sempre melhor do que um de 3. Agora cada fundamento leva a
      percentagem por baixo da barra ("70% receções boas") e, no jogo, se
      ficou acima ou abaixo da média DELA nos OUTROS jogos (com setas e por
      palavras). Os fundamentos aparecem pela ordem do que ela mais faz, e a
      linha fechada de cada jogo diz "Receção 70%" e não "0 pts".
    - **Gráficos de evolução da qualidade** (`scout-charts.js`, `evoChart`):
      um gráfico por fundamento, nos últimos 10 jogos, com a média dela a
      tracejado. Um jogo com menos de 4 ações nesse fundamento fica oco e não
      puxa a linha (2 em 2 são 100% e não dizem nada). Tocar num ponto diz o
      jogo, a percentagem e EM QUANTAS ações — num telemóvel não há hover. Só
      aparecem os fundamentos com 10 ações e 3 jogos.
    - **Cada jogo abre com uma FRASE, antes de qualquer número**
      (`gameHero`): "Bom serviço! 15 de 17 serviços entraram. Mais do que
      costumas." e, se houver, "Para a próxima: …". A atleta recebia números e tinha de tirar
      sozinha a conclusão — e quem não lê gráficos não a tirava. Começa
      SEMPRE pelo que correu bem; sem com que comparar, diz onde ela mais
      jogou, sem juízo.
    - **"9 de 26 ataques deram ponto (35%)"** (`goodPhrase`): a contagem
      primeiro, a percentagem entre parênteses. "35%" sozinho lia-se como uma
      negativa da escola.
    - **"Menos do que costumas" é âmbar e sem negrito** (`compareToSelf`), a
      regra das avaliações físicas — e só aparece com 8 ações ou mais no
      fundamento (`COMPARE_MIN`): com 4, duas defesas boas davam uma seta
      vermelha.
    - **Fundamentos com menos de 5 ações vão para "Ver mais"**: quatro
      defesas não dizem nada sobre o jogo dela, e cinco filas empilhadas
      enterravam as duas que dizem.
    - **«Como ler isto»** (`helpHTML`): o que as barras, os «Erros», as
      bolas do "antes e agora" e o campo querem dizer, em palavras de quem
      tem catorze anos. Fechado por
      omissão, só com os fundamentos marcados.
    - **Uma época tem trinta jogos**: "Os meus jogos" mostra os 5 mais
      recentes, com "Mostrar os restantes N", e o resumo da época vem DEPOIS.
      Esteve ao contrário, e o jogo de sábado ficava abaixo de quatro
      gráficos e das barras da época — três ecrãs de scroll para responder à
      pergunta por que ela abriu o separador.
    - **Cada jogo é uma linha com seta (›)**, e por cima diz-se "Toca num
      jogo…": em linhas de texto soltas ninguém adivinhava que se tocava no
      jogo. O adversário vai na 1.ª linha e a data com o que ela fez e os
      erros na 2.ª — sem isso era o calendário outra vez. Com UM jogo só não
      há resumo da época: era o mesmo bloco duas vezes.
    - Carrega-se só ao abrir o separador (`loadMyScoutGames`): são as ações
      da época inteira, e o portal abre-se quase sempre para ver o treino de
      logo. Sem a migração a chamada falha e diz que ainda não há jogos.
      **Uma falha de REDE não é "não há jogos"** (`myScoutGamesFailed`): no
      pavilhão dizia que não havia estatística nenhuma e ficava assim até
      puxar para atualizar. Diz que não conseguiu e tem "Tentar de novo".
    - **O detalhe dela** (zona do serviço, zona da receção, tipo de erro) só
      existe nos jogos em que o treinador o marcou, e entra no campo e na
      frase: para onde serviu e em quantos ganhámos o ponto (só a BOA notícia
      na frase), onde recebeu (a melhor zona e, havendo 15 pontos de
      diferença, "custou mais…" em âmbar — comparada com ELA PRÓPRIA) e que
      erros foram (no "Ver mais"). Mínimo de 3 ações numa zona para a frase.
    - **A equipa, sem nomes** (`teamPatternsHTML`): a série mais difícil do
      jogo (4+ pontos seguidos, e como começou) ou, na época, quantas séries
      houve e como começou a maioria; e os erros que mais se repetiram na
      equipa por tipo. **Nunca se diz de quem foi o erro que começou uma
      série** — nem quando foi dela: lido sozinho no telemóvel, é culpa.
    - **Fica só para o treinador**, de propósito: "com e sem em campo"
      (compara colegas por definição) e o final de set disputado por atleta
      ("jogas pior quando aperta" é conversa cara a cara). A reunião de grupo
      também não chega ao portal. O nível de detalhe é o mesmo para todos os
      escalões.
    - **Ainda não chega ao portal o que depende da posição das COLEGAS**: a
      distribuição (para onde foi a bola depois do passe dela) e as rotações
      R1–R6. O servidor tira o dono às ações das outras, e sem ele não se
      sabe de que zona atacaram nem quem é a distribuidora.
  - **As estatísticas do treinador dividem-se em quatro partes** (`statsBlock`):
    **Equipa** (de onde vieram os pontos), **Por ação**, **Por atleta** e
    **Destaques**. A tabela sozinha respondia a "quem", e a pergunta que
    decide o treino de terça é "onde é que perdemos pontos?".
    - **Por ação** é a equipa inteira (`teamCounts`): uma barra por ação com
      a distribuição `# + − / =`, os erros à cabeça (número e %) e o número
      que a resume (eficácia, positiva, pontos de bloco). Os erros em "outras
      ações" (rede, invasão) dizem-se no rodapé — contam para os erros nossos
      e não são de nenhuma ação.
    - **Cada grupo da tabela leva os seus ERROS** (`Err`), a vermelho quando
      os há, e há uma linha **Equipa** no fim. O total de erros da atleta
      sozinho não dizia se foram cinco serviços na rede ou cinco receções.
      A folha A4 e o Excel levam as mesmas colunas de erro.
  - **O detalhe de um jogo abre NA LISTA, por baixo da linha do jogo**
    (`openGameId`, `fillDetail`/`paintDetail` em `views/scout.js`), e não num
    modal — a mesma forma dos "Totais por atleta" da época. Lê-se com a lista
    à vista e fecha-se no mesmo sítio onde se abriu (a linha outra vez, ou
    "Fechar"). Só um aberto de cada vez: dois detalhes inteiros seguidos são
    três ecrãs de scroll. As ações carregam-se na primeira abertura e ficam
    em memória (`detailState`) enquanto o `updated_at` do jogo não mudar, com
    o set escolhido; como a lista re-desenha a cada notificação do store, a
    descarga em curso fica em `detailLoading` para não se pedir duas vezes.
  - **Destaques por QUALIDADE, não por quantidade.** Os quadros "Pontos",
    "Ases" e "Pontos de bloco" e o "Maior impacto" (pontos − erros) só sabiam
    premiar atacantes — a líbero nunca lá aparecia. Os Destaques passam a ser
    a melhor percentagem em cada fundamento (receção e defesa positivas,
    eficácia de ataque e de serviço, passe e bloco positivos), entre quem tem
    pelo menos 5 ações nele (15 nos totais da época), com o número de ações
    entre parênteses; uma eficácia negativa não é destaque. A tabela por
    atleta ordena-se pelo número da camisola, e não por pontos.
  - **Evolução da equipa** (`teamEvoBlock`, botão no cartão da época): side-
    out, break-point, receção positiva, ataque em K1 e em K2, eficácia de
    serviço e pontos oferecidos, jogo a jogo nos últimos 12 jogos, com a
    média da época a tracejado (ponderada pelas ações, não a média das
    percentagens). É onde se vê se o que se treina à semana aparece ao
    sábado. Os mesmos gráficos do portal (`evoChart`), com mínimos por
    indicador; cada ponto diz contra quem foi, porque o adversário pesa.
  - **"Ver como a atleta vê"** (botão no detalhe de um jogo TERMINADO,
    `openAthleteView` em `views/scout.js`): o treinador escolhe uma atleta do
    plantel do jogo e vê a página que ela tem no portal, para saber o que ela
    leu antes da conversa de terça. **É a MESMA função de desenho**
    (`renderAthleteGamePreview` em `portal.js`, que guarda e repõe as
    variáveis do módulo à volta de cada desenho): uma pré-visualização escrita
    à parte divergia à primeira correção e passava a mostrar uma coisa que ela
    não vê. Os dados vão recortados como o `my_scout_games` os entrega
    (`asAthleteSees`: só ela no plantel, as ações das colegas sem dono) e são
    os jogos DELA pelo plantel copiado (`loadPlayerScoutGames`), da época do
    jogo — com que se compara o "mais do que costumas" é o mesmo que ela vê.
    O género vem da equipa do jogo. As etiquetas das barras passaram a dizer
    "1 ponto", "1 boa", "1 erro" (`nWord`): no plural, com UM, liam-se mal
    exatamente no número mais comum.
  - **Jogadoras em destaque** (`gameStandouts` em `scout-insights.js`, no topo
    do detalhe de um jogo TERMINADO): até 3 cartões, cada jogadora pelo que
    fez de melhor. Não há MVP de propósito: pôr posições diferentes numa
    escala só (pontos, ou um "valor" com pesos) põe sempre a oposta à frente
    da líbero ou o contrário. Cada uma é medida NO SEU fundamento contra a
    EQUIPA nesse jogo ("receção 76% boas · equipa 62%"), e o peso do destaque
    é a diferença vezes as ações em que assenta — quantas bolas bem jogadas a
    mais do que a equipa faria com as mesmas bolas —, somado pelos
    fundamentos em que ficou acima. Mínimos: 6 ações (4 no bloco), 10 pontos
    acima da equipa e um peso de 2; num jogo sem ninguém claramente acima o
    bloco não aparece, porque um destaque inventado tira valor aos outros. É
    do treinador e não chega ao portal (é uma escolha entre colegas).
  - **Análise do jogo** (`scout-insights.js`, no topo do detalhe de um jogo
    TERMINADO): dicas para o treinador tiradas das ações — pontos oferecidos (e em que ação), uma ação a correr mal a uma atleta,
    a rotação mais difícil em side-out e em break-point, receção → ataque,
    ataque em transição e, havendo época, o melhor jogo da época de cada
    atleta. A meio do jogo não aparece: seis rallies não chegam para dizer
    que uma rotação é difícil.
    - **Regras e não "inteligência"**: cada dica diz o número que a sustenta
      ("R3: ganhámos 6 de 14 quando o adversário servia"). Uma nota opaca não se usa
      no treino de terça; uma conta que se pode verificar, sim. E funciona
      sem rede.
    - **Cada regra tem um mínimo de ações** (e o "melhor da época" pede dois
      jogos anteriores em que a mesma medida contou): dois ataques certos em
      dois é acaso, e uma dica que se engana duas vezes deixa de ser lida.
    - **O "melhor jogo da época" mede qualidade** (receção, eficácia de ataque,
      defesa, eficácia de serviço, passe; 8 ações no mínimo) e **é contra ela
      própria**, um por atleta e no
      máximo três, e vai para o FIM da lista: é boa notícia, e o que pede
      trabalho tem de se ler primeiro. "A rever" compara com o que é normal
      NELA ("costuma ter 1,5 por jogo"), não com as colegas.
    - **Nada disto chega ao portal**: os destaques comparam colegas.
  - **Por rotação** (`rotationStats` no motor): pontos jogados e ganhos em
    cada rotação, com **side-out** (ganhar quando o adversário serve) e
    **break-point** (ganhar quando servimos) à parte — são fases diferentes
    e treinam-se à parte. Está no detalhe do jogo e nos totais da época.
    - **A rotação nomeia-se pela DISTRIBUIDORA** (R1 = distribuidora na zona
      1, a convenção de qualquer treinador), e é isso que deixa somar jogos
      com formações diferentes. O plantel copiado para o jogo não guarda
      posições, por isso lê-se da ficha (`setterFinder`, pelas palavras de
      `TACTICAL_ROLE_MATCH.distribuidora`). Sem distribuidora na ficha, ou
      fora de campo, a rotação diz quem estava a servir — e o rodapé explica
      que preenchendo a posição passa a R1–R6.
    - Rotações com menos de 6 pontos ficam a cinzento.
    - **Compara-se side-out com side-out e break-point com break-point.** A
      dica comparava o total de pontos ganhos por rotação, e isso mistura as
      duas fases: o side-out ganha-se muito mais vezes do que o break-point,
      por isso uma rotação em que calhou servirmos mais parecia "a mais
      difícil" sem jogar pior. São agora duas dicas ("Side-out mais difícil",
      "Break-point mais difícil"), cada uma com 5 rallies NESSA fase por
      rotação e 15 pontos de diferença. Na tabela, as células de side-out e
      break-point ficam a verde/vermelho quando estão 10 pontos acima/abaixo
      da média DA EQUIPA nessa fase — e não de 50%, que no break-point é uma
      fasquia que quase ninguém passa. O total da linha ficou sem cor pela
      mesma razão.
  - **Ataque por fase: K1 e K2** (`phaseStats` no motor, bloco "Ataque por
    fase" nas estatísticas): a eficácia de ataque sozinha mistura o ataque
    que sai da RECEÇÃO (K1, side-out) com o que sai de uma DEFESA ou de uma
    bola que voltou (K2, transição) — fases que se treinam à parte, e é a
    transição que decide os sets equilibrados.
    - **Não se marca nada a mais**: as ações estão gravadas por ordem, e o
      rally (as ações entre dois pontos, que o `replay` passa ao `onRally`)
      diz a fase. K1 = o PRIMEIRO ataque nosso num rally em que o adversário
      serviu; K2 = todos os outros (servimos nós, ou o 1.º ataque não acabou
      o rally). Não se lê pela defesa marcada: num scout "de receção e
      ataque" a defesa não se marca, e a transição continuava a existir.
    - **O K1 parte-se pela qualidade da receção** (a última marcada no rally
      antes do ataque): é a pergunta "o problema é a receção ou o ataque?".
      Sem receção marcada vai para "Sem receção marcada" — conta no K1, mas
      não se inventa uma qualidade.
    - Duas dicas novas na Análise do jogo, com 6 ataques por grupo no mínimo:
      **Receção → ataque** (a eficácia cai 20 pontos ou mais com receção −, ou
      fica abaixo de 15% mesmo com receção boa — aí o problema não é a
      receção) e **Ataque em transição** (K2 contra K1).
  - **Padrões do jogo** (`scout-patterns.js`, `patternsBlock` em
    `views/scout.js`, no detalhe de um jogo e nos totais da época): a tabela
    por atleta responde a "o quê" e "quanto"; a conversa com a equipa — que se
    faz em grupo, a olhar para a folha — precisa de "ONDE" e "QUANDO". "55% de
    receção" fecha a conversa; "as três séries foram na R4 e começaram numa
    receção" abre-a.
    - **Nenhum toque a mais no banco**: tudo sai da ordem das ações, do
      marcador e da rotação que o `replay` já reconstrói (passou a dar também o
      marcador ANTES do ponto, 5.º argumento do `onRally`). Por isso serve os
      jogos scoutados antes de isto existir.
    - **Sete padrões, cada um num `<details>` fechado** com o número que o
      resume no cabeçalho — abertos de uma vez eram cinco ecrãs entre a análise
      e a tabela. O que está aberto sobrevive ao re-desenho (`open` no
      `detailState`; `seasonPatOpen` na época).
    - **Séries de pontos perdidos** (3+ seguidos): como começou cada uma (o
      primeiro ponto — erro nosso em que ação, ataque bloqueado, ou mérito do
      adversário) e em que rotação. Uma série acontece TODA na mesma rotação
      (só se roda ao ganhar o side-out), por isso a rotação é "a que ficou
      presa".
    - **Final de set disputado**: alguma equipa com 20+ (10 no 5.º set) E a
      diferença em 3 ou menos — um 22-12 não tem nada em jogo. Compara com o
      resto do jogo; por atleta, cada uma contra ELA PRÓPRIA no resto do jogo,
      nunca contra as colegas.
    - **Serviço pelo efeito**: por quem SERVIU (a atleta na zona 1 quando
      servimos), em quantos rallies ganhámos o ponto, e "com a bola em jogo"
      (sem ases nem erros) — "o meu serviço dificultou a vida ao adversário?",
      que o "entrou" não responde.
    - **Receção por rotação**: a cor compara com o total DELA (15 pontos), não
      com a equipa — a mesma recetora pode estar bem em quatro rotações e
      perdida numa.
    - **Com e sem cada atleta em campo**: side-out e break-point da equipa nos
      rallies com ela e sem ela. É onde aparece o valor que nenhuma contagem
      mostra; num jogo, quem joga tudo não tem "sem ela" — fala na época.
    - **Set a set** (num jogo) e **1.º set contra o último** (na época — o 3.º
      set de um jogo de três não é o 3.º de um de cinco).
    - **Ataque por zona e distribuição, sem marcar a zona**: deduz-se da
      POSIÇÃO da ficha (`roleFinder` em `scout-insights.js`, por palavra-chave,
      "Universal" = oposta) e de onde a atleta estava em campo nesse rally: à
      frente ponta 4, central 3, oposta 2; atrás oposta 1 e ponta de pipe;
      "2.º toque" é a distribuidora. Como o passe e a receção vêm marcados
      antes, sai a DISTRIBUIÇÃO — para onde foi a bola com receção #, +, − e
      em transição. Uma ponta que ataca da 2 numa combinação conta como zona
      4: para padrões chega, e marcar a zona à mão é o que isto evita. Quem não
      tem posição na ficha fica em "?", e diz-se quantos.
    - Três dicas novas na Análise do jogo: a série mais longa (4+, e se se
      repetiram na mesma rotação), o final de set (15 pontos de diferença para
      o resto, com 10 rallies no mínimo) e a distribuição com receção − quando
      70% ou mais vai para a mesma zona.
  - **Detalhe opcional: zona e tipo de erro** (`data.extras`, `ZONE_ACTS`,
    `ERR_TYPES` e `extrasFor` no motor): cada ação pode levar a ZONA (`z`,
    1–6) e o TIPO DE ERRO (`et`). Liga-se por jogo no mesmo sítio das ações
    ("Detalhe (opcional)") e o jogo seguinte da equipa herda a escolha
    (`summary.base.extras`). **Nasce desligado**: é um toque a mais, que
    sozinho no banco não há; quem marca depois do jogo, a ver o vídeo, tem.
    - **Zona do SERVIÇO** = onde caiu no campo adversário (um serviço falhado
      não caiu em zona nenhuma: pergunta-se o tipo de erro). **Zona da
      RECEÇÃO** = onde estava a recetora. A zona do ATAQUE não se marca: sai
      da posição da ficha (ver «Padrões do jogo»).
    - **Tipos de erro por fundamento**: serviço (rede, fora, falta de pé),
      ataque (rede, fora, antena, invasão), passe (dois toques, condução,
      rede), bloco (rede, invasão), outros (rede, invasão, rotação, outro).
      Receção e defesa não têm tipo: o erro já diz que a bola caiu.
    - **Não bloqueia**: depois da ação aparece uma faixa POR CIMA dos
      botões, entre o campo e as ações, com as zonas desenhadas como se veem
      do nosso lado (no serviço, o campo adversário com a fila de trás deles
      mais longe) ou os tipos. Marcar a ação seguinte larga-a e a anterior
      fica sem detalhe, que é o mesmo que "Saltar": a ação conta na mesma
      para tudo o resto.
    - **O espaço da faixa está sempre reservado** enquanto o jogo tiver
      detalhe ligado (vazio, diz o que lá vai aparecer), com a MESMA altura
      nas três formas — vazia, zonas e tipos de erro. Esteve por baixo dos
      botões porque, por cima, aparecia e desaparecia a cada toque e
      empurrava a grelha (carregava-se no botão errado); por baixo, no
      telemóvel, era preciso deslizar a cada serviço. Com altura fixa fica à
      mão sem mexer em nada. Para caber nessa altura o texto vai à esquerda
      em linhas curtas ("Onde caiu?", a frase inteira no `title`) e os
      controlos à direita.
    - **Três quadros nos Padrões, só quando há detalhe marcado**: Serviço por
      zona (mapa com o break-point a partir de cada zona, e por servidora),
      Receção por zona (receção boa e side-out por zona; por recetora contra o
      total DELA) e Tipo de erro (barra por fundamento, e por atleta). Cada um
      diz em quantas ações assenta; os erros sem tipo contam-se à parte.
    - O Excel leva as colunas "Zona" e "Tipo de erro" na folha das Ações,
      vazias quando não se marcaram.
  - **Por equipa** (`renderClubOverview` em `views/scout.js`, terceiro modo
    do seletor, só a quem tem duas equipas ou mais): com dez escalões, a
    pergunta do coordenador é "que equipas fazem scout, e o que diz o scout de
    cada uma?". Uma linha por equipa nesta época: jogos com scout de quantos o
    calendário diz que já se jogaram (e quantos ficaram SEM), balanço, último
    scout, side-out, break-point, receção boa e pontos oferecidos. A tabela
    aparece logo e os números chegam à medida que as ações carregam (a cache
    dos totais). **Não se pintam as equipas umas contra as outras**: 45% de
    side-out nos infantis e nos séniores não querem dizer o mesmo — tocar na
    equipa abre-a com a "Evolução da equipa", que a compara com ela própria.
  - **Por posição** (`scout-positions.js` para as contas, `views/scout-positions.js`
    para o ecrã; seletor "Jogos | Por posição" no topo do Scout): as atletas
    da MESMA posição lado a lado, para quem prepara a semana com duas ou três
    distribuidoras, pontas ou recetoras. Desenhado sobre uma maqueta. Quatro
    separadores, num jogo ou na época:
    - **Distribuidoras**: para onde distribui em cada SITUAÇÃO (receção #, +,
      −, defesa boa, defesa má), se a atacante fez ponto em cada zona (contra
      a equipa nessa zona), o passe dela (#, +, −) → o que a atacante fez, e
      por rotação a zona da 1.ª bola e o side-out (contra ela própria).
    - **Atacantes** (filtro Pontas/Opostas/Centrais): ponto, defendido,
      bloqueado ou erro consoante a BOLA que recebeu (o passe), K1 ou K2, a
      zona e a distribuidora que lhe passou — cada um contra a média da equipa
      na mesma situação.
    - **Líberos e recetoras**: a receção contra a equipa, por rotação e por
      zona (contra ELA), o side-out depois da receção dela, e as defesas que
      viraram ponto nosso.
    - **Sequências**: as cadeias primeiro toque → passe → ataque mais comuns e
      como acabaram, onde a cadeia se parte (receções → jogáveis → ataque →
      ponto), a que mais custa e a que mais rende; com filtro "Com a atleta"
      (só as cadeias em que ela tocou, com quem fez cada toque).
    - **O contexto lê-se para trás no rally, sem marcar nada a mais**: a
      situação de um passe é o último primeiro-toque antes dele; a bola da
      atacante é a qualidade do passe imediatamente antes; quem passou é o
      dono desse passe. **Sem passe marcado**, a bola lê-se pela receção ou
      pela defesa e o passe conta para a distribuidora que estava em campo —
      e o cartão diz quantos foram assim, em vez de o esconder.
    - **Cada cartão abre com uma frase** (as regras com mínimos, como na
      Análise do jogo): "com receção má, 8 em cada 10 bolas vão para a zona 4
      — e a eficácia aí é 11%"; "com bola má faz ponto em 9%"; "custa-lhe a
      R4". A cor a 10 pontos de diferença só com 5 ações ou mais.
    - **É da equipa técnica e nunca chega ao portal**: compara colegas por
      definição. Sem posição na ficha não há distribuidora nem zonas — a
      página di-lo no topo.
  - **Exportação**: a folha A4 (`openSheet`, como o resumo pós-jogo; o PDF
    sai da janela de impressão) e o Excel com tudo — Jogos, Atletas (época),
    Atleta x Jogo e Ações, uma por linha — porque quem quer cruzar a época
    numa tabela dinâmica precisa das ações em bruto e não só dos totais.
- **Autoavaliação pós-jogo** (`supabase/autoavaliacao.sql`,
  `game_self_reviews`; `selfReviewHTML` em `portal.js`, `selfReviewsBlock` em
  `views/scout.js`): o Scout diz o que aconteceu, não diz como a atleta o
  viveu. Nas 12 horas a seguir a um jogo, o «Hoje» do portal abre com quatro
  perguntas — como te sentiste (5 caras, 😣 a 😄), o que correu melhor e o que
  queres melhorar (um fundamento cada) e, opcional, uma frase ao treinador.
  - **São toques e não texto**: a caminho de casa ninguém escreve um
    parágrafo. Os toques mudam o rascunho (`srDraft`) sem re-desenhar o
    portal; respondido, o cartão encolhe para a confirmação com "Mudar" (é
    dela até a janela fechar) e desaparece sozinho quando fecha.
  - **A janela é do servidor** (`self_review_opens`): abre quando o jogo acaba
    (hora de fim; sem ela, 2 horas depois do início; sem hora, às 20h) e fecha
    12 horas depois. `selfReviewWindow` em `compute.js` é o espelho, só para
    não desenhar um cartão que já não aceita resposta. Passada a janela já não
    é uma autoavaliação, é uma reconstrução.
  - **Responde quem foi convocada**; sem convocatória, o plantel
    (`self_review_roster`). Perguntar a quem não foi ao jogo é dizer-lhe que
    ninguém reparou.
  - **Escreve-se só pela RPC** `submit_self_review` (`security definer`,
    `org_id` à mão). Lê a própria, o coordenador e o treinador das equipas que
    treina — a direção fica de fora: é uma conversa entre a atleta e quem a
    treina.
  - **O aviso sai UMA vez por jogo**, pelo pg_cron (`send_self_review_prompts`,
    a cada 15 min, com `self_review_prompts` a guardar os jogos já avisados), e
    só nas 3 horas a seguir a abrir: um jogo de antes disto não manda avisos
    fora de horas. **A frase ao treinador avisa-o** (é uma mensagem para ele);
    as caras e os fundamentos não — vinte notificações por jogo ensinavam-no a
    ignorar o sino.
  - **O treinador lê-as no detalhe do jogo do Scout**, ao lado do que o Scout
    mediu nesse fundamento ("A melhorar: Receção (scout: 8 de 10 receções
    boas)") — é aí que está a conversa. Só com 3 ações ou mais; quem se sentiu
    mal (😣/🙁) leva a barra âmbar. "N de M responderam" e se a janela ainda
    está aberta.
  - Sem a migração nada disto aparece (`state.selfReviewsReady`, falso quando
    a tabela não existe) — a linha do `birthDateReady()`.
- **Biblioteca de exercícios** (`supabase/exercicios.sql`, `views/exercicios.js`):
  o plano de treino escrevia-se de raiz todas as semanas. A biblioteca guarda
  cada exercício UMA vez e o plano passa a ser uma escolha ("Da biblioteca" no
  modal do plano; "Guardar" num bloco escrito à mão põe-no lá).
  - **É do CLUBE, não de cada treinador.** O exercício que o treinador de
    séniores afinou serve aos juvenis, e um clube que muda de equipa técnica não
    perde o trabalho de anos. `created_by` diz a quem perguntar; editar é de
    todos (RLS `ex_write`: coordenador + treinador, sem recorte por equipa —
    um exercício não pertence a um escalão).
  - **Copia-se para o plano, não se referencia.** Os campos são copiados para
    `training_plan_items`; guarda-se `exercise_id` só para saber o que se usa
    mesmo. Um treino que já aconteceu é um registo histórico: se apontasse para
    a biblioteca, editar o exercício amanhã reescrevia o que se treinou no mês
    passado.
  - **Filtra-se por número de atletas** (`min_players`/`max_players`): a
    pergunta real não é "que exercícios de receção tenho?", é "quais funcionam
    com os 9 que apareceram hoje?". Sem mínimo/máximo declarado, serve sempre —
    não se esconde um exercício por falta de dados. O seletor abre já com o
    tamanho do plantel preenchido.
  - O atleta não lê a biblioteca: é material de trabalho do treinador.
- **Copiar o plano de outro treino** (`plansToCopy`/`copyPlanInto` em
  `training-plan.js`, botão "Copiar de outro treino" num plano ainda sem
  blocos): o treino de quinta é quase sempre o de terça com dois exercícios
  trocados, e montá-lo de raiz era o que deixava o plano por escrever. Os
  candidatos são os treinos da MESMA equipa com blocos, os anteriores
  primeiro. É uma CÓPIA (a regra da biblioteca): editar a cópia não reescreve
  o original. O cabeçalho só se preenche onde está vazio, e copiam-se só as
  colunas que a linha tem, para não partir num clube com migrações por
  correr.
- **Ligações no plano de treino** (`supabase/plano-links.sql`): nem todo o
  trabalho do treinador nasce aqui. O plano é muitas vezes montado noutra app
  (um quadro tático, uma folha partilhada) e o exercício tem um vídeo. Sem
  sítio para o endereço, ou se copiava tudo à mão para dentro da Rumia, ou o
  plano ficava vazio e o treino real vivia noutro lado — que é a forma mais
  rápida de a app deixar de dizer a verdade sobre o que se treinou.
  - **São duas ligações e não uma**: `training_plans.link_url` é a SESSÃO
    inteira feita noutra app; `training_plan_items.link_url` é o vídeo de UM
    exercício. Uma só obrigava a escolher entre as duas, e são coisas
    diferentes. `exercises.link_url` acompanha, pela mesma razão dos restantes
    campos da biblioteca: puxar da biblioteca é uma cópia direta, e sem a
    coluna o vídeo perdia-se a cada cópia.
  - **O href só se constrói se o endereço for mesmo http(s)** (`safeUrl` em
    `ui.js`, que também assume `https://` a quem escreve só o domínio): um
    `javascript:` colado num campo de texto corria no primeiro clique de quem
    abrisse o plano. A validação é na app e não num CHECK na base de dados —
    o CHECK recusava a gravação inteira em vez de simplesmente não desenhar o
    link, e o treinador ficava sem perceber porquê.

- **Painel do treinador** (`renderTreinadorPainel` em `painel.js`): o painel
  genérico é o resumo do CLUBE (angariado, quotas, inventário) — para quem
  treina, isso é informação de outra pessoa. O do treinador responde por ordem
  a: o que tenho hoje, o que ficou por fechar, o que tenho de preparar. Tudo
  recortado às suas equipas (`myTeams`/`isMyEvent` em `compute.js`, que também
  passaram a recortar `attendanceStats`/`attendanceTrend`/`trainingsToMark`).
  - **Duas listas de treinos saíram do painel**: o cartão "Presenças por
    marcar" (com as sessões atrasadas e o fechar em lote) e o "Treinos por
    preparar". Eram duas listas longas, uma por cima da outra, com o mesmo
    desenho e os mesmos botões — e entre as duas empurravam para fora do ecrã
    o que este painel tem de dizer primeiro: o que há hoje e quem avisou que
    não vem. Cada uma delas tem o seu ecrã, e é lá que o trabalho se faz: as
    presenças na secção Presenças (onde está o plantel), o plano no Calendário
    ou no próprio evento de hoje, que continua a ter o botão "Plano".
    - **A faixa também não as conta.** Um número sozinho não é trabalho: "9
      treinos por fechar" não diz QUAIS, e obriga na mesma a abrir a secção.
      Pela mesma razão `buildActions()` continua sem `includePresencas` no
      painel do treinador — essa linha-resumo é supervisão, e é do
      coordenador.
    - O `closeAttendanceSession`/`closeAttendanceSessions` do `store.js`
      continuam a existir e a ser usados pela secção Presenças; o que saiu foi
      o atalho no painel.
  - Ficam dois blocos que existiam mas estavam a três cliques: **jogos por
    registar** resultado e quem **não está a 100%** (disponibilidade, sem
    detalhe clínico).
  - **Na linha de HOJE os botões (Plano, Marcar) descem para baixo**
    (`.mark-item--today`, `.mark-item__actions`): ao lado do texto, numa
    coluna estreita, comiam a largura toda e a equipa e o pavilhão partiam-se
    letra a letra — ou, no telemóvel, ficavam escondidos debaixo deles.
  - **Quem não vem HOJE é o aviso principal** (`absenceAlert`), no topo e
    ACIMA da faixa de números: é a única coisa deste ecrã que muda o que o
    treinador vai fazer daqui a duas horas, e a faixa responde a "como vai a
    época" — ler isso antes de saber que faltam três ao treino de logo é a
    ordem ao contrário. Numa linha pequena, numa coluna lateral a três
    cartões de distância, a falta da Rita lia-se depois de ele já ter saído
    de casa com o treino montado para vinte. Cada linha é um evento (podem
    ser dois treinos no mesmo dia), com o nome INTEIRO e o motivo de cada
    uma — aqui há espaço para os dizer — e leva às Presenças desse evento.
    - **É só de hoje**, e por isso o cartão desaparece quase sempre: um aviso
      permanente com a semana toda deixa de ser lido ao terceiro dia. O que é
      de sábado continua na linha do evento em "Próximos eventos", que é onde
      se prepara o sábado.
    - **A barra é `--danger` e o fundo é o do cartão**: uma falta ao treino de
      logo já não se recupera (a de sábado ainda sim, e essa fica em `--warn`
      na linha da agenda), mas um bloco inteiro em vermelho ao cimo de todos
      os dias deixa de se ler.
    - **O evento de hoje não repete o aviso** na agenda: desenhá-lo nos dois
      sítios dizia ao treinador que tinha o dobro das faltas.
  - **Nos eventos FUTUROS o aviso é uma linha** (`absenceLine`,
    sobre `eventResponseSummary`). A resposta do atleta já existia e já chegava
    por notificação — mas uma notificação lê-se uma vez, de passagem, e no dia
    do treino a pergunta "afinal quem falta hoje?" só tinha resposta na secção
    Presenças: o treinador tinha o aviso e não tinha a lista. Entram só os
    "não vou" (o "vou" é o esperado e não muda nada ao treino; quem nem
    respondeu é ruído num plantel de vinte) e a linha leva às Presenças com o
    evento **já escolhido**. Com uma ausência só vai o MOTIVO, que é o que
    evita a mensagem de telemóvel a perguntar porquê.
    - **Só no painel do treinador** (`upcomingList(…, { absences: true })`):
      é a mesma regra do `event_response_audience` — quem vai ao treino de
      sexta é trabalho de quem o dá, e ao coordenador com dez escalões seria
      uma linha de nomes por evento sobre treinos a que não vai.
- **O Painel diz o que fazer, não tudo o que existe.** Tinha nove cartões de
  números e três caixas separadas a responder à mesma pergunta ("A precisar da
  tua atenção", "Documentos a expirar", "Presenças por marcar") — e o trabalho
  ficava DEPOIS dos números, que é ao contrário da razão por que se abre um
  painel. Havia ainda repetições a sério: "Angariado" aparecia no cartão e
  outra vez no cartão "Meta de patrocínios"; o equipamento em mau estado
  contava-se no cartão e no aviso; e o treino das 19h aparecia em "Hoje" e
  três blocos abaixo em "Próximos eventos", porque `upcomingEvents()` filtra
  por `>= agora` e não exclui hoje.
  - **Cada pendência declara um DEGRAU** (`urgency`: `agora` · `semana` ·
    `depois`) e uma **família** (`family`). Uma lista onde "a Rita deixou de
    aparecer aos treinos" pesa o mesmo que "faltam 3 datas de nascimento" não
    ordena nada — e uma é uma atleta a desistir do clube. As três caixas
    fundiram-se numa (`workCard`), com os degraus como subtítulos.
  - **Uma família com 3 ou mais itens colapsa numa linha** com os nomes no
    subtítulo (`collapseFamilies`): três objetivos + três gaps + três quedas +
    cinco aniversários davam DEZANOVE linhas, e uma lista de dezanove atenções
    não é uma lista de atenção. O painel é o ponteiro; a secção é o detalhe. O
    degrau do grupo é o do item mais urgente — um documento caducado no meio
    de quatro a expirar não pode descer para "esta semana".
  - **A ordem depende do dia.** Um só interruptor — há alguma coisa no degrau
    `agora`? — decide se a lista de trabalho vem ANTES ou DEPOIS dos números, e
    muda a frase do cabeçalho (`heroLine`). Um painel fixo serve mal os dois
    dias que existem: no dia do documento caducado, nove números à frente são
    nove linhas entre o coordenador e o problema; no dia calmo, uma caixa de
    "atenção" no topo é ruído.
  - **Os números são uma FAIXA e não cartões** (`statStrip`, `.stat-strip`):
    nove cartões com ícone de 42px e duas linhas de texto enchiam o ecrã de um
    telemóvel antes de se chegar ao que há para fazer. A pergunta "como vai o
    clube?" lê-se de relance. Saíram `treinadores` e `em_contacto` (números
    estáticos meses a fio — o argumento que já tinha matado o cartão "Equipas")
    e `equipamentos` (repetia no subtítulo o aviso que já está na lista). O
    cartão "Meta de patrocínios" desapareceu: a percentagem passou para o
    subtítulo do "Angariado", que era a única coisa que a barra dizia a mais.
  - **Os aniversários saíram da lista de trabalho para o cabeçalho**
    (`birthdayLine`): dar os parabéns não é uma pendência, e cinco linhas de
    bolos empurravam para fora do ecrã o atleta que está a desistir. Continua a
    chegar a tempo, que é a única coisa que um aniversário precisa de fazer. As
    **datas por preencher** ficam na lista, no degrau `depois` — isso É
    trabalho: sem a data não há aniversário nenhum.
    - **A linha abre um cartão** (`views/parabens.js`, `openBirthdayCard`) e já
      não os Plantéis: dizia o primeiro nome e o dia, e era aí que acabava —
      felicitar alguém eram cinco passos noutros ecrãs (abrir os Plantéis,
      encontrar a ficha entre vinte, copiar o contacto do encarregado, mudar
      para o telemóvel, escrever do zero). Cinco passos para um gesto de trinta
      segundos é um gesto que se deixa de fazer. O cartão tem o que o decide: o
      nome INTEIRO (no cabeçalho vai só o primeiro, e num clube há duas
      Marias), o escalão e o **contacto da família** (`guardian_contact`, o
      mesmo canal dos convites ao portal e da confirmação de tamanhos). Com
      mais do que um aniversário escolhe-se o nome no topo — o cabeçalho mostra
      três, e abrir só o primeiro mandava procurar os outros aos Plantéis.
    - **A linha não pede `canAccess('planteis')`**: está em todos os painéis,
      o da fisio e o do preparador incluídos. Onde a data está GUARDADA (os
      Plantéis) não decide quem pode dar os parabéns, e a entrada do catálogo
      de avisos (`aniversarios`) deixou de exigir a secção pela mesma razão.
    - **A mensagem é só do COORDENADOR** (`birthday-message.js`): não é uma
      permissão de dados — é sobre quem fala em nome do clube. Uma mensagem
      assinada pelo clube, mandada por três pessoas ao mesmo encarregado,
      deixa de ser uma mensagem do clube.
    - **O contacto segue a FICHA, não o aniversário**: ver que hoje é o dia da
      Carolina e ter o telefone da mãe dela são duas coisas. O contacto já
      vive na ficha, com a permissão da ficha, e esta linha não pode ser a
      porta lateral que o entrega a quem não a pode abrir — mostra-se (com o
      "Ver ficha") a quem já chega lá pelos Plantéis, pela Fisioterapia ou
      pela Prep. física; aos outros fica o aniversário e mais nada.
    - **Vai para a FAMÍLIA e agradece-lhe**: nos escalões de formação quem tem
      telemóvel é o encarregado de educação, e metade do que ali se diz é para
      ele. O texto constrói-se a cada escolha — o "hoje / amanhã / no próximo
      dia 24" é do atleta escolhido, e reaproveitar o do anterior mandava à
      família de uma a data da outra. Nada é enviado pelas costas de ninguém: o
      botão abre o WhatsApp ou o email (`contactChannel`/`sendVia`, os mesmos
      dos convites) com o texto escrito, e sem contacto na ficha fica só o
      copiar.
  - **Duas colunas no ecrã grande** (`.panel-grid`): `.content__inner` não tem
    `max-width`, por isso tudo vivia numa coluna só esticada a 1800px — a linha
    "18:30–20:30 · Cadetes F · Pavilhão…" tinha 1500px de vazio à direita e o
    trabalho começava abaixo da dobra. O trabalho fica na coluna larga; a
    agenda e os próximos eventos na estreita (360px). A **faixa de números fica
    a toda a largura, ACIMA da grelha**: espremida em 360px deixava de ser uma
    faixa (virava um bloco de 2×3) e desequilibrava as colunas.
    - **A faixa vem sempre primeiro.** Chegou a descer para o fim nos dias com
      trabalho urgente, pela regra de que a lista vem à frente de tudo — mas
      com duas colunas a lista JÁ está no topo, à esquerda: o que a faixa lá
      em baixo fazia era obrigar a deslizar a página inteira para ver seis
      números que cabem numa linha. A regra continua a valer; o que mudou foi
      que as colunas a satisfazem sem empurrar mais nada para baixo.
    - O que ainda depende do dia é **só o telemóvel**, onde as colunas
      empilham: `--calm` manda a coluna lateral (a agenda) para cima da lista
      quando não há nada urgente.
    - **Sem nada na coluna larga** (dia calmo, ou a direção, que quase nunca
      tem pendências) a grelha ganha `panel-grid--solo` (posto no
      `wireWorkCard`) e a agenda ocupa a largura toda, com os cartões lado a
      lado: ficava espremida em 360px, com "Iniciadas F · Pa…" cortado, ao
      lado de mil píxeis em branco.
    - **Nos "Próximos eventos" a data só aparece no primeiro evento de cada
      dia**: cinco quadrados "19 NOV" seguidos liam-se como cinco dias.
  - **Só o degrau "Agora" nasce aberto.** "Esta semana" e "Quando puderes" são
    `<details>` com a contagem no resumo — a convenção dos Utilizadores e dos
    convites. Com os três abertos, este cartão era o bloco mais alto do ecrã e
    empurrava para fora os números e os eventos de hoje. Fechado custa uma
    linha e continua a dizer quantas coisas lá estão, que é a parte que não se
    pode esconder.
  - **O subtítulo de uma pendência só existe quando traz DADO.** Metade deles
    dizia o procedimento — "Aprovar, entregar ou recusar — abrir Equipamentos"
    — que quem lê o painel já sabe: era uma linha inteira por pendência a dizer
    nada. Compare-se com "Erica Teixeira, Joana Rodrigues, …", que diz QUEM.
    Sem subtítulo a pendência ocupa uma linha (`.alert-item--slim`).
  - **Uma pendência leva ao SÍTIO dela, não à secção** (`actionTarget` +
    `wireWorkTargets`). Uma lista de trabalho onde se clica e se aterra numa
    secção genérica devolve a quem lê o trabalho que o painel tinha acabado de
    fazer: o painel já sabe que é a Rita e que é o treino de há três semanas, e
    mandava procurar os dois à mão. A ordem de precisão é: a lista do grupo, a
    ficha do atleta, o evento concreto, a secção. As quedas de comparência e o
    "treina muito, joga pouco" abrem a FICHA (é lá que estão os números que os
    explicam) e as presenças por marcar escolhem o treino mais ANTIGO
    (`setSelectedEvent`) antes de navegar — abrir a secção no evento mais perto
    de hoje deixava onde estava exatamente o que deu origem ao aviso.
  - **A linha de grupo abre a LISTA dos N** (`openWorkGroup`), e não a secção.
    O colapso por família resolveu a altura do cartão e criou outro problema: a
    linha diz "7 documentos por renovar" e o detalhe — quais — só existia na
    secção. O diálogo mostra as sete pendências com o destino de cada uma; os
    itens vivem em `workGroups` (um `Map` do módulo, reescrito a cada
    `collapseFamilies`) e não num atributo do DOM, porque são objetos e o HTML
    escreve-se antes de se ligarem os eventos. É `wireDialog` e não `openModal`
    (corpo livre, não campos), e escolher uma linha FECHA-O: o que vem a seguir
    é outra ficha ou outra secção.
  - **Contar não é listar.** "12 fichas por completar" e "12 atletas sem data de
    nascimento" eram contadores com quatro nomes no subtítulo e "e mais 9" — e
    os nove eram o trabalho. Passaram a ser uma linha por atleta com família
    própria (`fichas`, `sem_data`): no painel continuam a ocupar uma linha, mas
    agora ela abre a lista, e cada ficha diz O QUE lhe falta, que é o que
    decide o telefonema.
  - **Um evento não repete o nome do seu tipo.** O crachá dizia "Treino" e o
    título ao lado dizia "Treino", em todas as linhas de todos os dias: o
    título só entra quando é diferente do rótulo do tipo. E a linha é UMA —
    hora, crachá e o resto por pontos (`.today-item--slim`); em duas, três
    treinos custavam 250px para dizer três horas e três equipas. A mesma regra
    vale nos "Próximos eventos".
  - **O local comum sai das linhas para o cabeçalho** (`sharedLocation`): três
    treinos seguidos no mesmo pavilhão repetiam "Pavilhão Escola Secundária da
    Senhora da Hora" três vezes, e numa coluna estreita era esse nome que
    empurrava a equipa para fora da linha ("Cadetes F · P…"). Só sai quando
    TODOS os eventos têm local e é o mesmo — com um evento sem local, pôr o dos
    outros no cabeçalho dizia dele uma coisa que não se sabe.
  - **O cabeçalho não repete os cartões que vêm a seguir.** Dizia "3 coisas
    precisam de ti agora · 3 eventos hoje" e logo abaixo vinham os 3 eventos e
    as 3 coisas — cem píxeis de repetição, escritos na mesma alteração que foi
    tirar a repetição do painel. No telemóvel a saudação ainda enchia duas
    linhas em maiúsculas de 1.75rem; abaixo dos 700px encolhe.
  - **Os painéis de área (fisio e preparador) ganharam trabalho, não só
    corte.** Tinham três números e duas listas, e os números eram a CONTAGEM
    das listas desenhadas logo por baixo ("Próximos: 5" por cima da lista dos
    5) ou pura vaidade ("247 avaliações registadas no total" — só sobe, nunca
    desce, e não distingue o clube que mede toda a gente do que mediu vinte
    atletas há três épocas). Nenhum dos dois dizia UMA coisa que estivesse por
    fazer, e tudo o que agora dizem já estava na base de dados:
    - **Fisioterapia** (`buildFisioActions`): atendimento que já passou e
      continua "agendado" (o equivalente clínico das presenças por marcar — o
      que se perde não é a linha, é a estatística), previsão de retorno já
      passada sem alta dada, episódio em curso sem previsão nenhuma, e o
      **conflito com treino/jogo** — que `appointmentConflicts()` já sabia
      calcular mas só mostrava a quem ESTIVESSE a marcar o atendimento: um
      conflito criado na segunda descobria-se na quinta, no balneário. Os
      números passaram a ser o tempo médio até à alta e as recidivas, que são
      o que se pergunta a um departamento clínico.
    - **Preparação física** (`buildPrepActions`): atletas sem perfil (sem
      altura nem peso não há IMC nem nada), nunca avaliados, e sem avaliação
      há mais de `STALE_TEST_DAYS`. O indicador passou de "quantas medições
      existem" para **"quantos atletas estão medidos"** (`avaliados/total`),
      que é a mesma informação virada para o lado do trabalho.
    - **Nada no preparador é "agora"**, de propósito: medir um atleta é
      trabalho de semanas e não de horas, por isso a faixa vem sempre à frente
      nesse painel. Inventar urgência onde não há é a forma mais rápida de o
      degrau "Agora" deixar de ser lido.
  - **No painel do treinador** não há presenças por marcar de todo — nem o
    cartão, nem o número da faixa, nem a linha-resumo
    (`buildActions({ includePresencas })` é só do **coordenador**, para quem
    isto é supervisão e o que interessa é se está a acumular). Ver «Painel do
    treinador».
- **O coordenador vê o clube POR EQUIPA** (`teamsCard` em `painel.js`,
  `teamsOverview` em `compute.js`): a faixa de números é do clube inteiro, e a
  média de dez escalões esconde exatamente o escalão que está a correr mal — o
  argumento das quedas individuais de comparência, um nível acima. Uma linha
  por equipa com a comparência dos últimos 30 dias (e a seta da variação
  contra os 30 anteriores, só com dados dos dois lados), treinos por fechar,
  jogos sem resultado, balanço e quem não está a 100%. A equipa que precisa
  de atenção (comparência a cair 10 pontos ou abaixo de 50%, registo por
  fazer) leva uma barra à esquerda e não a linha pintada. Fica DEPOIS da
  lista de trabalho — é a leitura que faz encontrar o trabalho que nenhum
  aviso apanhou — e só com duas equipas ou mais.
  - **Os jogos entram na supervisão, como as presenças por marcar**
    (`includePresencas`, só coordenador): jogo nas próximas 72h sem ninguém
    convocado (`gamesWithoutSquad`; a 48h sobe a `agora`) e jogo do último mês
    sem resultado (abre o registo do resultado, `data-work-result`). O
    resultado só conta 30 dias para trás porque um clube que nunca regista
    resultados teria ali a época inteira para sempre; os antigos continuam
    contados no cartão "Por equipa". Avisos `convocatorias` e `resultados`.
  - **No telemóvel o cartão não é uma tabela**: empilhada, dava cinco linhas
    por equipa, quase todas "—". Passa a uma linha por equipa (nome, balanço,
    comparência) com crachás SÓ para o que pede alguma coisa (`.team-ov__list`).
- **O que chega de fora entra na lista de trabalho** (`painel.js`): os pedidos
  de inscrição do site (`prospects` com `source='site'` ainda em `observado`)
  e as encomendas da loja por tratar (`site_orders` em `nova`) chegavam só por
  notificação, e uma notificação lê-se uma vez — do outro lado está uma
  família à espera. Um por linha, com a família `inscricoes_site`/`loja`;
  passados 3 dias sobem a `agora`. Saem sozinhos quando se responde (mudar o
  estado do prospeto, tratar a encomenda).
  - As encomendas da loja **não vão no `loadAll`**: `loadOpenSiteOrders` traz
    só as `nova`, uma vez por sessão e só com o site publicado, para o mesmo
    `state.siteOrders` — o ecrã do site continua a fazer a sua carga inteira.
- **As Encomendas de equipamento também** (`ordersPending` em `compute.js`):
  quanto falta cobrar (`encomendas_pagar`, "Esta semana", com os artigos sem
  preço ditos à parte) e quantas famílias ainda não confirmaram os dados
  (`encomendas_confirmar`, "Quando puderes"). Uma linha cada e não uma por
  atleta — o trabalho faz-se nas Encomendas, e a linha abre-as já no filtro
  certo (`setEncomendasFilter`). Os separadores que uma linha escolhe antes de
  navegar vivem num sítio só (`openTargetTabs`): o painel e o diálogo de grupo
  tinham cada um a sua cópia.
- **O fim da demonstração avisa antes de fechar a porta** (`buildActions`):
  com o clube em `trial` e `trial_ends_at` a 7 dias ou menos, o coordenador
  vê-o na lista de trabalho (a 3 dias sobe a `agora`), com o mesmo contacto
  do ecrã de bloqueio (`subscriptionContactHref`, num sítio só). Não está no
  catálogo de avisos: não é uma preferência, é o dia em que a app deixa de
  abrir para toda a gente. Um destino fora da app é um `href` na pendência
  (`data-work-href`).
- **Os números da faixa dizem para onde vão**: "Em dívida" compara com a
  dívida de há 30 dias (`quotasOwedAt`, reconstruída das próprias quotas —
  as que já existiam e ainda não estavam pagas; uma quota paga sem `pago_em`
  conta como paga antes, e sem quotas dessa altura não há comparação) e o
  "Balanço" junta à taxa da época a forma dos últimos jogos. O "Angariado"
  continua sem ritmo: os patrocínios não guardam QUANDO foram confirmados, e
  um ritmo inventado é pior do que nenhum.
- **"Próximos 7 dias" substituiu os "Próximos eventos" no painel do clube**
  (`weekCard`): cinco eventos davam para uma tarde de treinos de três escalões
  e não diziam nada a quem gere dez — os treinos são dos treinadores. Ficam os
  JOGOS e os eventos do clube, cada jogo com o que falta prepará-lo ("Sem
  convocatória", que abre a convocatória; "Sem local") ou o número que o
  confirma ("12 convocadas"), e a linha abre o jogo na secção Jogos
  (`openGame`). Hoje não entra (está no "Hoje"); sem jogos na semana diz-se
  qual é o próximo, para uma pausa não se confundir com um calendário por
  lançar. Não se chama "Esta semana" porque é o nome de um degrau da lista ao
  lado.
- **Painel personalizável** (`supabase/painel-avisos.sql`): dois catálogos em
  `painel.js` — `METRIC_CATALOG` (os cartões de números) e `ALERT_CATALOG` (a
  lista "A precisar da tua atenção"). Cada entrada declara quem a **pode** ver
  (`can`). A permissão manda; a preferência só escolhe dentro do que já era
  permitido.
  - Guardam-se os **escondidos** (`profiles.hidden_alerts` /
    `profiles.hidden_metrics`) e não os visíveis: assim uma entrada nova aparece
    a toda a gente por omissão, em vez de ficar invisível a quem já tinha
    preferências gravadas.
  - Escreve-se pela RPC `set_painel_prefs`, **nunca** por update direto:
    `profiles` só é editável pelo coordenador, e abrir a auto-edição deixaria
    qualquer utilizador mudar o seu próprio `role`. A função toca só nessas
    colunas e só na linha de quem chama. (`set_hidden_alerts` mantém-se como
    invólucro, por compatibilidade.)
  - O botão ("Personalizar") está no **cabeçalho** do Painel e não no cartão dos
    avisos: quem escondesse tudo ficaria sem forma de voltar atrás.
  - **Cartões**: `clubRecord()` dá o balanço competitivo (V–D, taxa, forma
    recente) e `attendanceTrend()` dá a variação da comparência a 30 dias — um
    número sem direção é trivia, e o cartão passa a âmbar quando a queda excede
    10 pontos. Não há cartão de "Equipas": repetia o que já estava na legenda
    de "Atletas".
- **Treina muito, joga pouco** (`trainingVsPlayingGaps`): cruza a comparência
  nos treinos com a participação em jogo e assinala no Painel quem vai a tudo e
  quase não joga — dos sinais mais precoces de desistência na formação, e
  invisível se se olhar para os dois números em separado. Limiares configuráveis nas
  Definições (por omissão >=80% de presenças, <=25% de participação, mínimo 5
  treinos e 3 jogos, e as Definições recusam presenças <= participação, que
  inverteria o sentido do aviso): uma lista que assinala meio plantel deixa de
  ser lida. **Não é um
  juízo sobre o treinador** — é obrigar a que seja decisão consciente em vez de
  uma coisa que simplesmente acontece.
- **Presenças: quem apareceu, treino a treino** (`presencas.js`). Só
  treinos — a musculação deixou de ter presenças e os **jogos saíram daqui**: a convocatória é um passo
  do jogo e abre-se como diálogo da secção Jogos (`openSquadModal` em
  `convocatoria.js`, também usado pelo Painel). No mesmo seletor, um jogo de
  sábado vivia entre vinte treinos e o ecrã mudava de forma conforme a linha.
  - **A separação também é de números**: `attendanceStats` conta TODAS as
    presenças que existirem, e marcar presenças em jogos misturaria
    comparência ao treino com participação em jogo — os dois números que o
    `trainingVsPlayingGaps` cruza precisamente por serem diferentes. Quem jogou
    mede-se em pontos, no registo do resultado.
  - **A sessão fecha-se sozinha** (`supabase/fecho-presencas.sql`,
    `auto_close_attendance_sessions`, pg_cron diário): ao fim de
    `settings.attendance_auto_close_days` (3) dias, quem ficou sem registo passa
    a `falta` — o que o botão "Fechar já" faz à mão, e de que ninguém se
    lembrava treino a treino.
    - **Só fecha a que tem PELO MENOS UM registo.** Um treino sem registo
      nenhum é um treino que ninguém marcou, não um a que ninguém foi:
      fechá-lo dava falta ao plantel inteiro e estragava a comparência, as
      quedas individuais e o "treina muito, joga pouco". Esse fica "por
      fechar" e diz porquê.
    - **Fechar não bloqueia**: uma falta continua a poder passar a justificada.
      O fecho preenche os buracos, não decide por cima de ninguém.
    - Corre com a chave de serviço, por isso escreve o `org_id` à mão.
    - A app só promete o fecho ("Fecha automaticamente a 29 out") depois da
      migração — é a coluna em `settings` que lho diz, a linha do
      `'qr_checkin_enabled' in state.settings`.
  - **"Por fechar" no topo**: as sessões que já acabaram (`eventEnded`) com
    registos em falta, cada uma a um clique, com "12/18" e quando fecha. O
    seletor ordena-se pela distância a hoje (`Hoje` · `Próximos` ·
    `Anteriores`) e cada sessão já começada leva a mesma contagem.
  - **"Todos presentes"** marca presente quem ainda não tem registo — numa
    escrita só, sem pisar o que já estava marcado (`markAllPresent`,
    `ignoreDuplicates`) — e **salta quem avisou que não vinha**: marcar
    presente a quem disse que faltava é o engano que depois ninguém repara.
  - **"Justificar com o aviso"** na linha de quem respondeu "não vou": a
    justificação leva o motivo que o atleta deu. Um aviso continua a não ser
    uma justificação por si só (decide quem treina) — o botão só poupa
    voltar a escrever o que já lá está.
  - **O treinador vê só as SUAS equipas** (`isMyEvent`/`myTeams`), no seletor
    e nas Estatísticas.
  - **Os treinos de hoje são botões** por cima do seletor (`todayChipsHTML`),
    e o seletor só leva os próximos 14 dias: com a época toda lançada no
    calendário eram centenas de treinos futuros entre o hoje e o ontem. Os
    totais da sessão são uma linha de crachás por baixo da barra
    (`tallyHTML`), e não quatro cartões a empurrar a lista para baixo.
  - **Quem só lê (direção, leitura) vê o estado na mesma linha do nome**: o
    crachá ficava empilhado por baixo, como se fossem os quatro botões, e cada
    atleta ocupava um cartão de 150px para dizer "—".
  - **O "Marcar" do Painel é o mesmo ecrã em diálogo** (`openQuickAttendance`):
    é o caminho de todos os dias do treinador e tinha só os quatro botões por
    atleta e o `prompt()` do browser. Passou a ter a contagem, "Todos
    presentes" (que salta quem avisou), o aviso e o "Justificar com o aviso"
    na linha, e o atraso/justificação escritos na própria linha — as mesmas
    funções do ecrã inteiro (`playerRow`, `handleStatusClick`). Marca-se por
    EXCEÇÃO: todos presentes e depois só quem faltou. Subscreve o store
    enquanto está aberto, para se re-desenhar a cada gravação.
    No telemóvel cada linha é o nome e os quatro botões (sem posição e ano,
    que estão na ficha): cabiam dois atletas e meio por ecrã.
  - **"Por equipa" nas Estatísticas** (`teamsOverviewHTML`, com duas equipas
    ou mais): a comparência dos últimos 30 dias e os treinos por fechar de
    cada escalão lado a lado. Responder a "como está cada equipa?" escolhendo
    uma a uma no seletor eram dez trocas; os 30 dias e não a época, porque com
    a época um escalão que deixou de aparecer em outubro continua com 85%.
  - **As estatísticas veem-se por época E por mês** (`monthBarHTML`): a taxa da
    época é a média de oito meses e esconde precisamente o que há para
    explicar. E dizem quantos treinos ainda não têm NENHUM registo: esses não
    entram na taxa, e uma taxa de 95% com metade dos treinos por marcar lê-se
    como um plantel exemplar. O nome do atleta abre a ficha.
  - **No telemóvel a tabela das Estatísticas não empilha como as outras**
    (`stat-table--pres`, `no-stack`): com `table--stack` cada atleta era um
    cartão de oito linhas, e 22 atletas davam 6 580 px — dez ecrãs de scroll,
    uma lista que parecia não ter fim. Passa a duas linhas por atleta (número,
    nome e comparência; e as contagens numa fila com etiquetas curtas).

- **Portal do atleta** (`portal.js`): é o único ecrã da Rumia cujo utilizador
  não é do clube a trabalhar — é uma atleta, no telemóvel, trinta segundos.
  Estava desenhado como uma página de gestão: nove secções empilhadas, todas
  com o mesmo peso, cinco ou seis ecrãs de scroll. A estrutura responde agora
  às três perguntas por que alguém abre isto, por ordem:
  - **O que tenho a seguir** — um cartão na cor do clube com o próximo
    compromisso (dia relativo: "Hoje", "Amanhã"), a hora em grande, o sítio e
    os botões de resposta já à mão. É a primeira coisa do «Hoje», que é onde
    se aterra: a pergunta mais frequente do portal não pode estar a meio de um
    scroll. A disponibilidade só aparece (no cabeçalho) quando NÃO está tudo
    bem: dizer "Apto" a quem está apto é gastar o cimo do ecrã com uma
    não-notícia.
  - **Como vai a época** e **onde está o cartão** — separadores (`Hoje` ·
    `Jogos` · `A época` · `Cartão`). O cartão é guardado no dispositivo em
    TODAS as visitas, mesmo com o separador fechado: é à porta do pavilhão, sem
    rede, que ele faz falta, e aí já não há como o ir buscar.
  - **Barra em baixo, semana e movimento** (nov. 2026, decidido sobre uma
    maqueta; classes `pt-*` no `style.css`):
    - **Os separadores descem para o fundo do ecrã** no telemóvel
      (`.portal-tabbar`, até aos 820px; num ecrã largo ficam por cima do
      corpo). Estavam a meio da página, por baixo do "A seguir", da fisio e da
      encomenda — trocar de área era descer três cartões primeiro. Uma atleta
      segura o telemóvel numa mão. A barra mede-se por `--tabbar-h` (os toasts
      e o fundo do conteúdo acompanham) e tocar no separador atual volta ao
      topo. O que vivia acima dos separadores (a ficha por completar, o "A
      seguir", a fisio, a encomenda) passou para dentro do «Hoje».
    - **"A minha semana"**: sete dias com um ponto por compromisso (treino,
      jogo, fisio), os que já passaram incluídos; tocar num dia diz o que há
      nele. Troca o dia SEM redesenhar o portal — redesenhar repunha a entrada
      em escada de tudo por um toque.
    - **A confirmação toma o lugar dos botões**: respondido, o "A seguir" e a
      fisio mostram "Vais ao treino · O treinador já sabe" (ou o aviso à fisio)
      com um "Mudar" que devolve os botões sem gravar nada. Dois botões acesos
      lado a lado diziam o mesmo com menos clareza.
    - **O "Não posso" da fisio escreve-se com toques** (`openCantGoSheet`):
      dias e períodos em botões, mais uma linha livre opcional, juntos na nota
      que a fisio lê. Um campo de texto a meio do intervalo das aulas é a forma
      de a resposta não ser dada.
    - **O cartão vira** (frente: nome, número, equipa e clube; verso: o QR) e
      lembra-se do lado durante a sessão.
    - **"Ativa as notificações" vive no «Hoje»** até estarem ativas
      (`fillPushCard`), com os passos do iPhone quando a app está no Safari.
      No fundo do sino ninguém o encontrava, e sem esse passo nada do que o
      clube manda chega com a app fechada. "Agora não" esconde-o duas semanas
      neste dispositivo (`localStorage`).
    - **O movimento só tem gatilhos que acontecem uma vez**, porque o portal
      redesenha-se a cada notificação do store: a entrada em escada, o total
      da encomenda a contar e os anéis/barras a encher só ao abrir ou trocar
      de separador (`enterAnim`); a pílula da barra desliza do separador
      anterior (`slideFrom`); o ✓ desenha-se só na resposta acabada de dar
      (`justAnswered`, marcada ANTES de gravar, porque a gravação redesenha a
      meio da chamada). Com `prefers-reduced-motion` cala-se tudo.
  - **Não se desenham botões que só servem para dar erro** (`canRespondToEvent`
    em `compute.js`): um evento do clube (`team_id` nulo) é visível a toda a
    gente — o RLS de `events` deixa-o passar — mas o `respond_to_event`
    recusa-o. Onde havia "Vou"/"Não vou" a devolver *"Este evento não é da tua
    equipa"*, diz-se agora o que aquilo é. É a mesma regra da janela de
    resposta.
  - **O atleta é encontrado pelo `user_id` e por mais nada.** O recurso a
    `state.players[0]` que aqui esteve mostrava as presenças, as quotas e o
    **cartão QR** de outra pessoa a quem tivesse a conta ainda por ligar. Um
    portal vazio é mau; o portal de outra atleta é grave.
  - O motivo de um "não vou" pede-se no `openModal` e não no `prompt()` do
    browser — e a gravação corre DENTRO do `onSubmit`, para o erro aparecer no
    formulário e para cancelar não deixar os botões presos à espera.
  - **"Pedir equipamento" está no cabeçalho, ao lado do cumprimento**, e não
    dentro da secção: quem precisa de uma camisola nova abre o portal para
    isso, e o botão obrigava a trocar de separador e a descer as quotas todas
    até ao fim. No canto direito do topo é onde a app põe as ações em todas as
    outras secções, e é o único sítio onde ele fica visível seja qual for o
    separador. O HISTÓRICO fica onde estava — pedir é a ação, ver em que ficou
    é a consulta.
  - **"A minha encomenda"** (`playerOrder` em `compute.js`) é secção própria,
    no «Hoje», logo a seguir ao próximo treino e à fisio. Esteve dentro de
    "O meu material", em «A época», e isso punha-a a três gestos de distância
    (trocar de separador, passar as presenças, passar as quotas) — e sem total
    nenhum, que é precisamente a pergunta que a família faz: "quanto é que
    tenho de levar ao clube?". Somar quatro linhas de cabeça num telemóvel é a
    maneira de o valor acabar numa mensagem dias depois.
    - **O corte é pelo FIM do circuito, não pelo princípio.** Sai o que foi
      entregue (já está com ela), o que foi recusado (não vem) e o que já foi
      pago (não se paga outra vez); tudo o resto é encomenda em curso, **o que
      está por decidir incluído**. Restringi-la ao que o clube já tinha
      confirmado fazia-a desaparecer exatamente no caso mais comum — a atleta
      que acabou de pedir quatro artigos e quer saber quanto vai custar.
    - **O total é condicional e diz-se**: `porDecidir` conta as linhas que o
      clube ainda não confirmou. Um total apresentado como fechado, quando
      metade ainda pode ser recusada, é um número que a família prepara e que
      não corresponde a nada.
    - **Os artigos sem preço dizem-se pelo nome** em vez de contarem como
      zero — a mesma regra do resumo das encomendas, e aqui é uma família a
      preparar o dinheiro.
    - **É UMA lista e não duas**: a pergunta é "o que pedi e em que está", e a
      resposta é o crachá de cada linha. A exceção é o que está **pronto a
      levantar**, que sai para uma linha própria, com um ponto que pulsa: é a única
      coisa ali que lhe pede uma AÇÃO, e no meio de quatro crachás parecidos
      lia-se como mais um estado — com o material a ficar no gabinete.
  - **As quotas saíram do portal**: são assunto entre o clube e a família,
    tratado no Financeiro, e não algo que a atleta acompanhe aqui.
  - **"O meu material"** é o HISTÓRICO e vive em «A época»: o que já foi entregue, recusado ou pago. É consulta e não ação —
    a mesma conversa administrativa com o clube, e não uma pergunta que se
    faça todos os dias. O que está em curso não se repete aqui: desenhar as
    mesmas linhas no cartão da encomenda e outra vez na lista era dizer-lhe
    que tinha pedido o dobro. A secção só aparece se o clube tiver aberto
    algum artigo aos pedidos — ou se ela já tiver pedidos feitos, senão o
    histórico desaparecia no dia em que o coordenador fechasse a lista.
  - **Moldura de quem só tem uma secção** (`.app--solo` no `app-shell`): sem
    sítios para onde ir não há navegação a mostrar. O atleta tem UMA rota
    permitida e ficava com barra lateral, hambúrguer e uma pesquisa que —
    filtrada por `canAccess` — só lhe podia devolver a página onde já estava,
    ocupando o elemento mais proeminente do telemóvel. Caem os três (e o
    atalho Ctrl+K com eles).

- **Comunicação clube ↔ atleta** (`supabase/comunicacao.sql`): o portal deixa
  de ser só de leitura.
  - **Atleta → clube**: `event_responses` (`vou`|`nao_vou` + motivo) serve
    tanto para confirmar uma convocatória como para avisar que falta a um
    treino — para quem treina o problema é o mesmo: saber com quem conta. Só se
    escreve pela RPC `respond_to_event` (`security definer`), que valida que é o
    próprio, que o evento é da sua equipa e que está dentro do prazo; a tabela
    não tem política de escrita.
  - **São duas respostas, não três.** Havia um "ainda não sei", e ele
    respondia-se exatamente como o silêncio: o treinador continuava sem saber
    com quem contava, mas via a linha como respondida e deixava de insistir.
    Ficar por responder já diz o mesmo, e diz a verdade.
  - **O treino fecha às respostas 6 horas antes de começar**
    (`RESPONSE_LEAD_HOURS` em `constants.js`, validado no servidor). Uma falta
    avisada à hora do treino não é um aviso — quem treina já saiu de casa com o
    plano feito e já não chama ninguém. O **jogo** aceita até começar: uma
    convocatória confirma-se até ao último momento e aí saber tarde é melhor do
    que não saber. `eventResponseWindow()` espelha o prazo no portal, para não
    haver um botão que existe só para dar erro.
  - **Uma resposta NÃO é uma presença.** Quem regista o que aconteceu continua a
    ser o treinador ou o cartão QR. Se um "não vou" marcasse falta justificada
    sozinho, o atleta justificava-se a si próprio — e isso é decisão de quem
    treina. A vista Presenças mostra os avisos por cima da lista, para o
    treinador decidir.
  - **Quem é avisado** (`event_response_audience`): o **treino é do
    treinador** — quem vai ao treino de sexta é trabalho de quem o dá, e um
    coordenador com dez escalões receberia centenas de respostas por semana
    sobre treinos a que não vai. O **jogo** é do clube: aí entra também o
    coordenador. A exceção é a equipa sem NENHUM treinador com conta ligada
    (`team_trainer_user_ids` sai de `team_coaches` → `coaches.user_id`, e é
    muitas vezes o próprio coordenador quem trata do plantel): sem essa
    salvaguarda a resposta não chegava a ninguém, que foi o sintoma original.
    Avisa-se cada resposta NOVA ou mudada, "vou" incluído: notificar só as
    faltas deixava quem está do outro lado sem forma de distinguir "ainda
    ninguém respondeu" de "não está a chegar nada". Repetir a mesma resposta não
    notifica.
  - **O atleta também é notificado sem ninguém escrever nada**
    (`supabase/notificacoes-atleta.sql`): o clube tinha notificações para
    tudo — evento novo, alterado, cancelado, disponibilidade, alta clínica,
    pedidos, resumo semanal — e do lado do atleta havia UMA, o aviso escrito
    à mão. Ser convocado não avisava, uma mudança de hora não avisava, um
    treino cancelado não avisava. O sino e o push já funcionavam no portal;
    não chegava lá nada para tocar. Passam a existir cinco: evento novo,
    alterado (data/hora/local), cancelado, convocado e retirado da
    convocatória.
    - **Convocar e retirar avisam AMBOS**: avisar só a convocatória deixava
      a atleta a contar com um jogo de que já tinha sido retirada. A troca é
      conhecida — "Limpar convocatória" para refazer a lista manda um aviso
      por atleta.
    - **Nada do passado notifica**: um treino lançado ou corrigido à
      posteriori é trabalho de secretaria. O mesmo para o TÍTULO de um
      evento — corrigir uma gralha não muda nada a quem lá vai, e um aviso
      que não pede nada a ninguém gasta a atenção de que o próximo precisa.
    - **Um evento do clube (`team_id` nulo) não notifica ninguém**: não há
      plantel de onde tirar os destinatários. É a mesma limitação que as
      notificações do treinador já tinham.
    - Só chega a quem tem **conta ligada à ficha** (`players.user_id`) — sem
      conta não há a quem notificar, que é o que o convite ao portal
      resolve — e, no iPhone, só com a app instalada no ecrã principal.
  - **Clube → atleta**: RPC `send_team_announcement` cria uma notificação por
    atleta COM CONTA (reaproveita `notifications`). O **inbox é de toda a
    gente**: `setupNotifications` no `app-shell` estava reservado ao
    coordenador e ao treinador, e por isso o aviso chegava à base de dados mas
    nunca à secção "Avisos do clube" do portal. Quem vê o quê é decidido pelo
    RLS (cada um lê o que lhe é dirigido), não pelo papel de quem carrega a
    lista. Devolve quantos foram avisados — o número mostra ao treinador quantos ainda não têm conta.
    Enviado dos Plantéis ("Enviar aviso"); o treinador só avisa as suas equipas.
- **Notificações no telemóvel** (`supabase/web-push.sql`, `src/push.js`,
  `supabase/functions/send-push`): o sino só toca a quem tem a app ABERTA — um
  treino cancelado às 8h da manhã só era visto por quem calhasse de abrir a
  Rumia nesse dia. O Web Push entrega a notificação com a app fechada, no
  Android e no iOS.
  - **Nada muda no resto do código**: quem quer avisar alguém continua a
    inserir uma linha em `notifications`. Um trigger (`push_on_notification`)
    chama a Edge Function `send-push` por `pg_net`, que assina com VAPID e
    entrega. Há um sítio só a decidir o que é uma notificação; o push é a
    última perna do caminho, não um segundo sistema a manter em sincronia.
  - **O push é um extra e falha em silêncio**: a chamada vai dentro de um
    bloco de exceção e o `pg_net` é assíncrono. Uma função em baixo não pode
    atrasar — muito menos anular — o INSERT que a originou; a notificação fica
    na tabela e aparece no sino como sempre.
  - **A chave privada VAPID nunca sai do servidor** (segredo da Edge
    Function). A pública vai no `VITE_VAPID_PUBLIC_KEY` de propósito: só
    identifica o remetente. O URL e a `service_role` key do trigger vivem em
    `private.push_config`, num schema com RLS e **sem políticas**.
  - **Subscrições mortas apagam-se** (404/410 do servidor de push): quem
    desinstalou a app deixa de contar, senão cada envio arrastava para sempre
    endereços que já não existem.
  - **iOS só entrega push a uma PWA instalada** no ecrã principal (16.4+). Não
    é contornável — por isso `iosNeedsInstall()` troca o botão "Ativar" pelas
    instruções de instalação, em vez de pedir uma permissão que o Safari nem
    mostra.
  - **Re-subscrever é automático**: quem já deu permissão volta a ser inscrito
    em silêncio a cada arranque. O endereço de push muda sozinho (o browser
    renova-o, a app é reinstalada) e, quando muda, as notificações deixavam de
    chegar sem ninguém dar por isso.
  - **Sair da conta larga o push** deste dispositivo: num tablet partilhado, o
    aviso seguinte seria dirigido a outra pessoa.
- **Queda individual de comparência** (`attendanceDrops`): a taxa do clube é uma
  média, e uma média esconde precisamente o caso que interessa — o atleta que
  vinha a tudo e deixou de vir. Enquanto o resto do plantel compensa, o número
  global não mexe; quando mexe, já é tarde. Compara os últimos N treinos COM
  registo com os anteriores (treinos por fechar não contam, senão contariam como
  faltas) e assinala por dois motivos distintos: `queda` (o hábito quebrou-se) e
  `seguidas` (faltou às últimas N — assinala mesmo com média alta, porque a
  média demora a cair). Quando ambos se aplicam ganha a `queda`, que diz mais.
  Limiares nas Definições (`drop_*`, ver `supabase/resumo-semanal.sql`).
- **Histórico de lesões** (`injuryStats`, separador Histórico do Dept. Médico):
  lê em conjunto os episódios que já estavam registados um a um. Agrupa por
  `body_area` e responde a duas perguntas que ninguém conseguia responder ficha
  a ficha: quanto tempo demora a alta e que zonas voltam sempre. Uma
  **recidiva** é um atleta com mais do que um episódio na mesma zona — é o
  número que diz se a alta está a ser dada cedo demais. A média de dias só conta
  episódios com alta e com as duas datas: incluir os que ainda decorrem daria um
  tempo de retorno mais curto do que o real.
- **Valores de referência de um teste** (`TEST_REFERENCES` em `constants.js`,
  `testReference`/`testLevel`/`testReading` em `compute.js`): uma medição
  sozinha não diz nada a quem a lê pela primeira vez — "28 kgf" é muito ou é
  pouco? Quem tem a tabela na cabeça sabe; quem está a começar escreve o número
  e fica na mesma. A referência aparece **ao lado do campo, enquanto se
  escreve** o valor, e outra vez como crachá na lista de avaliações.
  - **É referência e NÃO é nota.** O que se pede a cada atleta é que melhore os
    SEUS índices — isso é a evolução (`playerTestProgress`), e é ela que é o
    trabalho. A faixa é o contexto em que se lê: uma atleta em "Baixo" que
    subiu 4 kgf em três meses está a fazer exatamente o que se lhe pede, e uma
    em "Forte" que desceu 5 tem um problema que a faixa esconde. Por isso a
    palavra "Referência" anda sempre no texto, o crachá nunca substitui a
    variação, e "Baixo" é **âmbar e não vermelho** — vermelho lê-se como
    avaria, e estar abaixo da média de uma tabela populacional não é uma
    avaria (numa atleta de 15 anos é quase sempre só o ponto de partida).
  - **Só existe o que tem FONTE.** Está carregada a tabela que o clube deu:
    preensão manual, feminino, por faixa etária. Não há faixas para o masculino
    nem para os outros testes, e isso é deliberado — inventar uma faixa para o
    CMJ era pôr a app a dizer a uma miúda de 15 anos que está "abaixo do
    normal" com base num número que ninguém mediu. Cada tabela declara a sua
    `source`, que é mostrada ao lado: uma referência sem origem é um número sem
    autoridade, e quem a lê tem direito a saber de onde vem.
  - **Um teste sem tabela não diz nada** (devolve `null`): escrever "sem
    referência" em dez linhas de cada ficha era ruído. Mas quando a tabela
    EXISTE e não se aplica, diz-se porquê — sexo, idade em falta na ficha, ou
    idade fora do que a tabela cobre. É a diferença entre a app não saber e o
    preparador concluir que ela se enganou.
  - **A preensão são dois testes** (`aperto_mao`, `aperto_mao_nd`), porque a
    tabela tem duas colunas: mão dominante e não dominante. Os registos antigos
    ficam na chave `aperto_mao` — não se perde nada, e a partir daqui diz-se
    qual das mãos foi.
  - **A idade é a do DIA DA MEDIÇÃO** e não a de hoje (`playerAge(player, at)`,
    `testRowReading`): julgar um registo de 2022 pela idade atual muda-lhe a
    faixa por baixo e faz um valor correto passar a "Baixo". Sem data de
    nascimento não há faixa nenhuma — de um ano não se inventa um dia, e aqui
    nem o ano chega sem se dizer que é aproximado (di-lo no próprio texto).
  - **O sexo lê-se da EQUIPA** (`teams.gender`), que é onde existe — a ficha do
    atleta não o guarda.
  - **A leitura ao vivo usa `onMount(form)` do `openModal`** e não o
    `reactive`: o `reactive` fecha e reabre o modal (é o que tem de fazer para
    trocar campos), e num campo que se está a escrever isso rouba o cursor à
    segunda letra. O `onMount` entrega o `<form>` já montado a quem só quer
    atualizar uma linha de texto ao lado do campo.
  - **O lado bom depende do teste** (`better`): acima da faixa num sprint é
    tempo a mais e lê-se "Baixo"; num teste sem lado bom declarado (o IMC) diz
    só onde caiu, sem juízo.
  - **As tabelas são EDITÁVEIS pelo preparador**
    (`supabase/referencias-testes.sql`, `views/referencias.js`, botão
    "Referências" no separador Atletas da Preparação Física): a que vem no
    código é uma só, e as outras — a masculina, o CMJ, o sprint — estão nos
    PDFs e nos livros dele. Uma referência que precisa de uma alteração de
    código para existir é uma referência que nunca chega.
    - **Quem escreve é quem tem a FONTE**: o preparador e o coordenador
      (`ref_write`, a mesma regra do `phys_write`). Não passa pelas Definições,
      que são do coordenador — é a mesma decisão da musculação.
    - **O clube sobrepõe-se; não substitui.** `testReferenceTable()` procura a
      tabela do clube e recorre à de origem quando não há — o padrão dos
      escalões, das posições e dos artigos. Nada é semeado na base de dados:
      uma cópia por clube de uma coisa que ninguém pediu, e um clube que a
      apagasse ficava sem referência nenhuma em vez de voltar à de origem.
      Por isso "Repor a de origem" é apagar a linha do clube, e não copiar
      valores para lá.
    - **Uma tabela do clube sem faixas recorre à de origem.** Uma linha vazia
      gravada a meio não é uma tabela: era responder "sem referência para esta
      idade" a todas as idades, que se lê como avaria.
    - **O ecrã diz DE ONDE vem a tabela** que está a mostrar (do clube ou de
      origem). Sem isso, quem abre a preensão feminina vê sete faixas
      preenchidas e não sabe se foi ele que as escreveu — e a diferença decide
      se as corrige à vontade.
    - **As sobreposições são recusadas, não corrigidas** (`validateBands`):
      com duas faixas a cobrir os 20 anos, a procura fica-se pela primeira que
      encontra, e a mesma atleta passa a ser lida por uma referência ou por
      outra conforme a ordem em que foram escritas. Buracos são permitidos — um
      clube que só tenha as faixas dos escalões que treina não está errado, só
      não diz nada sobre as outras idades. Só pode haver uma faixa aberta no
      topo ("X anos ou mais").
    - **As faixas vivem num `jsonb`** e não numa tabela filha, pela razão dos
      tamanhos de equipamento: isto lê-se sempre INTEIRO — dá-se a idade e
      procura-se a faixa que a contém — e nunca uma faixa isolada.
    - **O atleta não lê esta tabela** (`ref_read` exclui-o): não é dado dele,
      é a tabela populacional contra a qual o clube o lê, e no portal
      apareceria como uma nota sobre o corpo dela sem ninguém por perto para a
      explicar.
    - Sem a migração o editor abre em **só leitura** e diz porquê
      (`state.testReferencesReady`) — a app continua a usar a tabela de origem.
      É a mesma linha do `birthDateReady()`.
- **Evolução física** (`playerTestProgress`): mostrar só a última medição
  desperdiça o trabalho de medir — o que interessa não é "salta 41 cm", é
  "saltava 37 e agora salta 41". A **direção** da variação não é o sinal do
  número: cada teste declara `better` (`up`/`down`/`null`) em `constants.js`,
  porque subir 3 cm no CMJ é bom e subir 0,3 s no sprint é mau. Com `better`
  nulo (IMC) mostra-se a variação **sem juízo de valor**: um IMC que sobe pode
  ser massa muscular ganha, e chamar-lhe "pior" seria dizer uma coisa que os
  dados não sustentam.
- **Resumo semanal** (`supabase/resumo-semanal.sql`): documentos a caducar,
  quotas em dívida, atletas em tratamento e avaliações por decidir chegam ao
  coordenador e à direção por notificação + Web Push, à segunda de manhã. O
  Painel já calculava tudo isto, mas só quem o ABRE é que via — e um exame
  médico caducado é um risco legal, não um cartão bonito. Uma semana sem nada
  pendente **não gera notificação**: um resumo que chega sempre a dizer "está
  tudo bem" deixa de ser lido, e quando houver mesmo alguma coisa passa
  despercebido. Corre com chave de serviço, por isso filtra `org_id` à mão.
- **Dados de exemplo** (`demo-data.js`, `supabase/dados-exemplo.sql`): um clube
  novo arrancava vazio, e quem entra pela primeira vez — muitas vezes um
  treinador que clicou num link — fechava a app sem perceber o que ela faz. O
  onboarding oferece (ligado por omissão) semear dois escalões, os plantéis, um
  mês de treinos, jogos e quotas.
  - **Os dados são de mentira mas COERENTES**: os treinos têm presenças, os
    jogos têm parciais e participação, as quotas têm quem pagou e quem não
    pagou. É a coerência que faz o Painel calcular comparência, quedas
    individuais e "treina muito, joga pouco" — e são esses números, não as
    listas, que mostram o que a app vale. Pela mesma razão, três atletas
    deixam de aparecer na última quinzena: um clube de exemplo onde corre tudo
    bem não tem nada para assinalar.
  - **A marca do que foi semeado vive em `settings.demo_seed`** (os ids), e não
    numa coluna `is_demo` em cada tabela: assim limpar apaga exatamente aquilo
    e a marca desaparece com a limpeza, em vez de ficar em dezenas de tabelas
    para sempre. Presenças, quotas, convocatórias e resultados não são
    registados — caem em cascata com o evento ou o atleta.
  - **Escreve direto no Supabase**, não por `createRow`/`createRows`: são
    dezenas de inserções numa operação que é conceptualmente uma só (mesma
    razão do `applySeasonRollover`). E se falhar no onboarding, o clube já
    existe e o utilizador entra na mesma — vazio é mau, preso é pior.
  - Limpar é do coordenador, nas Definições → Estrutura.

- **Datas & iniciativas** (`supabase/marketing.sql`, `marketing-dates.js`,
  `views/marketing.js`): quem trata das redes sociais de um clube é quase
  sempre o coordenador, entre tudo o resto, e as datas que dão uma boa
  publicação (Outubro Rosa, Dia da Mãe, São Martinho, o aniversário do
  voleibol) passavam sem se dar por elas.
  - **O catálogo vive no CÓDIGO, não na base de dados**: é o mesmo para todos
    os clubes e algumas datas mudam todos os anos (Carnaval e Páscoa pela
    Páscoa, o Dia da Mãe é o 1.º domingo de maio, a Black Friday segue a 4.ª
    quinta de novembro). Como linhas, alguém teria de as reescrever em cada
    janeiro. As chaves (`key`) ficam nas iniciativas: não se mudam.
  - **O que é do clube é UMA tabela** (`marketing_items`, com `kind`):
    `iniciativa` (o que se vai fazer, com notas e estado ideia → planeada →
    publicada; ligada a uma data por `date_key` ou solta), `data` (uma data
    própria que se repete todos os anos — o aniversário do clube) e `oculta`
    (uma data do catálogo que o clube não quer ver). Ocultar e não apagar: o
    catálogo é do código, a escolha é do clube.
  - **Uma iniciativa liga-se à ocorrência mais PERTO da sua data**
    (`occurrenceFor`), e não à do mesmo ano: o post de Ano Novo sai a 31 de
    dezembro.
  - **Só o coordenador** (RLS `mk_coord`, entrada na barra com
    `can: isCoordenador`): é o plano de comunicação a meio de ser escrito, e
    uma lista que toda a gente vê deixa de ser um sítio onde se escrevem ideias.
  - **O Painel do coordenador avisa** (`marketingPending`, aviso `marketing`):
    datas em destaque (⭐) ou do clube nos próximos 7 dias sem iniciativa
    (degrau `semana` — ainda vai a tempo) e iniciativas cujo dia chegou e não
    estão publicadas (degrau `agora`). Uma data que já passou sem nada não se
    assinala: já não há nada a fazer por ela. Um período a decorrer (o mês
    inteiro do Outubro Rosa) só conta no dia em que começa.
  - Sem a migração o ecrã mostra o catálogo e diz que falta correr o SQL
    (`state.marketingReady`) — a linha do `birthDateReady()`.
- **Avaliação de plantel**: `players.review_status` ∈ `pendente|mantem|sai`
  (omissão `pendente`). A vista `avaliacao.js` deixa o coordenador/treinador
  decidir, por equipa, quem fica na próxima época, com contadores. Não apaga
  ninguém — é só planeamento. Editável por quem tem `canEdit('players')`.
- **Viragem de época** (`nova-epoca.js`, Definições → Estrutura, só coordenador):
  a Avaliação decide *quem* fica; o assistente aplica essa decisão a todo o
  clube de uma vez — sobe de equipa quem fica, arquiva quem sai, repõe as
  avaliações a `pendente` e grava a época nova.
  - **Propõe, não decide.** A equipa de destino sugerida é a do escalão seguinte
    (a ordem é a configurada nas Definições) com o mesmo género, quando essa
    equipa existe; caso contrário fica onde está. Tudo é mostrado antes de
    aplicar e o destino de cada equipa pode ser mudado.
  - **Quem está `pendente` não se mexe.** Uma decisão que não foi tomada não é
    uma decisão — subir ou arquivar por omissão seria decidir em nome de quem
    não decidiu.
  - **Vai em lote** (`applySeasonRollover` no `store.js`): uma escrita por grupo
    e um `loadAll()` no fim. Chamar `archiveRow` por atleta faria 200 idas à
    base de dados e 200 toasts numa operação que é conceptualmente uma só.
  - Nada é apagado: quem sai fica arquivado e pode ser reposto nos Arquivados.
- **Onde começa a época** (`supabase/inicio-epoca.sql`, `seasonStart()` /
  `inCurrentSeason()` em `compute.js`): a época era só uma etiqueta
  ("2026/2027"), e tudo o que se chamava "da época" misturava anos — os
  totais, a evolução e o "Por posição" do Scout, e no portal o "antes e
  agora", os erros por jogo e o "mais do que costumas", que comparavam a
  atleta com a que ela era há dois anos, noutro escalão.
  - Vale `settings.season_start`; sem ela, o **1 de agosto** do primeiro ano
    da etiqueta (é como quase todos os clubes contam). Nasce nula de
    propósito: a regra por omissão serve, e não há nada a semear.
  - A **viragem de época escreve-a** (o dia em que se virou) e o coordenador
    corrige-a nas Definições → Estrutura, no cartão "Virar a época". Sem a
    migração o campo não aparece e conta o 1 de agosto.
  - **As épocas anteriores não desaparecem**: no Scout do treinador e nos
    jogos da atleta há "Épocas anteriores (N)", que alarga as contas a tudo.
    Um jogo antigo aberto compara-se com os jogos da época dele.
- **Relatórios imprimíveis** (`report-sheet.js` + `athlete-report.js` /
  `game-report.js`): folhas A4 geradas no browser a partir do `state`, no molde
  do `players-qr.js` (janela nova, autónoma, com botão de imprimir). Servem
  para o que a app não consegue: entregar a ficha ao encarregado de educação,
  afixar o resumo do jogo no balneário, anexar um documento a um email.
  - **A ficha do atleta leva o Scout desta época** (`scoutBlock`,
    `loadPlayerScoutGames`), só a quem lê o Scout na app: jogos, pontos em
    campo, erros por jogo e, por fundamento, as bem feitas e os primeiros
    jogos contra os últimos. **Contra ela própria, nunca contra as colegas** —
    a folha vai parar às mesmas mãos que o portal. Procura os jogos pelo
    PLANTEL do jogo e não pela equipa atual (quem subiu a meio da época jogou
    noutra). Como vai à rede antes de desenhar, a janela abre-se no próprio
    toque (`openSheet({ win })`): aberta depois de um `await`, o Safari do
    iPhone bloqueia-a como pop-up. Se o Scout falhar, a ficha sai sem ele e
    di-lo.
  - **A folha respeita as permissões de quem a gera**: sem `canAccess('medico')`
    ou `canAccess('fisica')` as secções nem são construídas. Imprimir não pode
    ser uma porta lateral para dados reservados.
  - São chunks à parte, carregados só quando alguém pede o relatório.
- **Pedidos de fisioterapia** (`supabase/pedidos-fisioterapia.sql`,
  `views/physio-requests.js`): a app sabia dizer ao treinador o que a fisio
  decidiu — a disponibilidade do atleta, no perfil — e não sabia dizer à fisio
  o que o treinador viu. "A Rita queixa-se do ombro" saía da app para o
  WhatsApp, onde não há fila, não há estado e não há resposta: quem avisou
  nunca soube se alguém viu, e quem trata não tinha lista nenhuma para
  trabalhar. É o mesmo buraco que os Pedidos de equipamento taparam do outro
  lado do clube, e o desenho é o mesmo.
  - **Quem PEDE não é quem TRIA.** O treinador avisa (nas suas equipas) e o
    coordenador também — em metade dos clubes é ele quem trata do plantel. A
    fisio decide. Não é separação de UI: a política de UPDATE deixa o treinador
    corrigir o SEU pedido enquanto ninguém lhe pegou, e era isso, sozinho, que
    lhe deixava escrever `status='agendado'` e apontar para um atendimento —
    o trigger `guard_physio_triage` fecha-o, na lógica do
    `guard_request_decision`.
  - **A ATLETA não pede.** Tudo o que seja uma queixa passa pelo treinador, que
    é quem a vê treinar. A regra dos equipamentos ("quem veste a roupa é quem
    sabe que ela não serve") não se transporta para aqui: uma queixa de saúde
    escrita por uma miúda de catorze anos, sem ninguém por perto, é outra coisa
    — e o treinador está no pavilhão com ela.
  - **Não há campo de prioridade.** A prioridade real é a data que a fisio
    marca, e um campo à parte seria um segundo dono do mesmo dado. O que o
    treinador declara é um FACTO que observa — se a atleta treina, treina
    limitada ou está parada (`training`) — e é isso que ordena a fila, com a
    data de entrada a desempatar.
  - **Três perguntas e mais nenhuma** (o que se passa, desde quando, como está
    a treinar). Quem preenche isto está no pavilhão, no telemóvel, com o treino
    a decorrer: um formulário com zona do corpo, tipo de dor e escala de 1 a 10
    responde-se ao calhas, e uma queixa classificada ao calhas ajuda a decidir
    menos do que uma frase escrita por quem viu. O diagnóstico é da fisio, e
    o formulário di-lo.
  - **Um pedido vivo por atleta**: sem isso, uma queixa que demora duas semanas
    a resolver-se acaba com três pedidos iguais na fila, e a fisio passa a
    triar duplicados em vez de atletas.
  - **Agendar é marcar o atendimento** — não há um segundo ecrã de agenda,
    porque a agenda já é a agenda. A triagem abre o `openAppointmentForm` que
    já existia, com o atleta escolhido, e liga o pedido ao que sair de lá.
    Quando o atendimento passa a "realizado", o pedido **fecha-se sozinho**
    (trigger): um segundo passo manual para dizer a mesma coisa é um passo que
    se esquece, e a fila enche-se de pedidos já resolvidos até deixar de ser
    lida. "Devolver à fila" é a saída para o atendimento cancelado — sem ela,
    um pedido agendado cujo atendimento desapareceu ficava agendado para
    sempre, fora da fila e sem ninguém a olhar para ele.
  - **Dispensar PEDE motivo**, como a recusa de um equipamento: um pedido
    devolvido em silêncio volta como o mesmo pedido na semana seguinte e, pior,
    ensina o treinador a não voltar a pedir — que é como isto volta todo para o
    telemóvel. Por isso há notificação nos dois sentidos.
  - **O pedido NÃO é dado clínico; o que nasce dele é.** É o que o treinador
    viu, escrito por quem não é clínico — e o episódio, o diagnóstico e o plano
    continuam reservados ao `med_rw`, com a fisio a decidir se existem (o
    `episode_id` do pedido nasce sempre nulo). A leitura fica-se pelo autor (as
    suas equipas), pela fisio e pelo coordenador: a direção, o seccionista e o
    leitura ficam de fora de propósito, porque uma lista que toda a gente vê
    deixa de ser um sítio onde se escreve o que a Rita tem no ombro.
  - **A notificação não leva a queixa.** O corpo diz o nome e como a atleta
    está a treinar, e nada mais: uma notificação aparece no ecrã bloqueado de
    um telemóvel, muitas vezes à frente de outras pessoas. Quem a abre está na
    app, autenticado, e lê o pedido inteiro.
  - **O pedido aparece onde se trabalha**: na ficha do atleta (acima da
    história clínica — é a razão por que aquela ficha está aberta), no
    separador Pedidos do Departamento Médico com o contador dos que faltam
    triar, e no Painel da fisio, onde quem está PARADO entra no degrau `agora`.
    Na ficha, quem tem o separador Fisioterapia não o vê também no Geral: o
    mesmo bloco duas vezes no mesmo ecrã lê-se como dois pedidos.
  - **No Painel do treinador entra pelo cartão que já existia.** "Não estão a
    100%" mostrava só o que a FISIO tinha escrito (`athlete_availability`), e
    por isso a atleta que o treinador acabou de avisar não aparecia em lado
    nenhum: fica "apta" até alguém lhe tocar, e do lado dele o pedido
    desaparecia no momento em que era enviado. São a mesma lista — quem não
    está bem — vista das duas pontas, e por isso é um cartão só: quem tem
    pedido E disponibilidade tocada ocupa UMA linha (duas liam-se como dois
    problemas), com o estado do pedido ao lado. O crachá diz a DATA marcada e
    não só "Agendado", que é o que responde à pergunta dele: já foi vista?
  - **O botão "Pedir fisioterapia" vive nesse cartão** e não no cabeçalho do
    Painel: é ao olhar para esta lista que se repara em quem falta avisar. O
    cartão fica mesmo com o plantel todo disponível — é a coluna de consulta,
    onde os cartões são permanentes, e um botão que só aparece nos dias maus
    não está lá no dia em que se precisa dele.
  - **Ao coordenador a fila só aparece quando é dele** (`clubHasFisio`): num
    clube sem fisioterapeuta com conta é ele quem tria, e sem o aviso a fila
    ficava num separador que ninguém abre; com fisio, a fila é dela — dá-la
    também ao coordenador era pôr-lhe o trabalho de outra pessoa à frente
    todos os dias. É a mesma regra do `team_trainer_user_ids` nas respostas a
    eventos. O aviso leva ao SEPARADOR da fila (`medTab`, na lógica do
    `finTab`) e não à secção: largá-lo na lista de atletas era deixar o
    trabalho a um clique de distância.
  - Sem a migração nada disto aparece (`state.physioRequestsReady`) — é a mesma
    linha do `birthDateReady()`.
- **A atleta vê o SEU atendimento** (`supabase/atendimentos-atleta.sql`,
  `physioHTML` em `portal.js`): no circuito da fisioterapia toda a gente sabia
  de tudo menos a pessoa de quem se estava a falar. O treinador via o pedido
  que fez e a data marcada, a fisio via a fila — e no portal dela havia um
  crachá a dizer "Em recuperação" e mais nada. O dia da consulta chegava-lhe
  por alguém lho dizer no balneário, que é a razão de metade das faltas.
  - **O compromisso não é dado clínico.** O que se entrega é quando, onde e
    em que estado; o diagnóstico, a evolução e o plano ficam no `med_rw`. A
    alta chega-lhe como FACTO ("estás apta") e não como relatório: lida num
    telemóvel, sem ninguém ao lado para a explicar, uma alta clínica assusta
    mais do que informa.
  - **Lê-se por RPC (`my_physio_appointments`) e não por política de SELECT**,
    pela razão que impediu o UPDATE de `players` no portal: uma política é por
    LINHA e não por coluna, e a linha do atendimento leva as `notes` da fisio.
    Abrir a linha para lhe dar a hora entregava também o resto. É `security
    definer`, por isso filtra `org_id` à mão — a regra do `check_in_by_qr`.
    Vive em `state.myAppointments`, à parte de `state.appointments`: são duas
    coisas com o mesmo nome e donos diferentes.
  - **Três avisos e mais nenhum**: marcado, alterado (data/hora/local) e
    cancelado. Gravar uma nota clínica ou dar o atendimento como realizado não
    muda nada do lado dela, e um aviso por cada gravação da fisio ensina-a a
    ignorar o sino. **Nada do passado notifica** — é a regra das notificações
    de evento — com uma exceção: o **cancelamento avisa sempre**, porque o que
    ele pede é que ela NÃO apareça.
  - **A alta é dela primeiro.** O treinador já era avisado
    (`notify_trainers_clinical_alta`); a atleta, que é quem quer ouvir a
    notícia, era a única do circuito a quem ela não chegava.
  - **O cartão vive logo a seguir ao "A seguir"**, no «Hoje» (onde se
    aterra): é um compromisso com hora e sítio, e um compromisso não se
    esconde no fundo da página. Desaparece sozinho quando não há nenhum. O
    tom é `--ok` e não `--warn`: isto é cuidado, não é problema — a linha da
    disponibilidade lá em cima já diz, quando é preciso, que ela não está a
    100%.
  - **Quando o aviso NÃO vai chegar, diz-se a quem marca**: sem conta ligada à
    ficha não há a quem notificar, e o formulário de atendimento avisa a fisio
    disso em vez de a deixar a contar com uma notificação que não sai. É a
    mesma honestidade do número que o `send_team_announcement` devolve.
- **A atleta responde ao atendimento** (`supabase/resposta-atendimento.sql`,
  RPC `respond_to_appointment`): o aviso só ia num sentido. Se a hora não lhe
  dava, a única saída era "avisa o teu treinador", que avisava a fisio por
  WhatsApp se se lembrasse — e a fisio ficava à espera, e a atleta levava uma
  falta por ter avisado.
  - **Duas respostas, como nos eventos**: "Vou" e "Não posso". O "não posso"
    pede QUANDO pode (opcional): é o que deixa remarcar de uma vez em vez de
    trocar três mensagens.
  - **A resposta é uma coluna do atendimento** (`athlete_response`,
    `athlete_note`) e não uma tabela: um atendimento é de uma atleta só.
    Escreve-se só pela RPC — ela não tem a tabela (`med_rw`), e é `security
    definer`, por isso filtra `org_id` à mão. Aceita até à hora marcada, como
    o jogo: aqui do outro lado está uma pessoa só, que ganha sempre com o aviso.
  - **A resposta é DELA**: o `med_rw` deixa a fisio gravar a linha inteira, e
    um formulário que reenviasse tudo apagava ou inventava a resposta. O
    trigger `guard_appointment_response` repõe as colunas em qualquer escrita
    que não venha da RPC (reverte em silêncio — a fisio não tentou mexer
    nelas).
  - **Remarcar limpa a resposta**: "não posso" era sobre aquela hora. Mudar o
    dia ou a hora apaga-a, e a notificação de alteração pede-lhe que responda
    outra vez.
  - **Só o "não posso" notifica** (e o "afinal posso", que desfaz um aviso a
    meio de ser tratado). Ao contrário dos eventos, o "vou" não gasta o sino:
    é UMA atleta, e o ✓ fica à vista na agenda. Vai à fisioterapeuta e, num
    clube sem fisio com conta, ao coordenador — a regra do `clubHasFisio`.
  - **Onde a fisio vê**: crachá na agenda, na ficha e no Calendário (⚠ nos
    chips), com "Remarcar" ali mesmo; no formulário do atendimento, o aviso
    com o que ela escreveu; e no Painel da fisio no degrau `agora` — cada dia
    por remarcar é um dia de tratamento perdido.
  - Sem a migração o portal volta ao "avisa o teu treinador"
    (`state.apptResponseReady`).
- **A agenda da fisio no Google Calendar** (`supabase/calendario-subscricao.sql`,
  Edge Function `calendar-feed`, `views/agenda-sync.js`): um link de
  SUBSCRIÇÃO, não um `.ics` descarregado — uma fotografia não sabe quando um
  atendimento muda ou é cancelado, e a fisio ficava com duas agendas a dizer
  coisas diferentes.
  - **O token É a credencial** (o Google não tem sessão): longo, de uma
    pessoa, só nasce quando alguém o pede (abrir o diálogo não o cria), troca-se
    e desliga-se num clique. `calendar_feeds` não tem políticas — só as RPCs
    tocam na linha de quem chama.
  - **A função corre com a chave de serviço, por isso verifica tudo à mão e a
    CADA pedido**: papel (coordenador/fisio), clube ativo, plano com `medico`,
    e `org_id` em todas as consultas. O link sobrevive a uma mudança de papel e
    tem de deixar de dar agenda com ela. Todas as recusas são o mesmo 404:
    distingui-las dizia a quem adivinha tokens quais existem.
  - **Vai só o que caberia num post-it na porta do gabinete**: tipo, dia, hora,
    local e o nome abreviado ("Beatriz S."). Nem notas, nem episódio: o
    calendário vive numa conta fora do clube. O "⚠ Não pode" vai à cabeça do
    título, porque é o que pede ação.
  - **O atraso do Google diz-se no ecrã** (de algumas horas até um dia): sem
    isso, a primeira mudança que não aparece no telemóvel lê-se como avaria.
    Para a mudança em cima da hora continuam as notificações.
  - Publica-se com `--no-verify-jwt` (ver README). Sem a migração o botão não
    aparece (`state.calendarFeedReady`).
- **Plano de recuperação** (`supabase/plano-recuperacao.sql`, `rehab_exercises`,
  `rehabBlockHTML` em `clinical-file.js`, `rehabHTML` em `portal.js`): o
  trabalho de reabilitação é o que decide se a atleta volta a jogar, e faz-se
  quase todo FORA do pavilhão — em casa, sozinha, entre as sessões. Na app
  isso vivia no "Plano de tratamento", um campo de texto escrito pela fisio
  para a fisio: a atleta nunca o leu, porque nunca teve acesso ao episódio. O
  que levava eram três exercícios explicados de viva voz no fim da sessão, e
  no dia seguinte já era "era três séries ou duas?". A Preparação Física já
  tinha a estrutura toda para isto (séries, repetições, em `gym_exercises`) e
  a fisioterapia não tinha nada.
  - **Pendura no EPISÓDIO e não no atleta.** Um plano é de uma lesão concreta
    e acaba com ela; pendurado no atleta, os exercícios do tornozelo de
    outubro continuavam a aparecer em março, no ombro, e a lista só crescia —
    que é a forma de deixar de ser lida. Não há `player_id`: lê-se do
    episódio, a regra do `team_id` dos pedidos de equipamento.
  - **Aqui a ATLETA lê a linha INTEIRA**, por uma política e não por uma RPC —
    ao contrário do atendimento. A diferença é toda: o atendimento tem `notes`
    que a fisio escreve para si própria, e este registo é escrito de propósito
    para ser lido por ela. Não há coluna neste quadro que ela não deva ver.
  - **A política cruza `clinical_episodes`, que ela não lê** — e uma
    subconsulta dentro de uma política corre com os privilégios de quem
    pergunta, por isso passava pelo RLS do episódio e não devolvia nada. Daí o
    `athlete_open_episode_ids()`, `security definer`, que devolve IDS e mais
    nada: a saída do `athlete_player_id()`.
  - **O plano desaparece sozinho com a ALTA**, porque essa função só devolve
    episódios sem alta. Continuar a pedir os exercícios do tornozelo a quem já
    voltou a jogar é a forma de a lista deixar de ser levada a sério, e
    apagá-lo à mão perdia o registo do que foi prescrito — a fisio continua a
    vê-lo na ficha, com uma linha a dizer que a atleta já não o vê.
  - **As séries são um número; as REPETIÇÕES são texto.** Metade do trabalho
    de reabilitação não se conta em repetições — "30 segundos", "10 de cada
    lado", "até sentir" — e um campo numérico obrigava a fisio a escrever a
    verdade nas observações e um número inventado no campo.
  - **Só o NOME é obrigatório.** Um plano escreve-se entre duas atletas, com a
    próxima à porta: um formulário que exige séries, repetições e frequência
    para gravar "mobilidade de ombro todos os dias" é um formulário que se
    deixa para depois, e depois não há.
  - **Avisa UMA vez**, no primeiro exercício do episódio. Um plano monta-se de
    uma vez, exercício a exercício, e cinco avisos seguidos sobre a mesma
    coisa ensinam-na a ignorar o sino. O "é o primeiro?" NÃO se responde
    contando as linhas: num INSERT de várias linhas os gatilhos `after row`
    correm todos no fim da instrução, com as três já lá — a contagem dava 3 em
    todas e não saía aviso nenhum. Pergunta-se se existe alguma linha anterior
    a esta (`(created_at, id)`), que num lote elege exatamente uma.
  - **No portal vive no separador «Hoje»**, e não acima dos separadores como o
    atendimento: um atendimento é um compromisso que acontece e passa, e ganha
    o topo; um plano dura semanas, e um bloco permanente no cimo do ecrã deixa
    de ser lido ao terceiro dia. «Hoje» é o separador que abre, por isso está
    na primeira coisa que ela vê.
  - **O treinador fica de fora.** O que ele precisa de saber é o que ela pode
    e não pode fazer no treino, e isso chega-lhe pelas limitações da
    disponibilidade — pôr-lhe o plano clínico à frente convida a que se treine
    por cima dele.
  - **`pruneOrphans` não filtra isto pelos episódios em cache**: a atleta lê o
    seu plano e não lê episódio nenhum, por isso a lista dela está sempre
    vazia e essa regra apagava-lhe o plano todo do portal. Tiram-se só os dos
    episódios que o prune removeu mesmo (os de atletas arquivados).
  - **Não há registo de o que ela fez** (marcar um exercício como feito). É a
    pergunta seguinte e é outra funcionalidade: precisa de uma linha por dia e
    por exercício, e sem isso decidido a meio não vale a pena um botão que não
    grava nada.
  - Sem a migração nada disto aparece (`state.rehabReady`) — a linha do
    `birthDateReady()`.
- **Departamento Médico / Fisioterapia**: processo clínico digital do atleta.
  - `clinical_episodes` — episódios clínicos (ex.: lesões) com `status`
    (`ativo|recuperacao|alta`), avaliação inicial, diagnóstico funcional, plano
    de tratamento, evolução, restrições, previsão de retorno e data de alta.
  - `clinical_sessions` — sessões realizadas dentro de um episódio (data + notas).
  - `physio_appointments` — atendimentos agendados (`avaliacao|tratamento|
    reavaliacao`) com estado (`agendado|realizado|faltou|cancelado`), data/hora.
  - A vista `medico.js` lista todos os atletas (com o estado clínico) e a agenda;
    `clinical-file.js` é a ficha clínica (abre também a partir dos Plantéis para
    o coordenador/fisioterapeuta). `compute.appointmentConflicts()` avisa quando
    um atendimento se sobrepõe a um treino/jogo da equipa do atleta.
  - Editável por quem tem `canEdit('clinical')` / `canEdit('appointments')`
    (coordenador e fisioterapeuta), em linha com o RLS `med_rw`.
  - **O Calendário tem separadores** (`Tudo` · `Treinos` · `🩺 Atendimentos`,
    este só a quem tem `canAccess('medico')`): a mesma lista misturava treinos,
    jogos, musculação e consultas, e quem a abre quase sempre quer uma dessas
    coisas. `Treinos` são os treinos e a musculação (os jogos têm a secção
    Jogos); o filtro de tipo só existe em `Tudo`, e o detalhe do dia mostra o
    mesmo que o separador de onde se abriu (`inTab`).
  - **A Lista mostra os próximos 7 dias e os 20 passados mais recentes**
    (`LIST_NEXT_DAYS`, com pelo menos 10 eventos), cada grupo com "Mostrar os
    restantes N". Com os treinos da época lançados eram 774 eventos de uma vez
    — no telemóvel, centenas de ecrãs de scroll. Os passados vêm do mais
    recente para trás (estavam por ordem cronológica, com o de ontem no fim).
    Nos Atendimentos não se corta (a lista é curta e vem por dia). A fisio abre por omissão
    nos Atendimentos, onde os atendimentos ficam em primeiro plano. Os
    treinos continuam lá — é por eles que se decide a hora de um atendimento —
    mas como CONTEXTO: uma linha por dia ("No mesmo dia: 18:30 Iniciadas F ·
    …"), e o que coincide com a equipa da atleta vem a âmbar
    (`appointmentConflicts`, que antes só se via a quem marcava). Quatro
    treinos por noite com o mesmo peso de uma consulta enterravam a consulta.
- **Preparação Física**: gestão do preparador físico (e coordenador).
  - `physical_profiles` (1:1 atleta) — altura, peso, mão dominante; o IMC é
    calculado (`compute.bmi`). `medical_history` (1:1) — limitações, lesões,
    cirurgias, doenças crónicas, medicação (editada pela fisio; lida também
    pelo preparador).
  - `physical_tests` — avaliações físicas (antropometria + testes: % massa
    gorda, 1RM, aperto de mão, saltos, CMJ…) por atleta e data; tipos em
    `constants.PHYSICAL_TEST_TYPES` (com `outro` de etiqueta livre).
  - Periodização por equipa: `training_phases` (macrociclo: pré-época, fases,
    paragens, off-season), `mesocycles` (mensais, com `objective`),
    `gym_sessions` (treinos) e `gym_exercises` (séries/carga/reps/OBS).
  - Controlo por atleta: `gym_attendance` (presenças nos treinos → treinos
    feitos, faltas, tempo) e `game_minutes` (minutos de jogo por jogo).
  - A vista `preparacao.js` tem quatro separadores (Atletas, Musculação,
    Periodização, Mapa de jogos); `physical-file.js` é a ficha física do
    atleta (abre também dos Plantéis). Editável por quem tem
    `canEdit('physical')` — a Musculação por `canEdit('musculacao')`, que é
    quem monta o horário do ginásio.

## Convenções

- Interface 100% em **português europeu**, com acentos.
- **Linguagem visual: as convenções do Bootstrap 5** (topo do `style.css`).
  Não se carrega o Bootstrap — `.btn`, `.modal`, `.card`, `.badge` colidiam
  com as classes da app, e o `.modal` dele nasce escondido —, adotam-se os
  valores e as regras: escala de cinzentos `--gray-100…900`, UMA cor de ação
  (a primária do clube, `--navy*`, escrita por `branding.js`), raios de
  0.375/0.5rem, sombras discretas, anel de foco `--focus-ring` (a primária a
  25%), uma só família (Inter) e nada de maiúsculas forçadas. A barra de topo
  e a lateral são brancas; o item ativo é a primária a 10%.
  - **`.btn--primary` e `.btn--accent` são o mesmo botão** (o `btn-primary`):
    duas ações "principais" de cores diferentes no mesmo cabeçalho disputavam
    o olhar. `.btn--ghost` é o `btn-outline-secondary`.
  - **A cor de destaque do clube (`--yellow*`) não é fundo de ação**: fica em
    marcas pequenas (a bola e os pontos do campo tático, o scout). Os avisos
    usam `--warn`, não o destaque — o amarelo de um clube não é um alerta.
  - Os nomes `--navy`/`--yellow` ficaram por razões históricas: são
    "primária" e "destaque", seja qual for a cor que o clube escolher.
- **Cada estado tem duas cores.** O tom cheio (`--ok`, `--warn`, `--danger`,
  `--info`, `--gold`, `--silver`, `--bronze`) é o **sinal**: pontos, barras,
  bordas e fundos, formas grandes onde 3:1 de contraste chega. O par `-ink`
  (`--ok-ink`, `--warn-ink`…) é a **tinta**: o texto, que a norma exige a
  4.5:1 no tamanho dos crachás. Medido sobre a respetiva tinta clara, o tom
  cheio ficava entre 2.5:1 e 4.2:1 — e um crachá é o estado da quota ou o tipo
  de evento no calendário, ou seja, o dado e não a decoração. Texto usa
  sempre `-ink`; bordas e fundos usam o tom cheio.
- **Alvos de toque**: o bloco `@media (hover: none)` leva a 44px o que se usa
  com o dedo (marcar presenças, `.btn--sm` de editar/arquivar, separadores,
  campos de formulário, as estrelas da avaliação). No ecrã com rato os mesmos
  botões ficam compactos.
  - **Vive no FIM do `style.css`**, na secção «Responsivo». Esteve a meio do
    ficheiro e por isso metade dele não fazia nada: uma regra escrita mais
    abaixo com a mesma especificidade (`.pres-btn`, `.tp-star`) ganhava-lhe, e
    os alvos ficavam nos 36px de origem. Uma correção que não se aplica é pior
    do que nenhuma — fica no código a dizer que o problema está resolvido.
  - **Duas exceções deliberadas**: o `+` da célula do mês fica em 32px (a
    célula tem 60px de altura e um alvo de 44 tapava-a por inteiro), e a caixa
    de seleção fica em 22px porque o alvo é a etiqueta à volta, essa sim com
    44px.
- **Movimento: pouco e com função** (secção «Movimento» do `style.css`). Mudar
  de secção é um fade curto do conteúdo (classe `content__inner--enter`, posta
  pelo `applyHash` só quando o sítio muda — **não** a View Transitions API,
  que fotografa a página inteira e congela os toques enquanto corre), e o que se
  toca encolhe enquanto o dedo lá está (`:active`, em `hover: none`). **Não se
  animam entradas dentro das vistas**: o `paint()` volta a correr a cada
  notificação do store, e uma lista que "entra" de novo sempre que se marca
  uma presença é ruído. Tudo se cala com `prefers-reduced-motion`.
- **Puxar para atualizar** (`.ptr`, no `app-shell`): fora do scout e das
  notificações a app não se atualiza sozinha, e instalada no ecrã principal
  não há botão de recarregar. No telemóvel, puxar a página para baixo no topo
  chama o `loadAll()`. Só com um dedo, só no conteúdo, nunca com um diálogo,
  a gaveta, o quiosque ou o scout por cima, e nunca a começar num `svg`
  (o campo tático arrasta-se) ou num campo de formulário.
  - **O elástico do browser está desligado** (`overscroll-behavior-y: none`
    no `html` e no `body`, e não `contain`): o `contain` só impedia o Chrome
    de recarregar a página, e no iPhone mantinha o elástico — no fim de uma
    lista longa, continuar a puxar mostrava espaço em branco a crescer por
    baixo, que se lia como uma página sem fim. O nosso puxão lê os toques
    diretamente e não precisa dele.
- **O primeiro carregamento é um esqueleto** (`skeletonHTML` em `ui.js`) e não
  uma roda: mostra a forma da página que vem aí. O `loadingHTML` continua a
  servir os carregamentos pequenos dentro das vistas.
- **No telemóvel as ações do cabeçalho são UMA linha que desliza**
  (`.page-head > .row`, `.page-head__actions`, `.hero-actions`, até aos
  640px), com a ação principal (`.btn--accent`/`.btn--primary`) puxada para a
  frente. Em duas ou três linhas, o Calendário só mostrava o primeiro evento
  a meio do ecrã. Os `.filters` ficam dois por linha.
- **Um separador segmentado só** (`.cal-toggle` e `.mode-toggle` têm o mesmo
  desenho); o sublinhado (`.pres-tabs`, `.ap-tabs`) fica para os separadores
  DENTRO de uma página. `.btn--danger` diz-se pela tinta e não pela moldura.
- **Larguras: `minmax(0, …)` e não `1fr`.** Uma pista `1fr` nunca encolhe
  abaixo do conteúdo, por isso uma grelha com texto largo lá dentro (a agenda
  do Dept. Médico, a vista de mês do Calendário) empurrava a página inteira
  para o lado no telemóvel em vez de apertar a coluna. Pela mesma razão, uma
  coluna de flex que tenha de encolher precisa de `min-width: 0` nos filhos.
- **No telemóvel uma tabela não é uma tabela** (`.table--stack` +
  `stampTableLabels` em `ui.js`): abaixo dos 640px o cabeçalho desaparece e
  cada linha passa a um cartão de "etiqueta: valor". A saída anterior era
  sempre `overflow-x`, e deslizar a tabela para o lado tira do ecrã a coluna
  do nome — para ver as quotas de um atleta perdia-se de vista quem se estava
  a ver. A etiqueta sai do cabeçalho da coluna, escrita em `data-label` por um
  **MutationObserver** ligado uma vez no `app-shell` (`initTableLabels`): pô-la
  à mão em cada `<td>` seriam vinte vistas e vinte sítios para alguém se
  esquecer, e há tabelas que nascem dentro de modais muito depois do primeiro
  desenho. Uma tabela que não deva empilhar (matriz de números, colunas fixas)
  marca-se com `no-stack`; uma sem `<thead>` é ignorada, que não há etiqueta
  possível.
- **Listas longas agrupam-se em `<details class="group">`**: utilizadores por
  papel, convites por estado, contas da plataforma por clube. A pergunta que se
  faz a estas listas nunca é "quem é o abc@gmail" — é "quem são os meus
  treinadores", "que convites ainda estão de pé", "quem pertence a este
  clube". É `<details>` e não JavaScript porque o browser já trata do teclado
  e do anúncio do estado, e o grupo aberto sobrevive a um redesenho sem estado
  guardado. Os grupos grandes nascem fechados (o plantel inteiro aberto
  empurrava tudo o resto para fora do ecrã) e os convites já usados também:
  são histórico, não trabalho por fazer.
- **A `.cell-actions` é de tabelas.** Traz `white-space: nowrap`, que numa
  tabela está certo (a tabela desliza na horizontal) e num cartão ou numa
  ficha faz a página deslizar. Abaixo dos 820px, uma `.cell-actions` que não
  seja célula de tabela passa a flex com quebra de linha.
- As **chaves** guardadas na BD estão em `constants.js`; as **etiquetas**
  visíveis também. Manter alinhadas com `supabase/schema.sql`.
- Texto de utilizador é sempre passado por `esc()` antes de ir para HTML.
- Acessibilidade: foco visível, `aria-*` nos modais, `prefers-reduced-motion`.
- Erros mostrados ao utilizador em PT, via `authErrorMessage` / `dbErrorMessage`.

## Esquema da base de dados

Ver [`supabase/schema.sql`](supabase/schema.sql). Tabelas: `settings`
(linha única), `coaches`, `teams`, `players`, `sponsors`, `events`. Cada
tabela tem RLS ativo e uma política `auth_all` que permite tudo a utilizadores
autenticados.
