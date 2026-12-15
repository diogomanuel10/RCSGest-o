// Cálculos derivados a partir do estado (state). Sem efeitos secundários.

import { state } from './store.js';
import { isClubWide } from './permissions.js';
import {
  TIER_VALUE, IN_PROGRESS_STATUSES, DEFAULT_ESCALOES,
  DEFAULT_SPORT, SPORT_POSITIONS, DEFAULT_POSITIONS, DOC_TYPE_LABEL, DOCUMENT_TYPES,
  PHYSICAL_TEST_LABEL, PHYSICAL_TEST_UNIT, PHYSICAL_TEST_BETTER, PHYSICAL_TEST_TYPES,
  RESPONSE_LEAD_HOURS, DEFAULT_RESPONSE_LEAD_HOURS,
  DEFAULT_EQUIPMENT_ARTICLES,
  isPickedEvent,
  TEST_REFERENCES, TEST_REFERENCE_LEVELS,
  PHYSIO_REQUEST_OPEN, PHYSIO_TRAINING_ORDER,
} from './constants.js';

// Tipos de documento que deviam ter data de validade (exame médico, seguro…).
const EXPIRY_DOC_TYPES = DOCUMENT_TYPES.filter((t) => t.hasExpiry).map((t) => t.key);
// Ordem de urgência dos alertas de documentos.
const DOC_ALERT_RANK = { expired: 0, missing: 1, soon: 2 };

// Lista de escalões em vigor (configurável nas Definições). Recorre à lista
// por omissão se ainda não houver nada guardado.
// --- Época ------------------------------------------------------------------
//
// Onde começa a época em vigor. A etiqueta ("2026/2027") não o diz, e sem
// isto tudo o que se chama "da época" misturava anos. Vale a data guardada
// (`settings.season_start`, escrita pela viragem de época ou nas Definições);
// sem ela, o 1 de agosto do primeiro ano da etiqueta; sem etiqueta legível, o
// 1 de agosto mais recente. Devolve 'AAAA-MM-DD', para comparar com as datas
// dos jogos como texto.
export function seasonStart() {
  const s = state.settings || {};
  if (s.season_start) return String(s.season_start).slice(0, 10);
  const m = /^(\d{4})/.exec(String(s.season || '').trim());
  if (m) return `${m[1]}-08-01`;
  const d = new Date();
  return `${d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1}-08-01`;
}
// A coluna já existe (correu `supabase/inicio-epoca.sql`)? Só aí se oferece
// o campo — a linha do `birthDateReady()`.
export const seasonStartReady = () => 'season_start' in (state.settings || {});
export const inCurrentSeason = (date) => !!date && String(date).slice(0, 10) >= seasonStart();

export function escaloes() {
  const e = state.settings?.escaloes;
  return Array.isArray(e) && e.length ? e : DEFAULT_ESCALOES;
}

// Modalidade do clube (configurável nas Definições / escolhida no onboarding).
export function sport() {
  return state.settings?.sport || DEFAULT_SPORT;
}

// Posições em vigor. Se o clube tiver uma lista personalizada (settings.positions)
// usa-a; caso contrário deriva da modalidade escolhida. Assim, mudar de
// modalidade muda logo as posições sem precisar de as recriar à mão.
export function positions() {
  const custom = state.settings?.positions;
  if (Array.isArray(custom) && custom.length) return custom;
  return SPORT_POSITIONS[sport()] || DEFAULT_POSITIONS;
}

// --- Artigos de equipamento -----------------------------------------------

// A app só oferece artigos configuráveis depois de `artigos-configuraveis.sql`
// correr — é ele que traz `settings.equipment_articles` e `player_sizes.sizes`.
// Sem a migração, gravar um tamanho rebentava a ficha inteira; é a mesma linha
// do `'qr_checkin_enabled' in state.settings`.
export function equipmentArticlesReady() {
  return 'equipment_articles' in (state.settings || {});
}


// Artigos em vigor (configuráveis nas Definições → Estrutura). Recorre à
// lista por omissão enquanto o clube não tiver a sua, no mesmo padrão dos
// escalões e das posições.
//
// Os artigos DESATIVADOS ficam de fora: deixam de se poder preencher e de
// aparecer nas encomendas, mas a chave continua a existir para o histórico
// (os tamanhos e os pedidos já registados mantêm a etiqueta certa — ver
// `articleLabel`). Apagar a definição punha "blusao" no lugar de "Blusão"
// num pedido de dezembro.
export function equipmentArticles() {
  const custom = state.settings?.equipment_articles;
  const list = Array.isArray(custom) && custom.length ? custom : DEFAULT_EQUIPMENT_ARTICLES;
  return list
    .filter((a) => a && a.key && a.active !== false)
    .map((a) => ({
      key: a.key,
      label: a.label || a.key,
      sizes: Array.isArray(a.sizes) ? a.sizes.filter(Boolean) : [],
      requestable: a.requestable === true,
      multiple: a.multiple === true,
      variant: (a.variant || '').trim(),
      photo: a.photo || '',
      price: articlePrice(a),
    }));
}

// Todos os artigos, ativos e desativados — para o editor das Definições e
// para traduzir chaves que já não estão em uso.
export function allEquipmentArticles() {
  const custom = state.settings?.equipment_articles;
  const list = Array.isArray(custom) && custom.length ? custom : DEFAULT_EQUIPMENT_ARTICLES;
  return list
    .filter((a) => a && a.key)
    .map((a) => ({
      key: a.key,
      label: a.label || a.key,
      sizes: Array.isArray(a.sizes) ? a.sizes.filter(Boolean) : [],
      requestable: a.requestable === true,
      multiple: a.multiple === true,
      variant: (a.variant || '').trim(),
      photo: a.photo || '',
      price: articlePrice(a),
      active: a.active !== false,
    }));
}

// `multiple` diz se o artigo aparece no portal COM caixa de quantidade. É por
// artigo e é decisão do clube: três pares de meias num pedido é normal, três
// blusões é engano — e o blusão é o que custa 37 €. Por omissão é não, e não
// por estar "por configurar": um controlo que só pode dizer "uma" é um
// controlo a mais num formulário de telemóvel.

// Artigos que a ATLETA pode pedir do portal. É um subconjunto dos ativos,
// escolhido artigo a artigo nas Definições: as camisolas de treino sim, a
// camisola de jogo com o número dela não — essa não se "pede", vem na
// encomenda. Um artigo sem `requestable` declarado NÃO é pedível: a lista da
// atleta abre fechada e o coordenador escolhe o que lá pôr, em vez de todo o
// catálogo aparecer no portal no dia em que a migração correr.
export function requestableArticles() {
  if (!athleteRequestsEnabled()) return [];
  return equipmentArticles().filter((a) => a.requestable === true);
}

// O clube liga/desliga os pedidos vindos do portal. Enquanto a migração
// `pedidos-atleta.sql` não correr não há coluna nenhuma — e sem ela a
// inserção era recusada pelo RLS, por isso trata-se como desligado.
export function athleteRequestsEnabled() {
  const s = state.settings || {};
  return 'athlete_requests_enabled' in s ? s.athlete_requests_enabled !== false : false;
}

// Preço unitário de um artigo, ou `null` quando não está definido.
//
// `null` e zero são coisas DIFERENTES e a distinção percorre tudo o que se
// segue: zero é "o clube dá isto de graça" (um número, que soma), `null` é
// "ainda não sei quanto custa" (a ausência de número, que não soma e que
// obriga a dizer que o total está incompleto). Tratar os dois como zero
// dava um orçamento a fingir que está fechado.
export function articlePrice(a) {
  if (a?.price === null || a?.price === undefined || a?.price === '') return null;
  const n = Number(a.price);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// Etiqueta de uma chave de artigo. Procura também nos desativados e na lista
// por omissão: um pedido antigo de um artigo que o clube entretanto tirou da
// lista tem de continuar legível.
export function articleLabel(key) {
  if (!key) return '';
  const found = allEquipmentArticles().find((a) => a.key === key)
    || DEFAULT_EQUIPMENT_ARTICLES.find((a) => a.key === key);
  return found ? found.label : key;
}

// Tamanhos de um atleta, já normalizados. Lê a coluna `sizes` (jsonb) e
// recorre às colunas antigas enquanto a migração `artigos-configuraveis.sql`
// não tiver corrido — sem isto, um clube que ainda não migrou via a tabela
// das Encomendas inteira vazia.
export function playerSizes(playerId) {
  const row = state.playerSizes.find((s) => s.player_id === playerId);
  if (!row) return {};
  if (row.sizes && typeof row.sizes === 'object') {
    return Object.keys(row.sizes).length ? row.sizes : legacySizes(row);
  }
  return legacySizes(row);
}

function legacySizes(row) {
  const out = {};
  DEFAULT_EQUIPMENT_ARTICLES.forEach((a) => {
    if (row[a.key]) out[a.key] = row[a.key];
  });
  return out;
}

// Ordenação de tamanhos pela ordem em que o clube os escreveu (é ela que diz
// que XS vem antes de S, sem a app ter de conhecer a escala). Um valor que já
// não esteja na lista — um tamanho registado antes de o artigo mudar — vai
// para o fim, por ordem natural, em vez de desaparecer.
export function sortSizes(values, article) {
  const order = article?.sizes || [];
  return values.slice().sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return String(a).localeCompare(String(b), 'pt', { numeric: true });
  });
}

// Cor de identidade por escalão / posição: índice na lista configurada (que é
// estável) -> paleta cíclica, para cada escalão/posição ter sempre a mesma cor.
// Partilhado pelos Plantéis (plantel + avaliação) e pelos Treinadores.
const ESCALAO_COLORS = ['#0d6efd', '#198754', '#6f42c1', '#d63384', '#0a7d94', '#b45309', '#495057', '#4d7c0f'];
const POSITION_COLORS = ['#7c3aed', '#2563eb', '#0d9488', '#dc2626', '#d39f00', '#be185d', '#0369a1', '#4d7c0f'];
function colorFrom(list, value, palette) {
  const i = list.indexOf(value);
  return palette[(i < 0 ? 0 : i) % palette.length];
}
export const escalaoColor = (esc) => colorFrom(escaloes(), esc, ESCALAO_COLORS);
export const positionColor = (pos) => colorFrom(positions(), pos, POSITION_COLORS);

// Janela de aviso (dias de antecedência) para documentos a expirar,
// configurável nas Definições. Recorre a 30 dias se não estiver definida.
export function docAlertDays() {
  const d = Number(state.settings?.doc_alert_days);
  return Number.isFinite(d) && d > 0 ? d : 30;
}

// Documentos de atleta que precisam de atenção: já expirados, a expirar dentro
// de `days` dias, ou sem data de validade (num tipo que a devia ter, p. ex.
// exame médico/seguro). Junta o atleta e devolve ordenado por urgência
// (expirado → sem data → a expirar). Só conta documentos de atletas ativos na
// cache. A leitura de documentos já está limitada por RLS ao coordenador/
// fisioterapeuta/preparador, por isso a lista só traz o que o utilizador pode ver.
export function expiringDocuments(days = docAlertDays()) {
  const now = new Date();
  const dayMs = 1000 * 60 * 60 * 24;
  const out = [];
  for (const doc of state.playerDocuments) {
    // Documento sem validade, mas de um tipo que a devia ter → "em falta".
    const missing = !doc.expires_at && EXPIRY_DOC_TYPES.includes(doc.doc_type);
    let status, diffDays = null;
    if (doc.expires_at) {
      diffDays = (new Date(doc.expires_at) - now) / dayMs;
      if (diffDays < 0) status = 'expired';
      else if (diffDays <= days) status = 'soon';
      else continue; // ainda longe da validade
    } else if (missing) {
      status = 'missing';
    } else {
      continue; // sem validade e de um tipo que não a exige (ex.: CC)
    }
    const player = state.players.find((p) => p.id === doc.player_id);
    if (!player) continue;
    out.push({
      id: doc.id,
      player,
      playerId: player.id,
      docType: doc.doc_type,
      docLabel: DOC_TYPE_LABEL[doc.doc_type] || doc.doc_type,
      expiresAt: doc.expires_at || null,
      status,
      daysLeft: diffDays == null ? null : Math.round(diffDays),
    });
  }
  // Ordena por urgência (expirado → em falta → a expirar) e, dentro do mesmo
  // grupo com data, pela validade mais próxima.
  out.sort((a, b) => {
    if (DOC_ALERT_RANK[a.status] !== DOC_ALERT_RANK[b.status]) {
      return DOC_ALERT_RANK[a.status] - DOC_ALERT_RANK[b.status];
    }
    if (a.expiresAt && b.expiresAt) return new Date(a.expiresAt) - new Date(b.expiresAt);
    return 0;
  });
  return out;
}

// --- Aniversários ---------------------------------------------------------
// A ficha guarda `birth_date` (data completa) e `birth_year` (só o ano — o que
// existia antes desta coluna e o que sobra quando ninguém sabe o dia). Tudo o
// que se segue lê a data quando ela existe e NÃO inventa um dia a partir do
// ano: uma data adivinhada dá parabéns na altura errada, que é pior do que
// não dar. Por isso há sempre duas listas — os aniversários e quem falta
// preencher.

// A coluna `birth_date` chega por migração (`supabase/aniversarios.sql`). Sem
// ela, gravar uma data rebentava a ficha inteira — por isso a app só oferece o
// campo e a lista depois de a migração ter corrido. Um clube sem atletas
// nenhuns é o caso indecidível: assume-se que está pronta, que é o estado de
// quem acabou de instalar.
export function birthDateReady() {
  return !state.players.length || 'birth_date' in state.players[0];
}

// A coluna `teams.whatsapp_url` chega por migração (`supabase/grupo-whatsapp.sql`).
// Mesma regra da data de nascimento: sem a coluna, gravar o link rebentava a
// gravação da equipa inteira, por isso o campo só aparece depois da migração.
// Um clube ainda sem equipas assume-se pronto — é o estado de quem instalou
// agora.
export function whatsappReady() {
  return !state.teams.length || 'whatsapp_url' in state.teams[0];
}

// A coluna `teams.kit_variant` chega por migração
// (`supabase/variante-equipamento.sql`). Mesma regra do link do grupo.
export function kitVariantReady() {
  return !state.teams.length || 'kit_variant' in state.teams[0];
}

// A variante (cor/modelo) com que UMA equipa usa UM artigo.
//
// Existe porque a mesma camisola de treino não é a mesma peça em todos os
// escalões — os sub-21 usam-na azul e os restantes branca — e uma contagem
// que junte as duas dá um número que não se pode levar ao fornecedor.
//
// A regra do clube está no ARTIGO (`variant` nas Definições: "Branca") e a
// equipa só a contradiz quando foge a ela (`teams.kit_variant`: "Azul"). Ao
// contrário, seria preciso escrever a cor em todas as equipas para que a
// exceção de uma se lesse. **Um artigo sem variante declarada não se separa
// de todo**: a mochila é a mesma para toda a gente, e uma contagem partida
// em duas colunas iguais é ruído.
export function articleVariant(articleKey, teamId) {
  const art = allEquipmentArticles().find((a) => a.key === articleKey);
  const base = (art?.variant || '').trim();
  if (!base) return '';
  const own = (teamById(teamId)?.kit_variant || '').trim();
  return own || base;
}

// --- Pedidos de equipamento: quanto custa e o que está por pagar ---------

// Quanto custa um pedido, ao preço de HOJE. `null` (e não zero) quando o
// artigo não tem preço definido ou é um "outro artigo" escrito à mão: zero é
// "o clube dá de graça" e soma; a ausência é "ainda não sei quanto custa" e
// não pode entrar num total que alguém leva à direção a pensar que está
// fechado.
//
// Procura nos artigos TODOS, incluindo os desativados: um pedido de dezembro
// de um artigo já retirado continua a ter custado o que custava.
export function requestCost(req) {
  if (!req || req.article === 'outro') return null;
  const a = allEquipmentArticles().find((x) => x.key === req.article);
  if (!a || a.price == null) return null;
  return a.price * (req.quantity || 1);
}

// A encomenda de um atleta: tudo o que pediu e ainda não tem — do que está
// por decidir ao que já está no clube à espera dela — mais o total.
//
// É UMA lista e não duas porque é uma pergunta só: "o que é que eu pedi e em
// que é que está?". O corte é pelo FIM do circuito: sai o que foi entregue
// (já está com ela, é histórico), o que foi recusado (não vem) e o que já foi
// pago (não se paga outra vez). Tudo o resto é encomenda em curso, seja qual
// for a paragem.
//
// O total é o que ela vai ter de levar ao clube SE tudo for aprovado — por
// isso `porDecidir` conta as linhas que o clube ainda não confirmou: um total
// apresentado como fechado, quando metade ainda pode ser recusada, é um
// número que a família prepara e não corresponde a nada.
//
// `semPreco` conta as linhas sem preço definido, e essas DIZEM-SE: um total
// que engole em silêncio o que ninguém orçamentou é um número errado
// apresentado como certo.
export function playerOrder(playerId) {
  const list = state.equipmentRequests
    .filter((r) => r.player_id === playerId
      && r.status !== 'entregue'
      && r.status !== 'recusado'
      && !r.paid_at)
    .sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));

  let total = 0;
  let semPreco = 0;
  list.forEach((r) => {
    const c = requestCost(r);
    if (c == null) semPreco++;
    else total += c;
  });
  return {
    list,
    total,
    semPreco,
    unidades: list.reduce((n, r) => n + (r.quantity || 1), 0),
    porDecidir: list.filter((r) => r.status === 'pendente').length,
    prontos: list.filter((r) => r.status === 'pronto'),
  };
}

// Data de nascimento de um atleta como `Date` local (ou null). Constrói-se com
// a hora explícita para o fuso não empurrar a data um dia para trás.
export function birthDate(player) {
  const iso = player?.birth_date;
  if (!iso) return null;
  const d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
  return Number.isNaN(d.getTime()) ? null : d;
}

// Idade do atleta. Com data completa é a idade REAL (já fez anos este ano ou
// ainda não); só com o ano é a idade que faz durante o ano civil — que é a
// que conta para o escalão, e a única que os dados sustentam.
//
// `at` é a data a que se quer a idade. Por omissão é hoje, que é o que o clube
// pergunta quase sempre — mas uma medição de 2023 tem de ser lida contra a
// idade que a atleta tinha EM 2023: julgá-la pela idade de hoje muda-lhe a
// faixa de referência por baixo e faz um registo correto passar a "baixo".
export function playerAge(player, at = new Date()) {
  const d = birthDate(player);
  const now = at instanceof Date ? at : new Date(at);
  if (d) {
    let age = now.getFullYear() - d.getFullYear();
    const passou =
      now.getMonth() > d.getMonth() ||
      (now.getMonth() === d.getMonth() && now.getDate() >= d.getDate());
    if (!passou) age -= 1;
    return age >= 0 && age < 120 ? { age, exact: true } : null;
  }
  const y = Number(player?.birth_year);
  if (!y || y < 1900 || y > 2100) return null;
  const age = now.getFullYear() - y;
  return age >= 0 && age < 120 ? { age, exact: false } : null;
}

// Próximo aniversário: a data, quantos dias faltam e que idade faz.
// `days === 0` é hoje. Um 29 de fevereiro em ano comum cai a 1 de março (é o
// que o construtor faz), o que é o comportamento normal dos calendários.
export function nextBirthday(player, from = new Date()) {
  const d = birthDate(player);
  if (!d) return null;
  const hoje = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  let next = new Date(hoje.getFullYear(), d.getMonth(), d.getDate());
  if (next < hoje) next = new Date(hoje.getFullYear() + 1, d.getMonth(), d.getDate());
  const days = Math.round((next - hoje) / 86400000);
  return { date: next, days, turning: next.getFullYear() - d.getFullYear() };
}

// Um aniversário é do CLUBE e vê-se por inteiro, seja quem for que olhe.
// Esteve recortado às equipas de cada um (a regra do `myTeams()`, que vale
// para o trabalho), e o que isso fazia era esconder a Carolina do treinador
// dos infantis que a cruza no pavilhão todas as terças. Dar os parabéns não é
// uma decisão técnica sobre um plantel: é a coisa mais pública que um clube
// faz, e um clube onde só o coordenador sabe que hoje é o dia de alguém não
// dá os parabéns a ninguém. O que continua reservado é **falar em nome do
// clube** — a mensagem de parabéns é só do coordenador (ver
// `views/parabens.js`).
function birthdayScope() {
  return state.players;
}

// A lista de trabalho é outra coisa e mantém o recorte: quem ainda não tem
// data preenchida é uma ficha para alguém corrigir, e as fichas do treinador
// são as das SUAS equipas. Ver os aniversários de todos não é ganhar trabalho
// sobre os plantéis dos outros.
function birthdayWorkScope() {
  if (isClubWide()) return state.players;
  const ids = myTeamIds();
  return state.players.filter((p) => ids.has(p.team_id));
}

// Aniversários dentro dos próximos `days` dias (hoje incluído), do mais
// próximo para o mais distante. `teamId` limita a uma equipa.
export function upcomingBirthdays(days = 30, teamId = null) {
  const out = [];
  for (const player of birthdayScope()) {
    if (teamId && player.team_id !== teamId) continue;
    const next = nextBirthday(player);
    if (!next || next.days > days) continue;
    out.push({ player, team: teamById(player.team_id), ...next });
  }
  return out.sort((a, b) => a.days - b.days || a.player.name.localeCompare(b.player.name, 'pt'));
}

// Todos os aniversários que se conhecem, por ordem do calendário (mês e dia),
// independentemente do ano — é assim que se afixa a lista no balneário.
export function birthdayCalendar(teamId = null) {
  return birthdayScope()
    .filter((p) => (!teamId || p.team_id === teamId) && birthDate(p))
    .map((player) => {
      const d = birthDate(player);
      return {
        player,
        team: teamById(player.team_id),
        date: d,
        month: d.getMonth(),
        day: d.getDate(),
        ...nextBirthday(player),
      };
    })
    .sort((a, b) => a.month - b.month || a.day - b.day || a.player.name.localeCompare(b.player.name, 'pt'));
}

// Quem ainda não tem data de nascimento na ficha. É a lista de trabalho: sem
// ela, "não há aniversários esta semana" e "faltam dez datas por preencher"
// eram indistinguíveis.
export function playersWithoutBirthday(teamId = null) {
  return birthdayWorkScope()
    .filter((p) => (!teamId || p.team_id === teamId) && !birthDate(p))
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt'));
}

// --- O que falta na ficha de um atleta -----------------------------------
//
// Três dados faltavam em quase todas as fichas — foto, data de nascimento e
// fotocópia do CC — e nenhum deles se preenche do lado do clube: estão todos
// do lado da atleta e da família. É esta lista que o portal usa para insistir
// (um cartão fixo enquanto faltar algum) e o Painel para dizer quantas fichas
// estão a meio.

// A coluna `players.photo_path` chega por migração (`supabase/dados-atleta.sql`).
// Mesma regra da data de nascimento: sem a coluna, gravar o caminho rebentava
// a ficha inteira, por isso a app só oferece a foto depois da migração. Um
// clube ainda sem atletas assume-se pronto — é o estado de quem instalou agora.
export function playerPhotoReady() {
  return !state.players.length || 'photo_path' in state.players[0];
}

// O que falta a ESTA ficha, pela ordem do catálogo. `docs: false` desliga a
// pergunta do CC: `player_documents` só é lido pelo coordenador, pela fisio,
// pelo preparador e pela própria atleta — para os outros papéis a lista chega
// VAZIA, e uma lista vazia lida como resposta dizia que o clube inteiro não
// tem fotocópia nenhuma.
export function playerDataGaps(player, { docs = true } = {}) {
  if (!player) return [];
  const gaps = [];
  if (playerPhotoReady() && !player.photo_path) gaps.push('foto');
  if (birthDateReady() && !player.birth_date) gaps.push('nascimento');
  if (docs && !playerHasDoc(player.id, 'cc')) gaps.push('cc');
  return gaps;
}

export function playerHasDoc(playerId, docType) {
  return state.playerDocuments.some((d) => d.player_id === playerId && d.doc_type === docType);
}

// As fichas a meio, do mesmo âmbito dos aniversários (o treinador vê as suas
// equipas, os papéis de âmbito de clube veem tudo). Ordenadas por quem tem
// mais em falta: a ficha sem nada preenchido é a que precisa do telefonema.
export function playersMissingData(teamId = null, opts = {}) {
  return birthdayScope()
    .filter((p) => !teamId || p.team_id === teamId)
    .map((p) => ({ player: p, gaps: playerDataGaps(p, opts) }))
    .filter((r) => r.gaps.length)
    .sort((a, b) => b.gaps.length - a.gaps.length
      || (a.player.name || '').localeCompare(b.player.name || '', 'pt'));
}

// Total angariado = soma do valor do nível dos patrocínios CONFIRMADOS.
// Patrocínios confirmados sem nível contam 0 (não deviam existir, pois a app
// exige nível ao confirmar — mas o cálculo é defensivo na mesma).
export function totalRaised() {
  return state.sponsors
    .filter((s) => s.status === 'confirmado')
    .reduce((sum, s) => sum + (TIER_VALUE[s.tier] || 0), 0);
}

// Nº de contactos em curso (email enviado / a telefonar / em conversação).
export function inProgressCount() {
  return state.sponsors.filter((s) => IN_PROGRESS_STATUSES.includes(s.status)).length;
}

// Quotas por pagar: total em dívida (€) e nº de registos pendentes.
export function quotasOwed() {
  const pendentes = state.quotas.filter((q) => !q.pago);
  const total = pendentes.reduce((sum, q) => sum + Number(q.valor || 0), 0);
  return { total, count: pendentes.length };
}

// Estatística global de presenças nos treinos.
// "Presente" conta presente + atraso (compareceu). Devolve a taxa (0–100),
// o total de registos e a contagem por estado. rate é null se não houver dados.
// A taxa é sempre a das equipas de quem pergunta: para o coordenador é a do
// clube, para o treinador é a dos seus escalões. Uma média que inclui equipas
// que ele não treina não lhe diz nada e não é acionável por ele.
// A comparência é a dos TREINOS da equipa e de mais nada. A musculação tem
// presenças na mesma tabela (é o mesmo gesto e o mesmo ecrã), mas é trabalho de
// outro plantel — o grupo escolhido para aquele horário — e misturá-la aqui
// fazia a taxa da equipa subir ou descer consoante quem o preparador físico
// tivesse chamado ao ginásio. É a mesma razão por que os jogos não entram.
export function attendanceStats() {
  const mine = myEventIdSet();
  const trainingIds = new Set(
    state.events.filter((e) => e.type === 'treino').map((e) => e.id)
  );
  const all = state.attendances.filter(
    (a) => trainingIds.has(a.event_id) && (!mine || mine.has(a.event_id))
  );
  const counts = { presente: 0, atraso: 0, justificado: 0, falta: 0 };
  all.forEach((a) => {
    if (counts[a.status] !== undefined) counts[a.status]++;
  });
  const total = all.length;
  const presentes = counts.presente + counts.atraso;
  const rate = total ? Math.round((presentes / total) * 100) : null;
  return { rate, total, counts };
}

// Nº de equipamentos em mau estado (precisam de atenção).
export function equipmentNeedsAttention() {
  return state.equipment.filter((e) => e.condition === 'mau').length;
}

// Próximos treinos (subconjunto de upcomingEvents só com type 'treino').
export function upcomingTrainings(limit = 5) {
  const now = new Date();
  return state.events
    .filter((e) => e.type === 'treino' && eventDateTime(e) >= now)
    .sort((a, b) => eventDateTime(a) - eventDateTime(b))
    .slice(0, limit);
}

// Data local YYYY-MM-DD (sem conversão para UTC).
function localDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Treinos a precisar de marcação de presenças: os de hoje (sempre) e os
// passados que ainda não têm todos os atletas marcados. Devolve objetos
// enriquecidos { event, total, marked, isToday }, mais urgentes primeiro.
export function trainingsToMark(limit = 6) {
  const now = new Date();
  const todayStr = localDateStr(now);

  const attCount = {};
  state.attendances.forEach((a) => {
    attCount[a.event_id] = (attCount[a.event_id] || 0) + 1;
  });
  const teamSize = (teamId) =>
    teamId ? state.players.filter((p) => p.team_id === teamId).length : 0;

  const list = state.events.filter((e) => {
    if (e.type !== 'treino') return false;
    // O treinador só marca presenças nas SUAS equipas (é também o que o RLS
    // permite): listar-lhe os treinos dos outros escalões só enchia a lista.
    if (!isMyEvent(e)) return false;
    if (e.date === todayStr) return true; // hoje, sempre
    if (eventDateTime(e) < now && e.team_id) {
      const total = teamSize(e.team_id);
      return total > 0 && (attCount[e.id] || 0) < total; // ainda há quem marcar
    }
    return false;
  });

  return list
    .sort((a, b) => eventDateTime(b) - eventDateTime(a))
    .slice(0, limit)
    .map((e) => ({
      event: e,
      total: teamSize(e.team_id),
      marked: attCount[e.id] || 0,
      isToday: e.date === todayStr,
    }));
}

// Quantos patrocínios confirmados existem em cada nível.
export function confirmedByTier() {
  const counts = { ouro: 0, prata: 0, bronze: 0 };
  for (const s of state.sponsors) {
    if (s.status === 'confirmado' && counts[s.tier] !== undefined) counts[s.tier]++;
  }
  return counts;
}

// Quotas por cobrar no mês atual: nº de pendentes (registadas mas não pagas)
// e total em dívida desse mês.
export function quotasThisMonth() {
  const now = new Date();
  const mes = now.getMonth() + 1;
  const ano = now.getFullYear();
  const monthQuotas = state.quotas.filter((q) => q.mes === mes && q.ano === ano);
  const pendentes = monthQuotas.filter((q) => !q.pago);
  const total = pendentes.reduce((s, q) => s + Number(q.valor || 0), 0);
  return { pendentes: pendentes.length, total, mes, ano };
}

// Nº de atletas com avaliação ainda por decidir (review_status 'pendente').
export function pendingReviews() {
  return state.players.filter((p) => (p.review_status || 'pendente') === 'pendente').length;
}

// Nº de prospetos prontos a inscrever no plantel (estado 'confirmado').
export function prospectsReady() {
  return state.prospects.filter((p) => p.status === 'confirmado').length;
}

// Data/hora de um evento como objeto Date (para comparar passado/futuro).
export function eventDateTime(ev) {
  const time = ev.time && /^\d{2}:\d{2}/.test(ev.time) ? ev.time : '00:00';
  return new Date(`${ev.date}T${time}`);
}

// --- Autoavaliação pós-jogo -----------------------------------------------------
// A janela é a mesma do servidor (`self_review_opens` em autoavaliacao.sql):
// abre quando o jogo acaba (hora de fim; sem ela, duas horas depois do
// início; sem hora nenhuma, às 20h) e fecha 12 horas depois. O servidor é
// quem decide; isto só evita desenhar um cartão que já não aceita resposta.
export const SELF_REVIEW_HOURS = 12;
export function selfReviewWindow(ev) {
  const hm = (t) => (t && /^\d{2}:\d{2}/.test(t) ? t.slice(0, 5) : null);
  let opens;
  if (hm(ev.end_time)) opens = new Date(`${ev.date}T${hm(ev.end_time)}:00`);
  else if (hm(ev.time)) opens = new Date(new Date(`${ev.date}T${hm(ev.time)}:00`).getTime() + 2 * 3600 * 1000);
  else opens = new Date(`${ev.date}T20:00:00`);
  return { opens, closes: new Date(opens.getTime() + SELF_REVIEW_HOURS * 3600 * 1000) };
}
// Responde quem foi convocada; sem convocatória, o plantel da equipa.
export function selfReviewEligible(player, ev) {
  if (!player || ev.type !== 'jogo' || !ev.team_id || ev.team_id !== player.team_id) return false;
  const squad = (state.squads || []).find((s) => s.event_id === ev.id);
  if (!squad) return true;
  const rows = (state.squadPlayers || []).filter((sp) => sp.squad_id === squad.id);
  return !rows.length || rows.some((sp) => sp.player_id === player.id);
}
// O jogo cuja autoavaliação está aberta agora para esta atleta (o mais recente).
export function openSelfReviewGame(player, now = new Date()) {
  return (state.events || [])
    .filter((ev) => ev.type === 'jogo' && selfReviewEligible(player, ev))
    .map((ev) => ({ ev, ...selfReviewWindow(ev) }))
    .filter((x) => x.opens <= now && now <= x.closes)
    .sort((a, b) => b.opens - a.opens)[0] || null;
}

// Intervalo horário legível de um evento: "19:00–20:30", "19:00" ou "".
export function eventTimeRange(ev) {
  const s = ev.time ? ev.time.slice(0, 5) : '';
  const e = ev.end_time ? ev.end_time.slice(0, 5) : '';
  if (s && e) return `${s}–${e}`;
  return s || e || '';
}

// Eventos de hoje (qualquer tipo), ordenados por hora.
export function todayEvents() {
  const todayStr = localDateStr(new Date());
  return state.events
    .filter((e) => e.date === todayStr)
    .sort((a, b) => eventDateTime(a) - eventDateTime(b));
}

// Próximos eventos (a partir de agora), ordenados, limitados a `limit`.
export function upcomingEvents(limit = 5) {
  const now = new Date();
  return state.events
    .filter((e) => eventDateTime(e) >= now)
    .sort((a, b) => eventDateTime(a) - eventDateTime(b))
    .slice(0, limit);
}

// Nome legível de uma equipa. O clube é só feminino, por isso o nome é o
// escalão (ex.: "Seniores"), sem qualificador de género.
export function teamName(team) {
  if (!team) return '';
  return team.escalao;
}

export function teamById(id) {
  return state.teams.find((t) => t.id === id) || null;
}

export function coachById(id) {
  return state.coaches.find((c) => c.id === id) || null;
}

// Treinadores de uma equipa, com o respetivo papel. Principal primeiro.
// Devolve [{ coach, role }] já com o objeto do treinador resolvido.
export function teamCoaches(teamId) {
  return state.teamCoaches
    .filter((tc) => tc.team_id === teamId)
    .map((tc) => ({ coach: coachById(tc.coach_id), role: tc.role }))
    .filter((x) => x.coach)
    .sort((a, b) => (a.role === 'principal' ? 0 : 1) - (b.role === 'principal' ? 0 : 1));
}

// Equipas de um treinador, com o papel que ocupa em cada uma.
// Devolve [{ team, role }].
export function coachTeams(coachId) {
  return state.teamCoaches
    .filter((tc) => tc.coach_id === coachId)
    .map((tc) => ({ team: teamById(tc.team_id), role: tc.role }))
    .filter((x) => x.team);
}

// Ficha de treinador (coach) ligada à conta autenticada, se existir.
export function currentCoach() {
  const uid = state.profile?.id;
  return uid ? state.coaches.find((c) => c.user_id === uid) : null;
}

// Equipas do utilizador atual: todas para quem tem âmbito de clube, só as
// suas para o treinador. Sem ficha de treinador vinculada devolve todas — é
// preferível mostrar a mais do que deixar o ecrã vazio a quem acabou de ser
// convidado e ainda não foi ligado a nenhuma equipa.
export function myTeams() {
  if (isClubWide()) return state.teams;
  const coach = currentCoach();
  if (!coach) return state.teams;
  const mine = new Set(coachTeams(coach.id).map((x) => x.team.id));
  return state.teams.filter((t) => mine.has(t.id));
}

// Conjunto de ids das equipas do utilizador atual (para filtrar eventos).
export function myTeamIds() {
  return new Set(myTeams().map((t) => t.id));
}

// Ids dos eventos das minhas equipas. Devolve null para quem tem âmbito de
// clube — nesse caso não há nada a filtrar e evita-se percorrer os eventos.
function myEventIdSet() {
  if (isClubWide()) return null;
  const ids = myTeamIds();
  return new Set(
    state.events.filter((e) => !e.team_id || ids.has(e.team_id)).map((e) => e.id)
  );
}

// Um evento é das minhas equipas? Um evento SEM equipa (ex.: reunião do clube)
// conta para toda a gente — esconder-lho era perder informação do clube.
export function isMyEvent(ev) {
  if (isClubWide()) return true;
  if (!ev.team_id) return true;
  return myTeamIds().has(ev.team_id);
}

// Treinos JÁ PLANEADOS a menos de `days` dias que ainda não têm plano. O plano
// escreve-se antes do treino ou não se escreve — depois do treino é relatório,
// não é plano. Só entram os das minhas equipas.
export function trainingsWithoutPlan(days = 7) {
  const now = new Date();
  const limit = new Date(now.getTime() + days * 24 * 3600 * 1000);
  const withPlan = new Set(
    state.trainingPlans
      // Um plano sem um único bloco é um plano por fazer: a linha existe
      // porque se abriu o ecrã, não porque o treino esteja preparado.
      .filter((p) => state.trainingPlanItems.some((i) => i.plan_id === p.id))
      .map((p) => p.event_id)
  );
  return state.events
    .filter((e) => e.type === 'treino' && isMyEvent(e))
    .filter((e) => {
      const dt = eventDateTime(e);
      return dt >= now && dt <= limit && !withPlan.has(e.id);
    })
    .sort((a, b) => eventDateTime(a) - eventDateTime(b));
}

// Jogos já disputados (das minhas equipas) sem resultado registado. É o
// treinador que regista o resultado depois do jogo — e é a coisa mais fácil de
// esquecer entre o autocarro e a segunda-feira.
export function gamesWithoutResult(limit = 5) {
  const now = new Date();
  const done = new Set(state.gameResults.map((r) => r.event_id));
  return state.events
    .filter((e) => e.type === 'jogo' && isMyEvent(e) && eventDateTime(e) < now && !done.has(e.id))
    .sort((a, b) => eventDateTime(b) - eventDateTime(a))
    .slice(0, limit);
}

// Atletas das minhas equipas que hoje não estão a 100% (limitados, em
// recuperação ou indisponíveis). É a pergunta que se faz ao entrar no
// pavilhão, e estava a três cliques de distância.
export function myUnavailablePlayers() {
  const ids = myTeamIds();
  return state.players
    .filter((p) => (isClubWide() ? true : ids.has(p.team_id)))
    .map((p) => ({ player: p, av: playerAvailability(p.id) }))
    .filter((x) => x.av && x.av.status && x.av.status !== 'apto')
    .sort((a, b) => {
      const rank = { indisponivel: 0, recuperacao: 1, limitado: 2 };
      return (rank[a.av.status] ?? 9) - (rank[b.av.status] ?? 9);
    });
}

// Escalões que o utilizador atual orienta (via a sua ficha de treinador).
// Devolve um Set de strings; vazio se não houver ficha/equipas.
export function currentCoachEscaloes() {
  const coach = currentCoach();
  if (!coach) return new Set();
  return new Set(
    coachTeams(coach.id)
      .map((x) => x.team?.escalao)
      .filter(Boolean)
  );
}

// Estatística de presenças de UM atleta (só treinos passados da sua equipa).
// "Compareceu" = presente + atraso. rate é null se não houver registos.
// Devolve { rate, total, counts, totalTrainings, semRegisto }.
export function playerAttendanceStats(playerId) {
  const player = state.players.find((p) => p.id === playerId);
  const counts = { presente: 0, atraso: 0, justificado: 0, falta: 0 };
  if (!player) return { rate: null, total: 0, counts, totalTrainings: 0, semRegisto: 0 };

  const trainings = state.events.filter(
    (e) => e.type === 'treino' && e.team_id === player.team_id && eventDateTime(e) <= new Date()
  );
  const trainingIds = new Set(trainings.map((t) => t.id));
  const atts = state.attendances.filter(
    (a) => a.player_id === playerId && trainingIds.has(a.event_id)
  );
  atts.forEach((a) => { if (counts[a.status] !== undefined) counts[a.status]++; });

  const total = atts.length;
  const compareceu = counts.presente + counts.atraso;
  const rate = total ? Math.round((compareceu / total) * 100) : null;
  return { rate, total, counts, totalTrainings: trainings.length, semRegisto: trainings.length - total };
}

// Últimos treinos de um atleta, do mais recente para trás, com o estado dele
// em cada um. Uma percentagem de época não diz a ninguém a que faltou — e é o
// detalhe que o atleta reconhece ("faltei na terça") e sobre o qual pode agir.
// `semRegisto` marca os treinos que ninguém chegou a fechar.
export function playerRecentTrainings(playerId, limit = 8) {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return [];

  const byEvent = new Map(
    state.attendances
      .filter((a) => a.player_id === playerId)
      .map((a) => [a.event_id, a])
  );

  return state.events
    .filter(
      (e) => e.type === 'treino' && e.team_id === player.team_id && eventDateTime(e) <= new Date()
    )
    .sort((a, b) => eventDateTime(b) - eventDateTime(a))
    .slice(0, limit)
    .map((ev) => ({ event: ev, attendance: byEvent.get(ev.id) || null }));
}

// Comparência nos últimos N treinos (a forma recente, por oposição à média da
// época). Só conta os treinos com registo — sem isso, um treino por fechar
// contaria como falta e dava um retrato errado.
export function playerRecentForm(playerId, last = 5) {
  const rows = playerRecentTrainings(playerId, last).filter((r) => r.attendance);
  if (!rows.length) return null;
  const compareceu = rows.filter((r) =>
    r.attendance.status === 'presente' || r.attendance.status === 'atraso'
  ).length;
  return { compareceu, total: rows.length, rate: Math.round((compareceu / rows.length) * 100) };
}

// Jogos que ainda vêm e para os quais o atleta foi convocado, do mais próximo
// para o mais distante. Não há estado que devolver: estar na lista é a
// resposta toda.
export function playerUpcomingSquads(playerId, limit = 5) {
  const now = new Date();
  const mySquadIds = new Set(
    state.squadPlayers
      .filter((sp) => sp.player_id === playerId)
      .map((sp) => sp.squad_id)
  );
  const myEventIds = new Set(
    state.squads.filter((s) => mySquadIds.has(s.id)).map((s) => s.event_id)
  );

  return state.events
    .filter((e) => e.type === 'jogo' && myEventIds.has(e.id) && eventDateTime(e) >= now)
    .sort((a, b) => eventDateTime(a) - eventDateTime(b))
    .slice(0, limit);
}

// --- Resultados de jogo --------------------------------------------------

// Resultado final de um jogo (ou null se ainda não foi registado).
export function gameResult(eventId) {
  return state.gameResults.find((r) => r.event_id === eventId) || null;
}

// Parciais de um jogo, por ordem de set.
export function gameSetsOf(eventId) {
  return state.gameSets
    .filter((s) => s.event_id === eventId)
    .sort((a, b) => a.set_number - b.set_number);
}

// Total de pontos disputados num jogo (soma dos parciais dos dois lados).
// É o DENOMINADOR da participação: no voleibol não há relógio, por isso
// "jogou 96 pontos" só diz alguma coisa contra o total do jogo.
// Devolve 0 quando não há parciais — e é por isso que eles importam.
export function gameTotalPoints(eventId) {
  return gameSetsOf(eventId).reduce(
    (sum, s) => sum + (s.points_for || 0) + (s.points_against || 0), 0
  );
}

// Forma recente de uma equipa: os últimos N jogos COM resultado, do mais
// recente para trás, com vitória/derrota já decidida.
export function teamForm(teamId, last = 5) {
  return state.events
    .filter((e) => e.type === 'jogo' && e.team_id === teamId && gameResult(e.id))
    .sort((a, b) => eventDateTime(b) - eventDateTime(a))
    .slice(0, last)
    .map((e) => {
      const r = gameResult(e.id);
      return { event: e, result: r, win: r.sets_for > r.sets_against };
    });
}

// Balanço de uma equipa na época: vitórias, derrotas e sets.
export function teamRecord(teamId) {
  const jogos = state.events.filter(
    (e) => e.type === 'jogo' && e.team_id === teamId && gameResult(e.id)
  );
  let vitorias = 0, derrotas = 0, setsFor = 0, setsAgainst = 0;
  for (const e of jogos) {
    const r = gameResult(e.id);
    setsFor += r.sets_for;
    setsAgainst += r.sets_against;
    if (r.sets_for > r.sets_against) vitorias += 1; else derrotas += 1;
  }
  return { jogos: jogos.length, vitorias, derrotas, setsFor, setsAgainst };
}

// Balanço competitivo do clube (todas as equipas que o utilizador vê — o RLS
// já limitou `state.events`). Junta o total da época com a forma recente,
// porque são perguntas diferentes: "como foi a época" e "como estamos agora".
export function clubRecord(last = 5) {
  const jogos = state.events
    .filter((e) => e.type === 'jogo' && gameResult(e.id))
    .sort((a, b) => eventDateTime(b) - eventDateTime(a));

  let vitorias = 0, derrotas = 0;
  for (const e of jogos) {
    const r = gameResult(e.id);
    if (r.sets_for > r.sets_against) vitorias += 1;
    else if (r.sets_against > r.sets_for) derrotas += 1;
  }

  const recentes = jogos.slice(0, last).map((e) => {
    const r = gameResult(e.id);
    return r.sets_for > r.sets_against;
  });

  return {
    jogos: jogos.length,
    vitorias,
    derrotas,
    taxa: jogos.length ? Math.round((vitorias / jogos.length) * 100) : null,
    recentes,                                        // do mais recente para trás
    recentesV: recentes.filter(Boolean).length,
  };
}

// Comparência nas últimas N janelas de dias, para dar DIREÇÃO ao número.
// Uma percentagem sem comparação é trivia: 71% não diz se está a melhorar ou
// a piorar, e é isso que faz alguém agir.
export function attendanceTrend(days = 30) {
  const now = new Date();
  const ms = days * 86400000;
  const rate = (desde, ate) => {
    const ids = new Set(
      state.events
        .filter((e) => {
          if (e.type !== 'treino') return false;
          if (!isMyEvent(e)) return false;
          const dt = eventDateTime(e);
          return dt >= desde && dt < ate;
        })
        .map((e) => e.id)
    );
    const atts = state.attendances.filter((a) => ids.has(a.event_id));
    if (!atts.length) return null;
    const compareceu = atts.filter((a) => a.status === 'presente' || a.status === 'atraso').length;
    return { rate: Math.round((compareceu / atts.length) * 100), total: atts.length };
  };

  const recente = rate(new Date(now - ms), now);
  const anterior = rate(new Date(now - 2 * ms), new Date(now - ms));
  return {
    recente,
    anterior,
    // Só há variação quando existem dados dos DOIS lados: comparar com o nada
    // dava sempre uma subida imaginária no primeiro mês de uso.
    delta: recente && anterior ? recente.rate - anterior.rate : null,
  };
}

// --- Por equipa (Painel do coordenador) ----------------------------------
// A faixa de números do Painel é do clube inteiro, e uma média do clube
// esconde precisamente a equipa que está a correr mal — é o argumento das
// quedas individuais de comparência, um nível acima. Isto devolve, por
// equipa, o que diz "este escalão precisa de mim": comparência recente e a
// direção dela, treinos por fechar, jogos sem resultado, balanço e quem não
// está a 100%.
//
// A comparência é dos últimos `days` dias e não da época: com a época, um
// escalão que deixou de aparecer em outubro continua com 85% em dezembro.
// A regra das Estatísticas das Presenças ("Por equipa").
export function teamsOverview(days = 30) {
  const now = new Date();
  const ms = days * 86400000;
  const ended = (ev) => {
    const end = ev.end_time && /^\d{2}:\d{2}/.test(ev.end_time)
      ? new Date(`${ev.date}T${ev.end_time.slice(0, 5)}:00`)
      : new Date(eventDateTime(ev).getTime() + 90 * 60 * 1000);
    return end <= now;
  };
  const attsByEvent = new Map();
  state.attendances.forEach((a) => {
    if (!attsByEvent.has(a.event_id)) attsByEvent.set(a.event_id, []);
    attsByEvent.get(a.event_id).push(a);
  });
  const rateOf = (evs) => {
    let total = 0, veio = 0;
    evs.forEach((e) => (attsByEvent.get(e.id) || []).forEach((a) => {
      total += 1;
      if (a.status === 'presente' || a.status === 'atraso') veio += 1;
    }));
    return total ? Math.round((veio / total) * 100) : null;
  };
  const done = new Set(state.gameResults.map((r) => r.event_id));
  const order = escaloes();
  const rank = (t) => { const i = order.indexOf(t.escalao); return i === -1 ? 999 : i; };

  return myTeams()
    .slice()
    .sort((a, b) => rank(a) - rank(b) || teamName(a).localeCompare(teamName(b)))
    .map((t) => {
      const evs = state.events.filter((e) => e.team_id === t.id);
      const treinos = evs.filter((e) => e.type === 'treino' && ended(e));
      const recentes = treinos.filter((e) => eventDateTime(e) >= new Date(now - ms));
      const anteriores = treinos.filter((e) => {
        const dt = eventDateTime(e);
        return dt >= new Date(now - 2 * ms) && dt < new Date(now - ms);
      });
      const pct = rateOf(recentes);
      const antes = rateOf(anteriores);
      const plantel = state.players.filter((p) => p.team_id === t.id);
      const ids = new Set(plantel.map((p) => p.id));
      // Por fechar = acabou e falta registo a alguém do plantel. É a conta de
      // `sessionCounts` nas Presenças, para os dois números baterem certo.
      const porFechar = plantel.length ? treinos.filter((e) =>
        (attsByEvent.get(e.id) || []).filter((a) => ids.has(a.player_id)).length < plantel.length
      ).length : 0;
      const semResultado = evs.filter(
        (e) => e.type === 'jogo' && eventDateTime(e) < now && !done.has(e.id)
      ).length;
      const limitados = plantel.filter((p) => {
        const av = playerAvailability(p.id);
        return av && av.status && av.status !== 'apto';
      }).length;
      return {
        team: t,
        atletas: plantel.length,
        treinos: recentes.length,
        pct,
        // Variação só com dados dos DOIS lados (a regra do `attendanceTrend`).
        delta: pct != null && antes != null ? pct - antes : null,
        porFechar,
        semResultado,
        record: teamRecord(t.id),
        limitados,
      };
    });
}

// Encomendas de equipamento ainda por fechar, do clube inteiro: quem falta
// PAGAR (e quanto, ao preço de hoje) e que famílias ainda não CONFIRMARAM os
// dados. São as duas perguntas das Encomendas, e a conta é a mesma do
// `orderCost` de lá — só tem encomenda quem tem algum tamanho preenchido, e
// os artigos sem preço contam-se à parte em vez de somarem zero.
export function ordersPending() {
  const articles = equipmentArticles();
  const porPagar = [];
  const porConfirmar = [];
  let total = 0;
  let semPreco = 0;
  state.players.forEach((p) => {
    const sizes = playerSizes(p.id);
    if (!Object.keys(sizes).length) return;
    const row = state.playerSizes.find((s) => s.player_id === p.id) || {};
    if (!row.confirmed_at) porConfirmar.push(p);
    if (!row.paid_at) {
      porPagar.push(p);
      articles.forEach((a) => {
        if (!sizes[a.key]) return;
        if (a.price != null) total += Number(a.price) || 0;
        else semPreco += 1;
      });
    }
  });
  return { porPagar, porConfirmar, total, semPreco };
}

// Quotas em dívida HÁ `days` DIAS, para a faixa do Painel dizer se a dívida
// está a crescer ou a encolher. Reconstrói-se das próprias quotas: as que já
// existiam nessa data e ainda não estavam pagas (pagas depois, ou por pagar).
// Uma quota paga sem data de pagamento conta como paga antes — não se inventa
// uma dívida. Sem quotas criadas antes da data não há comparação (null): o
// primeiro mês de uso daria sempre uma "subida" que é só o clube a começar.
export function quotasOwedAt(days = 30) {
  const cutoff = new Date(Date.now() - days * 86400000);
  const antigas = state.quotas.filter((q) => q.created_at && new Date(q.created_at) <= cutoff);
  if (!antigas.length) return null;
  return antigas
    .filter((q) => !q.pago || (q.pago_em && new Date(q.pago_em) > cutoff))
    .reduce((sum, q) => sum + Number(q.valor || 0), 0);
}

// Jogos que se aproximam sem ninguém convocado. A convocatória é trabalho do
// treinador, mas um jogo de sábado sem lista na quinta é o esquecimento que só
// se descobre no pavilhão — e ao coordenador isto é supervisão, como as
// presenças por marcar. Só jogos de uma equipa (um evento do clube não tem
// plantel de onde convocar).
// Quantos convocados tem um jogo (0 = convocatória por fazer).
export function squadCount(eventId) {
  const sq = state.squads.find((s) => s.event_id === eventId);
  return sq ? state.squadPlayers.filter((x) => x.squad_id === sq.id).length : 0;
}

export function gamesWithoutSquad(hours = 72) {
  const now = new Date();
  const limit = new Date(now.getTime() + hours * 3600000);
  const called = new Set(state.squadPlayers.map((x) => x.squad_id));
  const withSquad = new Set(
    state.squads.filter((s) => called.has(s.id)).map((s) => s.event_id)
  );
  return state.events
    .filter((e) => e.type === 'jogo' && e.team_id && isMyEvent(e))
    .filter((e) => { const dt = eventDateTime(e); return dt >= now && dt <= limit; })
    .filter((e) => !withSquad.has(e.id))
    .sort((a, b) => eventDateTime(a) - eventDateTime(b));
}

// --- Queda individual de comparência -------------------------------------
//
// A tendência do clube (`attendanceTrend`) é uma média, e uma média esconde
// exatamente o caso que interessa: o atleta que sempre veio a tudo e deixou de
// vir. Enquanto o plantel inteiro compensa, o número global não mexe — e
// quando mexe já é tarde.

const DROP_DEFAULTS = {
  drop_recentes: 5,      // treinos da janela recente
  drop_base_min: 60,     // comparência anterior a partir da qual havia hábito
  drop_pontos: 30,       // queda (em pontos) a partir da qual se assinala
  drop_faltas_seguidas: 3,
};

export function dropThresholds() {
  const out = {};
  for (const [k, fallback] of Object.entries(DROP_DEFAULTS)) {
    const v = Number(state.settings?.[k]);
    out[k] = Number.isFinite(v) && v > 0 ? v : fallback;
  }
  return out;
}

// Queda de comparência de UM atleta: compara os últimos N treinos COM registo
// com os anteriores. Devolve null quando não há dados dos dois lados — sem
// termo de comparação não há queda, há só um número.
//
// Conta também as faltas seguidas mais recentes: três seguidas são um sinal
// mesmo quando a média da época ainda está alta, porque a média demora a cair.
export function playerAttendanceDrop(playerId) {
  const t = dropThresholds();
  const rows = playerRecentTrainings(playerId, t.drop_recentes * 3)
    .filter((r) => r.attendance);                  // treinos por fechar não contam
  if (rows.length < t.drop_recentes + 2) return null;

  const compareceu = (r) =>
    r.attendance.status === 'presente' || r.attendance.status === 'atraso';

  // `playerRecentTrainings` vem do mais recente para trás.
  const recentes = rows.slice(0, t.drop_recentes);
  const anteriores = rows.slice(t.drop_recentes);
  const taxa = (list) => Math.round((list.filter(compareceu).length / list.length) * 100);

  const recente = taxa(recentes);
  const anterior = taxa(anteriores);

  let seguidas = 0;
  for (const r of rows) {
    if (compareceu(r)) break;
    if (r.attendance.status === 'falta') seguidas += 1;
    else break;                                    // uma justificada quebra a série
  }

  return {
    recente,
    anterior,
    delta: recente - anterior,
    faltasSeguidas: seguidas,
    treinosRecentes: recentes.length,
    treinosAnteriores: anteriores.length,
  };
}

// Atletas cuja comparência caiu, do caso mais grave para o menos.
// Dois motivos entram na lista, e são coisas diferentes:
//   'queda'    — vinha e deixou de vir (o hábito quebrou-se)
//   'seguidas' — faltou às últimas N seguidas (ainda pode ter média alta)
export function attendanceDrops(limit = 5) {
  const t = dropThresholds();
  const out = [];
  for (const p of state.players) {
    const d = playerAttendanceDrop(p.id);
    if (!d) continue;

    const queda = d.anterior >= t.drop_base_min && d.delta <= -t.drop_pontos;
    const seguidas = d.faltasSeguidas >= t.drop_faltas_seguidas;
    if (!queda && !seguidas) continue;

    out.push({
      player: p,
      team: teamById(p.team_id),
      motivo: queda ? 'queda' : 'seguidas',
      ...d,
    });
  }
  // A queda de hábito ordena-se pela magnitude; as faltas seguidas ficam
  // ordenadas entre si pelo número de faltas.
  return out
    .sort((a, b) => (a.delta - b.delta) || (b.faltasSeguidas - a.faltasSeguidas))
    .slice(0, limit);
}

// --- Histórico de lesões --------------------------------------------------
//
// Os episódios clínicos acumulam-se e nunca são lidos em conjunto. Duas
// perguntas que o fisioterapeuta faz e que os dados já respondem: quanto tempo
// demora a alta, e quais são as zonas que voltam sempre.

// Dias entre a lesão e a alta de um episódio (null se faltar alguma data).
export function episodeReturnDays(ep) {
  if (!ep.injury_date || !ep.discharge_date) return null;
  const dias = Math.round(
    (new Date(ep.discharge_date) - new Date(ep.injury_date)) / 86400000
  );
  return dias >= 0 ? dias : null;                  // datas trocadas não contam
}

// Estatística de lesões por zona do corpo, da zona mais problemática para a
// menos. `recidivas` conta os atletas com MAIS DO QUE UM episódio na mesma
// zona — é o número que diz se a alta está a ser dada cedo demais.
export function injuryStats() {
  const zonas = new Map();
  for (const ep of state.clinicalEpisodes) {
    const zona = (ep.body_area || '').trim() || 'Sem zona indicada';
    if (!zonas.has(zona)) zonas.set(zona, { zona, episodios: 0, porAtleta: new Map(), dias: [], ativos: 0 });
    const z = zonas.get(zona);
    z.episodios += 1;
    z.porAtleta.set(ep.player_id, (z.porAtleta.get(ep.player_id) || 0) + 1);
    if (ep.status !== 'alta') z.ativos += 1;
    const d = episodeReturnDays(ep);
    if (d != null) z.dias.push(d);
  }

  return [...zonas.values()]
    .map((z) => ({
      zona: z.zona,
      episodios: z.episodios,
      atletas: z.porAtleta.size,
      // Atletas que lesionaram a MESMA zona mais do que uma vez.
      recidivas: [...z.porAtleta.values()].filter((n) => n > 1).length,
      ativos: z.ativos,
      // Média só sobre os episódios com alta e com as duas datas: incluir os
      // que ainda decorrem daria um tempo de retorno artificialmente curto.
      diasMedios: z.dias.length
        ? Math.round(z.dias.reduce((s, d) => s + d, 0) / z.dias.length)
        : null,
      comAlta: z.dias.length,
    }))
    .sort((a, b) => b.recidivas - a.recidivas || b.episodios - a.episodios);
}

// Resumo do histórico de lesões de um atleta: total, em curso, zonas que se
// repetiram e tempo médio até à alta.
export function playerInjurySummary(playerId) {
  const eps = state.clinicalEpisodes.filter((e) => e.player_id === playerId);
  const porZona = new Map();
  const dias = [];
  for (const ep of eps) {
    const zona = (ep.body_area || '').trim();
    if (zona) porZona.set(zona, (porZona.get(zona) || 0) + 1);
    const d = episodeReturnDays(ep);
    if (d != null) dias.push(d);
  }
  return {
    total: eps.length,
    emCurso: eps.filter((e) => e.status !== 'alta').length,
    zonasRepetidas: [...porZona.entries()].filter(([, n]) => n > 1).map(([z, n]) => ({ zona: z, n })),
    diasMedios: dias.length ? Math.round(dias.reduce((s, d) => s + d, 0) / dias.length) : null,
  };
}

// Participação de um atleta em jogo: pontos que jogou sobre os pontos
// disputados nos jogos em que a equipa dele teve resultado com parciais.
// `share` é null quando não há denominador (sem parciais registados) — é
// preferível não mostrar nada a mostrar uma percentagem inventada.
export function playerGameShare(playerId) {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return { jogados: 0, totais: 0, share: null, jogos: 0 };

  const jogos = state.events.filter((e) => e.type === 'jogo' && e.team_id === player.team_id);
  let jogados = 0, totais = 0, contados = 0;
  for (const e of jogos) {
    const total = gameTotalPoints(e.id);
    if (!total) continue; // sem parciais não há denominador

    // Um jogo onde a participação NUNCA foi preenchida não conta. Contá-lo
    // como "zero pontos" seria penalizar o atleta pelo registo que o treinador
    // ainda não fez — e no início de uma época isso é quase toda a gente.
    // Quando há registo de alguém, quem não tem linha é porque não jogou.
    const temRegisto = state.gameMinutes.some((g) => g.event_id === e.id);
    if (!temRegisto) continue;

    const gm = state.gameMinutes.find((g) => g.event_id === e.id && g.player_id === playerId);
    // Não se pode jogar mais pontos do que os que o jogo teve. Um valor acima
    // disso é engano de digitação; limitá-lo evita percentagens impossíveis
    // (e um "222%" a passar por análise).
    jogados += Math.min(gm?.points || 0, total);
    totais += total;
    contados += 1;
  }
  return {
    jogados,
    totais,
    jogos: contados,
    share: totais ? Math.round((jogados / totais) * 100) : null,
  };
}

// --- Cruzamento treino × jogo -------------------------------------------
//
// O atleta que vai a tudo e joga pouco é dos sinais mais precoces de
// desistência na formação — e é invisível se se olhar para presenças e para
// minutos/pontos em separado, que é como estavam até aqui.
//
// O que isto NÃO é: um juízo sobre o treinador. Um sub-16 pode ter razões
// legítimas para não pôr alguém a jogar. O que a lista faz é obrigar a que
// seja uma decisão consciente, em vez de uma coisa que simplesmente acontece
// e de que só se dá conta quando o atleta sai.

// Limiares, configuráveis nas Definições. Os valores por omissão são
// deliberadamente exigentes: uma lista que assinala meio plantel deixa de ser
// lida à terceira semana. E sem dados que cheguem qualquer conclusão é ruído —
// um atleta com 2 treinos e 1 jogo não diz nada a ninguém.
const GAP_DEFAULTS = {
  gap_presenca_min: 80,  // comparência a partir da qual "vem sempre"
  gap_jogo_max: 25,      // participação abaixo da qual "quase não joga"
  gap_min_treinos: 5,
  gap_min_jogos: 3,
};

export function gapThresholds() {
  const out = {};
  for (const [k, fallback] of Object.entries(GAP_DEFAULTS)) {
    const v = Number(state.settings?.[k]);
    out[k] = Number.isFinite(v) && v >= 0 ? v : fallback;
  }
  return out;
}

// Atletas que treinam muito e jogam pouco, do caso mais gritante para o menos.
// Só entram atletas com registos suficientes dos DOIS lados — e a participação
// só é calculável em jogos com parciais (são eles o denominador).
export function trainingVsPlayingGaps(limit = 5) {
  const t = gapThresholds();
  const out = [];
  for (const p of state.players) {
    const att = playerAttendanceStats(p.id);
    if (att.rate == null || att.total < t.gap_min_treinos) continue;

    const share = playerGameShare(p.id);
    if (share.share == null || share.jogos < t.gap_min_jogos) continue;

    if (att.rate >= t.gap_presenca_min && share.share <= t.gap_jogo_max) {
      out.push({
        player: p,
        team: teamById(p.team_id),
        presenca: att.rate,
        participacao: share.share,
        treinos: att.total,
        jogos: share.jogos,
        gap: att.rate - share.share,
      });
    }
  }
  return out.sort((a, b) => b.gap - a.gap).slice(0, limit);
}

// --- Respostas do atleta a eventos --------------------------------------

// Até quando é que o atleta ainda pode responder a este evento, e se a janela
// já fechou. O treino fecha 6 horas antes de começar (ver RESPONSE_LEAD_HOURS);
// o jogo aceita até ao apito.
//
// O servidor valida o mesmo prazo (`respond_to_event`): isto aqui é só para o
// portal não oferecer um botão que vai levar com um erro.
export function eventResponseWindow(ev) {
  const start = eventDateTime(ev);
  const lead = RESPONSE_LEAD_HOURS[ev.type] ?? DEFAULT_RESPONSE_LEAD_HOURS;
  const deadline = new Date(start.getTime() - lead * 3600000);
  return {
    deadline,
    lead,
    open: deadline > new Date(),
    started: start <= new Date(),
  };
}

// Um atleta só responde aos eventos da SUA equipa. O `respond_to_event`
// recusa os outros ("Este evento não é da tua equipa") e um evento de clube
// (`team_id` nulo) é visível a toda a gente precisamente por não ser de
// ninguém — o RLS de `events` deixa-o passar a todos. Sem esta verificação o
// portal desenhava botões cuja única função era dar erro ao serem carregados,
// que é o oposto do que a janela de resposta faz questão de evitar.
// A comparação é a mesma do servidor (`is distinct from`): sem equipa de um
// lado e sem equipa do outro continua a ser a mesma coisa.
//
// A musculação acrescenta uma condição: ser da equipa não chega, é preciso
// estar NO GRUPO daquele horário. Uma atleta da equipa que não foi escolhida
// para a sessão das 19h não tem o que responder — e responder-lhe "vou" seria
// aparecer a um treino onde não há banco para ela.
export function canRespondToEvent(player, ev) {
  if (!player || !ev) return false;
  if ((ev.team_id ?? null) !== (player.team_id ?? null)) return false;
  if (isPickedEvent(ev)) return isEventParticipant(player.id, ev.id);
  return true;
}

// --- Plantel de um evento --------------------------------------------------

// Quem entra num evento. Para quase todos é a EQUIPA; para a musculação são os
// atletas escolhidos para aquele horário (`event_players`).
//
// Existe uma função só porque a pergunta é uma só, feita em cinco ecrãs: quem
// marco presente, quem conto para a taxa, a quem mostro isto no portal, quem
// aviso. Com a regra escrita cinco vezes, bastava um deles ficar para trás
// para uma atleta aparecer num sítio e não no outro.
export function eventRoster(ev) {
  if (!ev) return [];
  const byNumber = (a, b) => (Number(a.number) || 999) - (Number(b.number) || 999);
  if (isPickedEvent(ev)) {
    const ids = new Set(
      state.eventPlayers.filter((ep) => ep.event_id === ev.id).map((ep) => ep.player_id)
    );
    return state.players.filter((p) => ids.has(p.id)).sort(byNumber);
  }
  if (!ev.team_id) return [];
  return state.players.filter((p) => p.team_id === ev.team_id).sort(byNumber);
}

// Ids dos atletas escolhidos para um evento (a lista crua, sem passar pelas
// fichas — serve para pré-marcar o formulário).
export function eventPlayerIds(eventId) {
  return state.eventPlayers
    .filter((ep) => ep.event_id === eventId)
    .map((ep) => ep.player_id);
}

export function isEventParticipant(playerId, eventId) {
  return state.eventPlayers.some(
    (ep) => ep.event_id === eventId && ep.player_id === playerId
  );
}

// Sessões de musculação de uma equipa (todas, se `teamId` for vazio), da mais
// recente para trás. É a lista do preparador físico: o ginásio trabalha-se por
// horários e não por escalões, mas escolhe-se sempre dentro de um.
export function musculacaoSessions(teamId = '') {
  return state.events
    .filter((e) => e.type === 'musculacao' && (!teamId || e.team_id === teamId))
    .sort((a, b) => eventDateTime(b) - eventDateTime(a));
}

// As presenças de uma sessão, por atleta (mapa player_id -> linha).
export function eventAttendanceMap(eventId) {
  const map = {};
  state.attendances
    .filter((a) => a.event_id === eventId)
    .forEach((a) => { map[a.player_id] = a; });
  return map;
}

// Um evento diz respeito a este atleta? É o recorte do portal e o mesmo que o
// servidor aplica: a equipa dela (ou o clube inteiro) e, na musculação, só se
// estiver no grupo.
export function isPlayerEvent(player, ev) {
  if (!player || !ev) return false;
  if (isPickedEvent(ev)) return isEventParticipant(player.id, ev.id);
  return ev.team_id == null || ev.team_id === player.team_id;
}

// O que um atleta respondeu a um evento (ou null se ainda não respondeu).
export function playerEventResponse(playerId, eventId) {
  return state.eventResponses.find(
    (r) => r.player_id === playerId && r.event_id === eventId
  ) || null;
}

// Resumo das respostas a um evento, para o treinador saber com quem conta:
// contagens por resposta, quem avisou que não vai (com o motivo) e quantos
// nem responderam. `semResposta` conta sobre o plantel da equipa do evento.
export function eventResponseSummary(eventId) {
  const ev = state.events.find((e) => e.id === eventId);
  const counts = { vou: 0, nao_vou: 0 };
  if (!ev) return { counts, ausentes: [], semResposta: 0 };

  // Quem "devia" ter respondido é o plantel do EVENTO — na musculação, só o
  // grupo daquele horário. Contar a equipa toda dava vinte "sem resposta" num
  // treino de oito.
  const squad = eventRoster(ev);
  const byPlayer = new Map(
    state.eventResponses.filter((r) => r.event_id === eventId).map((r) => [r.player_id, r])
  );

  const ausentes = [];
  let semResposta = 0;
  for (const p of squad) {
    const r = byPlayer.get(p.id);
    if (!r) { semResposta += 1; continue; }
    if (counts[r.response] !== undefined) counts[r.response] += 1;
    if (r.response === 'nao_vou') ausentes.push({ player: p, note: r.note });
  }
  return { counts, ausentes, semResposta };
}

// --- Departamento Médico / Fisioterapia ---------------------------------

// Episódios clínicos de UM atleta, do mais recente para o mais antigo
// (ativos/em recuperação antes dos que têm alta, depois por data de lesão).
export function playerEpisodes(playerId) {
  const rank = { ativo: 0, recuperacao: 1, alta: 2 };
  return state.clinicalEpisodes
    .filter((e) => e.player_id === playerId)
    .sort((a, b) => {
      const r = (rank[a.status] ?? 9) - (rank[b.status] ?? 9);
      if (r !== 0) return r;
      return (b.injury_date || b.created_at || '').localeCompare(a.injury_date || a.created_at || '');
    });
}

// Sessões de um episódio, da mais recente para a mais antiga.
export function episodeSessions(episodeId) {
  return state.clinicalSessions
    .filter((s) => s.episode_id === episodeId)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

// Episódio "ativo" de um atleta (ativo ou em recuperação), se existir.
export function activeEpisode(playerId) {
  return state.clinicalEpisodes.find(
    (e) => e.player_id === playerId && (e.status === 'ativo' || e.status === 'recuperacao')
  ) || null;
}

// Nº de atletas com um episódio em curso (ativo ou em recuperação).
export function injuredCount() {
  const ids = new Set(
    state.clinicalEpisodes
      .filter((e) => e.status === 'ativo' || e.status === 'recuperacao')
      .map((e) => e.player_id)
  );
  return ids.size;
}

// Atendimentos de UM atleta, ordenados por data/hora.
export function playerAppointments(playerId) {
  return state.appointments
    .filter((a) => a.player_id === playerId)
    .sort((a, b) => apptDateTime(a) - apptDateTime(b));
}

// Data/hora de um atendimento como Date (para ordenar/comparar).
export function apptDateTime(ap) {
  const time = ap.time && /^\d{2}:\d{2}/.test(ap.time) ? ap.time : '00:00';
  return new Date(`${ap.date}T${time}`);
}

// Próximos atendimentos (a partir de agora), agendados, ordenados.
export function upcomingAppointments(limit = 8) {
  const now = new Date();
  return state.appointments
    .filter((a) => a.status === 'agendado' && apptDateTime(a) >= now)
    .sort((a, b) => apptDateTime(a) - apptDateTime(b))
    .slice(0, limit);
}

// --- Plano de recuperação -------------------------------------------------

// Os exercícios de um episódio, pela ordem em que a fisio os montou.
export function episodeRehab(episodeId) {
  return (state.rehabExercises || [])
    .filter((r) => r.episode_id === episodeId)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
}

// O plano da própria atleta (portal). Não filtra por episódio: o RLS já só
// lhe entrega os exercícios dos episódios EM CURSO, e por isso o plano
// desaparece sozinho no dia da alta. Com duas lesões ao mesmo tempo — um
// tornozelo e um ombro — os exercícios vêm todos, que é o que ela tem para
// fazer; separá-los por lesão era pedir-lhe que percebesse a diferença.
export function myRehabPlan() {
  return (state.rehabExercises || []).slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
}

// Os atendimentos da PRÓPRIA atleta que ainda estão para vir (portal).
// As colunas vêm da RPC com outro nome (`ap_date`/`ap_time`): `date` e `time`
// são palavras reservadas do SQL e uma função que as devolva obriga a citar
// tudo à volta.
//
// Conta o dia inteiro, e não a hora: um atendimento às 18h30 ainda é o
// compromisso de hoje às 19h — a atleta pode estar atrasada, e é precisamente
// aí que ela abre o telemóvel para confirmar a que horas era.
export function myUpcomingAppointments() {
  const hoje = localDateStr(new Date());
  return (state.myAppointments || [])
    .filter((a) => a.status === 'agendado' && a.ap_date >= hoje)
    .sort((a, b) => String(a.ap_date).localeCompare(String(b.ap_date))
      || String(a.ap_time || '').localeCompare(String(b.ap_time || '')));
}

// --- Pedidos de fisioterapia ---------------------------------------------

// Pedidos de UM atleta, do mais recente para trás.
export function playerPhysioRequests(playerId) {
  return state.physioRequests
    .filter((r) => r.player_id === playerId)
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
}

// O pedido ainda vivo de um atleta (por triar ou já agendado), se houver.
// É o que impede o treinador de pedir duas vezes a mesma coisa: sem isto, uma
// queixa que demora duas semanas a resolver-se acaba com três pedidos iguais
// na fila, e a fisio passa a triar duplicados em vez de atletas.
export function openPhysioRequest(playerId) {
  return playerPhysioRequests(playerId).find((r) => PHYSIO_REQUEST_OPEN.includes(r.status)) || null;
}

// Os pedidos ainda vivos no ÂMBITO de quem olha — as equipas do treinador, o
// clube inteiro para os outros papéis. É o que o painel do treinador precisa
// de mostrar: a Rita já foi avisada à fisio e está à espera, mesmo que a
// disponibilidade dela ainda diga "apto" (a fisio ainda não lhe tocou).
export function myOpenPhysioRequests() {
  const ids = myTeamIds();
  const byId = Object.fromEntries(state.players.map((p) => [p.id, p]));
  return state.physioRequests
    .filter((r) => PHYSIO_REQUEST_OPEN.includes(r.status))
    .map((r) => ({ request: r, player: byId[r.player_id] }))
    .filter((x) => x.player && (isClubWide() || ids.has(x.player.team_id)))
    .sort((a, b) =>
      (PHYSIO_TRAINING_ORDER[a.request.training] ?? 9) - (PHYSIO_TRAINING_ORDER[b.request.training] ?? 9)
    );
}

// O clube tem fisioterapeuta com conta? Só o coordenador carrega `profiles`,
// e é ele quem faz a pergunta: num clube sem fisio é ELE quem tria, e a fila
// tem de lhe aparecer no painel. Com fisio, a fila é dela — pôr-lha ao
// coordenador era dar-lhe o trabalho de outra pessoa todos os dias. É a
// mesma regra do `team_trainer_user_ids` nas respostas a eventos.
export function clubHasFisio() {
  return (state.profiles || []).some((p) => p.role === 'fisioterapeuta');
}

// A fila da triagem: o que está por ver, com quem está parado à frente. A
// data de entrada desempata — entre duas atletas paradas, a que espera há
// mais tempo vai primeiro.
export function pendingPhysioRequests() {
  return state.physioRequests
    .filter((r) => r.status === 'novo')
    .sort((a, b) =>
      (PHYSIO_TRAINING_ORDER[a.training] ?? 9) - (PHYSIO_TRAINING_ORDER[b.training] ?? 9)
      || String(a.created_at || '').localeCompare(String(b.created_at || ''))
    );
}

// Deteta treinos/jogos da equipa do atleta que se sobrepõem ao intervalo de um
// atendimento (mesmo dia e horas a cruzar). Serve para avisar de conflitos.
// `ignoreId` permite excluir o próprio atendimento ao editar.
export function appointmentConflicts(playerId, date, time, endTime) {
  const player = state.players.find((p) => p.id === playerId);
  if (!player || !date) return [];
  const start = time ? toMinutes(time) : null;
  const end = endTime ? toMinutes(endTime) : null;

  return state.events.filter((ev) => {
    if (ev.date !== date) return false;
    if (ev.team_id !== player.team_id) return false; // só eventos da sua equipa
    // Sem horas em qualquer dos lados → conflito de dia (aviso na mesma).
    if (start === null || !ev.time) return true;
    const evStart = toMinutes(ev.time);
    const evEnd = ev.end_time ? toMinutes(ev.end_time) : evStart + 90;
    const apEnd = end !== null ? end : start + 60;
    return start < evEnd && apEnd > evStart; // sobreposição de intervalos
  });
}

function toMinutes(t) {
  const [h, m] = String(t).slice(0, 5).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

// --- Gestão financeira ---------------------------------------------------

// Resumo financeiro: receitas e despesas do livro-razão + quotas recebidas
// (mensalidades pagas, geridas no módulo Quotas) para uma imagem completa sem
// duplicar lançamentos. `balance` fica só com o livro-razão (retrocompatível);
// `totalIncome`/`totalBalance` incluem as quotas.
export function financialSummary() {
  let income = 0;
  let expenses = 0;
  state.financialEntries.forEach((e) => {
    const v = Number(e.amount) || 0;
    if (e.type === 'receita') income += v;
    else expenses += v;
  });
  const quotas = (state.quotas || []).reduce(
    (s, q) => s + (q.pago ? Number(q.valor || 0) : 0),
    0
  );
  return {
    income,
    expenses,
    quotas,
    balance: income - expenses,
    totalIncome: income + quotas,
    totalBalance: income + quotas - expenses,
  };
}

// --- Preparação Física ---------------------------------------------------

export function physicalProfile(playerId) {
  return state.physicalProfiles.find((p) => p.player_id === playerId) || null;
}

export function playerMedicalHistory(playerId) {
  return state.medicalHistory.find((m) => m.player_id === playerId) || null;
}

// Disponibilidade do atleta (resumo visível à equipa técnica). null se nunca
// foi definida (assume-se "apto" na interface).
export function playerAvailability(playerId) {
  return state.availability.find((a) => a.player_id === playerId) || null;
}

// Índice de massa corporal a partir do perfil físico (kg / m²). null se faltar
// altura ou peso.
export function bmi(playerId) {
  const prof = physicalProfile(playerId);
  const h = Number(prof?.height_cm);
  const w = Number(prof?.weight_kg);
  if (!h || !w) return null;
  const m = h / 100;
  return Math.round((w / (m * m)) * 10) / 10;
}

// Testes físicos de UM atleta, do mais recente para o mais antigo.
export function playerTests(playerId) {
  return state.physicalTests
    .filter((t) => t.player_id === playerId)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

// Nome de um teste: a etiqueta livre quando é do tipo "outro", senão a do
// catálogo. Vive aqui (e não na vista) porque a evolução agrupa por ele.
export function testName(t) {
  return t.type === 'outro' && t.label ? t.label : (PHYSICAL_TEST_LABEL[t.type] || t.type);
}

// --- Valores de referência de um teste físico ------------------------------

// O sexo de um atleta lê-se da EQUIPA (`teams.gender`) — é lá que existe, e
// não na ficha. Um atleta sem equipa reconhecível não tem sexo conhecido, e
// prefere-se não ter referência a escolher uma tabela à sorte.
export function playerGender(player) {
  const team = teamById(player?.team_id);
  return team?.gender || null;
}

// A faixa de referência que se aplica a ESTE atleta neste teste. Devolve:
//   • null            — o teste não tem tabela nenhuma (o caso normal). A app
//                       cala-se: não há nada a dizer e dizer "sem referência"
//                       em dez linhas de cada ficha era ruído.
//   • { reason }      — há tabela, mas não para este caso (sexo, idade em
//                       falta, idade fora do que a tabela cobre). Diz-se, e
//                       diz-se PORQUÊ: é a diferença entre a app não saber e o
//                       preparador achar que ela se enganou.
//   • { band, … }     — a faixa, com a fonte para se mostrar ao lado.
export function testReference(type, player, at = new Date()) {
  const gender = playerGender(player);
  // Sem sexo conhecido não há tabela possível — mas também não há nada a
  // dizer sobre um teste que não tem tabela nenhuma, em nenhum sexo.
  const anyTable = testReferenceTable(type, 'F') || testReferenceTable(type, 'M');
  if (!anyTable) return null;

  const table = gender ? testReferenceTable(type, gender) : null;
  if (!table) return { source: anyTable.source, reason: 'sexo', gender };

  const a = playerAge(player, at);
  if (!a) return { source: table.source, reason: 'idade' };

  const band = (table.bands || []).find(
    (b) => a.age >= b.from && (b.to == null || a.age <= b.to)
  );
  if (!band) return { source: table.source, reason: 'faixa', age: a };

  return { source: table.source, note: table.note, custom: table.custom, band, age: a, gender };
}

// A tabela em vigor para um teste e um sexo: a do CLUBE se existir, senão a
// que a app traz no código. Mesmo padrão dos escalões, das posições e dos
// artigos de equipamento — o clube sobrepõe-se, e quem não configurou nada
// continua a ter a referência de origem em vez de nada.
//
// Devolve sempre a mesma forma (`{ bands, source, note, custom }`), para quem
// a lê não ter de saber de onde veio. `custom` é o que distingue as duas — o
// editor precisa de saber se está a mostrar a tabela do clube ou a de origem.
export function testReferenceTable(type, gender) {
  const own = state.testReferences.find(
    (r) => r.type === type && r.gender === gender
  );
  if (own) {
    const bands = Array.isArray(own.bands) ? own.bands : [];
    // Uma tabela do clube SEM faixas não é uma tabela: é uma linha vazia que
    // alguém gravou a meio. Vale mais recorrer à de origem do que responder
    // "sem referência para esta idade" a todas as idades.
    if (bands.length) {
      return { bands, source: own.source, note: own.note, custom: true, id: own.id };
    }
  }
  const builtIn = TEST_REFERENCES[type];
  const bands = builtIn?.[gender];
  if (!bands || !bands.length) return null;
  return { bands, source: builtIn.source, note: builtIn.note, custom: false };
}

// Testes que podem ter referência (todos menos o "Outro", que é etiqueta
// livre: uma tabela para "Outro" aplicar-se-ia a coisas diferentes com o mesmo
// nome).
export function referenceableTests() {
  return PHYSICAL_TEST_TYPES.filter((t) => t.key !== 'outro');
}

// Valida um conjunto de faixas antes de o gravar. Devolve uma lista de erros
// em PT (vazia = está bom).
//
// As sobreposições são recusadas e não corrigidas: com duas faixas a cobrir os
// 20 anos, a procura fica-se pela primeira que encontra — a mesma atleta seria
// lida por uma referência ou por outra conforme a ordem em que foram
// escritas, e isso não se vê em lado nenhum até alguém reparar no número
// errado.
export function validateBands(bands) {
  const errors = [];
  if (!bands.length) {
    errors.push('A tabela precisa de pelo menos uma faixa etária.');
    return errors;
  }

  bands.forEach((b, i) => {
    const n = i + 1;
    if (!Number.isFinite(b.from)) errors.push(`Faixa ${n}: falta a idade inicial.`);
    if (b.to != null && !Number.isFinite(b.to)) errors.push(`Faixa ${n}: idade final inválida.`);
    if (b.to != null && Number.isFinite(b.from) && b.to < b.from) {
      errors.push(`Faixa ${n}: a idade final é menor do que a inicial.`);
    }
    if (!Number.isFinite(b.min) || !Number.isFinite(b.max)) {
      errors.push(`Faixa ${n}: faltam os valores mínimo e máximo.`);
    } else if (b.max < b.min) {
      errors.push(`Faixa ${n}: o máximo é menor do que o mínimo.`);
    }
  });
  if (errors.length) return errors;

  const abertas = bands.filter((b) => b.to == null);
  if (abertas.length > 1) {
    errors.push('Só pode haver uma faixa sem idade final ("X anos ou mais").');
  }

  const ordenadas = [...bands].sort((a, b) => a.from - b.from);
  for (let i = 1; i < ordenadas.length; i++) {
    const anterior = ordenadas[i - 1];
    const atual = ordenadas[i];
    if (anterior.to == null || atual.from <= anterior.to) {
      errors.push(
        `As faixas ${bandAgeText(anterior)} e ${bandAgeText(atual)} sobrepõem-se.`
      );
      break;
    }
  }
  return errors;
}

// Onde cai um valor em relação à faixa — POSICIONALMENTE, sem juízo:
// 'abaixo' | 'dentro' | 'acima'. O juízo faz-se a seguir, e depende do teste.
export function testPosition(value, band) {
  if (value == null || !band) return null;
  const v = Number(value);
  if (!Number.isFinite(v)) return null;
  if (v < band.min) return 'abaixo';
  if (v > band.max) return 'acima';
  return 'dentro';
}

// Como se LÊ essa posição. Não é o sinal do número que decide: 28 kgf acima da
// faixa é força a mais (bom), mas 4,2 s acima da faixa num sprint é tempo a
// mais (mau). Quem sabe qual é o lado bom é o `better` do teste — a mesma
// regra que o `playerTestProgress` já usa para a variação.
//
// Com `better` nulo (o IMC) não se diz "baixo" nem "forte": diz-se onde caiu e
// mais nada. Um IMC acima da média pode ser massa muscular ganha, e chamar-lhe
// fraco seria dizer uma coisa que os dados não sustentam.
export function testLevel(type, value, band) {
  const pos = testPosition(value, band);
  if (!pos) return null;
  if (pos === 'dentro') return { key: 'normal', ...TEST_REFERENCE_LEVELS.normal, position: pos };

  const better = PHYSICAL_TEST_BETTER[type];
  if (better == null) {
    return {
      key: pos,
      label: pos === 'abaixo' ? 'Abaixo da média' : 'Acima da média',
      badge: 'muted',
      position: pos,
    };
  }
  const good = (better === 'up' && pos === 'acima') || (better === 'down' && pos === 'abaixo');
  const key = good ? 'forte' : 'baixo';
  return { key, ...TEST_REFERENCE_LEVELS[key], position: pos };
}

// Tudo junto, que é como as vistas precisam: a faixa deste atleta e onde o
// valor caiu lá dentro.
export function testReading(type, value, player, at = new Date()) {
  const ref = testReference(type, player, at);
  if (!ref || !ref.band) return ref;
  return { ...ref, level: testLevel(type, value, ref.band) };
}

// A leitura de uma medição já gravada, contra a idade que a atleta tinha nesse
// dia (ver `playerAge`).
export function testRowReading(test, player) {
  if (!test) return null;
  const at = test.date ? new Date(`${test.date}T00:00:00`) : new Date();
  return testReading(test.type, test.value, player, at);
}

// Texto da faixa ("22–30 kg"), para se mostrar sem repetir a formatação.
export function bandText(band, unit = '') {
  if (!band) return '';
  const u = unit ? ` ${unit}` : '';
  return `${band.min}–${band.max}${u}`;
}

// Texto da faixa etária ("15 a 19 anos", "70 anos ou mais").
export function bandAgeText(band) {
  if (!band) return '';
  return band.to == null ? `${band.from} anos ou mais` : `${band.from} a ${band.to} anos`;
}

// Evolução das avaliações físicas de um atleta, um bloco por teste.
//
// Mostrar só a última medição desperdiça o trabalho de medir: o que interessa
// ao preparador não é "salta 41 cm", é "saltava 37 e agora salta 41". Cada
// bloco traz a série completa (para desenhar), a primeira e a última medição,
// a variação absoluta e relativa, e a DIREÇÃO dessa variação — que depende do
// teste (ver `better` em constants.js) e não do sinal do número.
//
// Testes com uma só medição entram na mesma, com `delta: null`: dizem que o
// registo existe e que falta repetir para haver evolução.
export function playerTestProgress(playerId) {
  const groups = new Map();
  for (const t of state.physicalTests) {
    if (t.player_id !== playerId) continue;
    if (t.value == null || !t.date) continue;      // sem valor não há evolução
    // Agrupa pelo nome visível: dois "outro" com etiquetas diferentes são
    // testes diferentes, e o mesmo tipo com etiquetas iguais é o mesmo teste.
    const key = t.type === 'outro' ? `outro:${t.label || ''}` : t.type;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  const out = [];
  for (const [key, rows] of groups) {
    rows.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const first = rows[0];
    const last = rows[rows.length - 1];
    const type = first.type;
    const unit = last.unit || PHYSICAL_TEST_UNIT[type] || '';
    const better = PHYSICAL_TEST_BETTER[type] ?? null;

    let delta = null, pct = null, direction = null;
    if (rows.length > 1) {
      delta = Math.round((Number(last.value) - Number(first.value)) * 100) / 100;
      const base = Math.abs(Number(first.value));
      pct = base ? Math.round((delta / base) * 100) : null;
      if (delta === 0) direction = 'igual';
      // Sem `better` declarado, a variação mostra-se sem juízo de valor: um
      // IMC que sobe pode ser massa muscular ganha, e chamar-lhe "pior" seria
      // dizer ao preparador uma coisa que os dados não sustentam.
      else if (better === null) direction = 'neutro';
      else if ((delta > 0 && better === 'up') || (delta < 0 && better === 'down')) direction = 'melhor';
      else direction = 'pior';
    }

    out.push({
      key,
      type,
      label: testName(last),
      unit,
      better,
      rows,                                        // série completa, por data
      first,
      last,
      delta,
      pct,
      direction,
      medicoes: rows.length,
    });
  }
  // Os testes com evolução primeiro (são os que dizem alguma coisa), depois
  // por nome para a lista ser estável entre re-desenhos.
  return out.sort((a, b) => {
    if ((b.medicoes > 1) !== (a.medicoes > 1)) return b.medicoes > 1 ? 1 : -1;
    return a.label.localeCompare(b.label);
  });
}

// Fases (macrociclo) de uma equipa, ordenadas por data de início.
export function teamPhases(teamId) {
  return state.phases
    .filter((p) => p.team_id === teamId)
    .sort((a, b) => (a.start_date || '').localeCompare(b.start_date || ''));
}

// Mesociclos de uma equipa, ordenados por data de início.
export function teamMesocycles(teamId) {
  return state.mesocycles
    .filter((m) => m.team_id === teamId)
    .sort((a, b) => (a.start_date || '').localeCompare(b.start_date || ''));
}

// Treinos de um mesociclo (ou os sem mesociclo de uma equipa), por data.
export function mesocycleSessions(mesocycleId) {
  return state.gymSessions
    .filter((s) => s.mesocycle_id === mesocycleId)
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
}

export function teamSessions(teamId) {
  return state.gymSessions
    .filter((s) => s.team_id === teamId)
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
}

// Exercícios de um treino, pela ordem definida.
export function sessionExercises(sessionId) {
  return state.gymExercises
    .filter((e) => e.session_id === sessionId)
    .sort((a, b) => (a.position || 0) - (b.position || 0));
}

export function sessionAttendance(sessionId) {
  return state.gymAttendance.filter((a) => a.session_id === sessionId);
}

// Controlo de treino de UM atleta: treinos feitos, faltas e tempo total.
// Baseado nas presenças de ginásio dos treinos da sua equipa.
export function playerGymStats(playerId) {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return { treinos: 0, faltas: 0, minutos: 0, totalSessions: 0 };
  const teamSessionIds = new Set(
    state.gymSessions.filter((s) => s.team_id === player.team_id).map((s) => s.id)
  );
  const durBySession = {};
  state.gymSessions.forEach((s) => { durBySession[s.id] = s.duration_min || 0; });

  let treinos = 0, faltas = 0, minutos = 0;
  state.gymAttendance.forEach((a) => {
    if (a.player_id !== playerId || !teamSessionIds.has(a.session_id)) return;
    if (a.present) {
      treinos++;
      minutos += a.minutes != null ? a.minutes : durBySession[a.session_id] || 0;
    } else {
      faltas++;
    }
  });
  return { treinos, faltas, minutos, totalSessions: teamSessionIds.size };
}

// Minutos de jogo de UM atleta: total e lista por jogo (mais recente primeiro).
export function playerGameMinutes(playerId) {
  const rows = state.gameMinutes.filter((g) => g.player_id === playerId);
  const list = rows
    .map((g) => ({ event: state.events.find((e) => e.id === g.event_id), minutes: g.minutes }))
    .filter((x) => x.event)
    .sort((a, b) => eventDateTime(b.event) - eventDateTime(a.event));
  const total = rows.reduce((s, g) => s + (g.minutes || 0), 0);
  return { total, list };
}

// Jogos de uma equipa num mês (para o mapa de jogos), ordenados por data.
export function gamesInMonth(teamId, year, month) {
  return state.events
    .filter((e) => e.type === 'jogo' && e.team_id === teamId)
    .filter((e) => {
      const d = new Date(e.date + 'T00:00:00');
      return d.getFullYear() === year && d.getMonth() === month;
    })
    .sort((a, b) => eventDateTime(a) - eventDateTime(b));
}

// --- Objetivos / KPIs ----------------------------------------------------

// Percentagem de atletas com a avaliação já decidida (mantém/sai) — o resto
// está 'pendente'. 0 se não houver atletas.
// Indicadores automáticos disponíveis: cada um sabe calcular o seu valor
// atual a partir do `state`. Para juntar mais no futuro, basta acrescentar uma
// entrada aqui (chave estável guardada em objectives.metric, etiqueta, unidade
// e a função que devolve o valor).
// --- Indicadores dos objetivos -------------------------------------------
//
// Cada indicador sabe calcular-se a partir do `state`. O `scope` diz onde faz
// sentido usá-lo:
//   'clube'  — só ao nível do clube (patrocínios e finanças não têm equipa);
//   'ambos'  — funciona no clube e por equipa (recebe `teamId`; sem ele, mede
//              o clube inteiro).
// Para juntar mais no futuro basta acrescentar uma entrada aqui — a chave fica
// guardada em objectives.metric, por isso tem de ser estável.

// Atletas de uma equipa (ou todos, se `teamId` for nulo).
function playersOf(teamId) {
  return teamId ? state.players.filter((p) => p.team_id === teamId) : state.players;
}

// Retenção do plantel: quantos atletas estão marcados para MANTER, em relação
// ao plantel atual. Os `pendente` contam para o denominador de propósito — até
// decidires, não asseguraste a retenção, e o ecrã mostra quantos faltam.
//
// Nota: isto mede a DECISÃO do coordenador (players.review_status), não a
// inscrição efetiva na época seguinte.
export function squadRetention(teamId) {
  const players = playersOf(teamId);
  const total = players.length;
  const counts = { mantem: 0, sai: 0, pendente: 0 };
  players.forEach((p) => {
    const st = p.review_status || 'pendente';
    if (counts[st] !== undefined) counts[st]++;
  });
  return {
    total,
    ...counts,
    pct: total ? Math.round((counts.mantem / total) * 100) : 0,
  };
}

// Taxa de presenças, opcionalmente limitada a uma equipa (via o evento).
function attendanceRate(teamId) {
  let rows = state.attendances;
  if (teamId) {
    const eventsOfTeam = new Set(
      state.events.filter((e) => e.team_id === teamId).map((e) => e.id)
    );
    rows = rows.filter((a) => eventsOfTeam.has(a.event_id));
  }
  if (!rows.length) return 0;
  const presentes = rows.filter((a) => a.status === 'presente' || a.status === 'atraso').length;
  return Math.round((presentes / rows.length) * 100);
}

// Percentagem de atletas com a avaliação já decidida (Mantém ou Sai).
function reviewDecidedPct(teamId) {
  const players = playersOf(teamId);
  if (!players.length) return 0;
  const decided = players.filter((p) => (p.review_status || 'pendente') !== 'pendente').length;
  return Math.round((decided / players.length) * 100);
}

export const OBJECTIVE_METRICS = [
  {
    key: 'total_raised',
    label: 'Total angariado',
    unit: '€',
    scope: 'clube',
    cumulative: true,
    value: () => totalRaised(),
  },
  {
    key: 'financial_balance',
    label: 'Saldo financeiro',
    unit: '€',
    scope: 'clube',
    cumulative: true,
    value: () => financialSummary().balance,
  },
  {
    key: 'attendance_rate',
    label: 'Taxa de presenças',
    unit: '%',
    scope: 'ambos',
    value: (teamId) => attendanceRate(teamId),
  },
  {
    key: 'squad_retention',
    label: 'Retenção do plantel',
    unit: '%',
    scope: 'ambos',
    value: (teamId) => squadRetention(teamId).pct,
  },
  {
    key: 'review_decided',
    label: 'Avaliação decidida',
    unit: '%',
    scope: 'ambos',
    value: (teamId) => reviewDecidedPct(teamId),
  },
];

const OBJECTIVE_METRIC_BY_KEY = Object.fromEntries(
  OBJECTIVE_METRICS.map((m) => [m.key, m])
);

// Etiqueta legível de um indicador automático (ou a própria chave se não for
// conhecido, para não rebentar com dados antigos).
export function objectiveMetricLabel(key) {
  return OBJECTIVE_METRIC_BY_KEY[key]?.label || key || '';
}

// Indicadores utilizáveis num dado âmbito ('clube' mostra todos; por equipa só
// os que sabem filtrar).
// Um objetivo ACUMULA (soma-se ao longo da época, como o dinheiro angariado)
// ou é uma TAXA (uma percentagem que é o que é em cada momento, como a
// retenção). A distinção muda a leitura de "em risco": num acumulável faz
// sentido comparar o progresso com o tempo gasto; numa taxa não — estar abaixo
// do alvo a meio da época não é ir atrasado, é estar abaixo.
export function isCumulative(obj) {
  if (obj.kind === 'auto') {
    return !!OBJECTIVE_METRIC_BY_KEY[obj.metric]?.cumulative;
  }
  // Nos manuais assume-se contagem (acumula), exceto se a unidade for %.
  return obj.unit !== '%';
}

export function metricsForScope(scope) {
  return scope === 'clube'
    ? OBJECTIVE_METRICS
    : OBJECTIVE_METRICS.filter((m) => m.scope === 'ambos');
}

// Valor atual de um indicador automático; null se a chave for desconhecida.
export function objectiveMetricValue(key, teamId) {
  const m = OBJECTIVE_METRIC_BY_KEY[key];
  return m ? Number(m.value(teamId)) || 0 : null;
}

// Estado de progresso de um objetivo, opcionalmente medido numa equipa (para
// os de âmbito 'todas'). Devolve valor atual, alvo, percentagem (0–100) e se
// já foi atingido. Nos marcos não há percentagem — só atingido ou não.
export function objectiveProgress(obj, teamId) {
  if (obj.kind === 'marco') {
    const reached = !!obj.done_at;
    return { current: reached ? 1 : 0, target: 1, pct: reached ? 100 : 0, reached };
  }
  const scopeTeam = teamId ?? (obj.scope === 'equipa' ? obj.team_id : null);
  const target = Number(obj.target) || 0;
  const current =
    obj.kind === 'auto'
      ? objectiveMetricValue(obj.metric, scopeTeam) ?? 0
      : Number(obj.current) || 0;
  const pct = target > 0 ? Math.min(100, Math.max(0, Math.round((current / target) * 100))) : 0;
  return { current, target, pct, reached: target > 0 && current >= target };
}

// Quotas de UM atleta. Devolve { list, owed, owedCount, paidCount }.
// `list` ordenada da mais recente para a mais antiga.
export function playerQuotas(playerId) {
  const list = state.quotas
    .filter((q) => q.player_id === playerId)
    .sort((a, b) => (b.ano - a.ano) || (b.mes - a.mes));
  const pendentes = list.filter((q) => !q.pago);
  const owed = pendentes.reduce((s, q) => s + Number(q.valor || 0), 0);
  return { list, owed, owedCount: pendentes.length, paidCount: list.length - pendentes.length };
}

// Estado de um objetivo, já a contar com o prazo.
//
//   'atingido'  — chegou ao alvo (ou o marco está feito);
//   'falhado'   — passou o prazo sem chegar lá;
//   'risco'     — precisa de atenção agora (é o que sobe ao Painel);
//   'abaixo'    — taxa abaixo do alvo, mas ainda com tempo;
//   'progresso' — a andar, ou sem prazo que permita julgar.
//
// Num objetivo ACUMULÁVEL o risco compara o progresso com o tempo gasto: se já
// passaram 70% do caminho até ao prazo mas só se fez 40%, vai atrasado. A folga
// de 20 pontos evita assinalar quem está só ligeiramente atrás.
//
// Numa TAXA esse cálculo não se aplica — 75% de retenção não é "estar a 83% do
// caminho", é estar abaixo. Aí fica 'abaixo' enquanto houver tempo, e só passa
// a 'risco' quando o prazo se aproxima (último quarto).
const RISK_MARGIN = 20;
const RATE_RISK_TIME_PCT = 75;
const MARCO_RISK_DAYS = 30;

export function objectiveStatus(obj, progress) {
  if (progress.reached) return 'atingido';

  const cumulative = isCumulative(obj);
  if (!obj.deadline) return cumulative ? 'progresso' : 'abaixo';

  const end = new Date(obj.deadline + 'T23:59:59');
  const now = new Date();
  if (now > end) return 'falhado';

  // Um marco não tem progresso parcial; avisa-se quando o prazo se aproxima.
  if (obj.kind === 'marco') {
    const daysLeft = Math.ceil((end - now) / 86400000);
    return daysLeft <= MARCO_RISK_DAYS ? 'risco' : 'progresso';
  }

  const start = obj.created_at ? new Date(obj.created_at) : null;
  if (!start || end <= start) return cumulative ? 'progresso' : 'abaixo';

  const timePct = Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100));
  if (cumulative) {
    return timePct - progress.pct >= RISK_MARGIN ? 'risco' : 'progresso';
  }
  return timePct >= RATE_RISK_TIME_PCT ? 'risco' : 'abaixo';
}

// Equipas que o utilizador atual pode ver nos objetivos.
// `null` = todas (coordenador, direção, seccionista…). O treinador fica com as
// equipas onde está inscrito como treinador; sem ficha de coach, nenhuma.
export function visibleTeamIds() {
  if (isClubWide()) return null;
  const coach = currentCoach();
  if (!coach) return new Set();
  return new Set(coachTeams(coach.id).map((x) => x.team.id));
}

// Um objetivo é visível para quem o vê?
//   'clube' e 'todas' → sempre (o alvo do clube é do conhecimento de todos);
//   'equipa'          → só a quem essa equipa pertence.
// Os de 'todas' são visíveis, mas só mostram a linha da própria equipa (ver
// objectiveRows) — o alvo é partilhado, a comparação entre plantéis não.
export function canSeeObjective(obj) {
  const ids = visibleTeamIds();
  if (!ids) return true;
  if (obj.scope !== 'equipa') return true;
  return !!obj.team_id && ids.has(obj.team_id);
}

// Um objetivo de âmbito 'todas' desdobra-se numa linha por equipa. Para os
// outros âmbitos devolve uma linha só (a do clube ou a da equipa escolhida).
export function objectiveRows(obj) {
  if (obj.scope !== 'todas') {
    const team = obj.scope === 'equipa' ? teamById(obj.team_id) : null;
    const progress = objectiveProgress(obj);
    return [{ team, progress, status: objectiveStatus(obj, progress) }];
  }
  const ids = visibleTeamIds();
  return state.teams
    .filter((t) => !ids || ids.has(t.id))
    .sort((a, b) => teamName(a).localeCompare(teamName(b)))
    .map((team) => {
      const progress = objectiveProgress(obj, team.id);
      return { team, progress, status: objectiveStatus(obj, progress) };
    });
}

// Gravidade dos estados, do que mais exige atenção para o que menos exige.
// Serve para ordenar os cartões e para escolher o estado global de um objetivo
// medido em várias equipas.
export const STATUS_ORDER = {
  falhado: 0, risco: 1, abaixo: 2, progresso: 3, atingido: 4,
};

// Resumo de um objetivo de âmbito 'todas': quantas equipas cumprem, e o estado
// global (o pior das equipas — é o que exige atenção).
export function objectiveSummary(obj) {
  const rows = objectiveRows(obj);
  const met = rows.filter((r) => r.progress.reached).length;
  const worst = rows.reduce(
    (acc, r) => (STATUS_ORDER[r.status] < STATUS_ORDER[acc] ? r.status : acc),
    'atingido'
  );
  return { rows, met, total: rows.length, status: rows.length ? worst : 'progresso' };
}

// Objetivos que precisam de atenção (em risco ou já fora de prazo), para o
// Painel os mostrar sem ser preciso ir à secção.
export function objectivesNeedingAttention() {
  return state.objectives
    .filter(canSeeObjective)
    .map((obj) => ({ obj, ...objectiveSummary(obj) }))
    .filter((o) => o.status === 'risco' || o.status === 'falhado');
}
