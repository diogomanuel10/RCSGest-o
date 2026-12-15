// Vista: Scout ao vivo.
//
// O treinador marca, durante o jogo, cada ação de cada atleta (receção, passe,
// ataque, serviço, bloco, defesa) com a qualidade — e a app conta o marcador,
// roda a equipa e põe a líbero em campo sozinha. Substitui a folha de Google
// Sheets com Apps Script que cada escalão copiava por jogo.
//
// Duas partes:
//   • a SECÇÃO (lista de jogos scoutados por equipa, totais da época,
//     exportação) — `renderScout`;
//   • o ECRÃ DE JOGO, em ecrã inteiro por cima da app — `openScoutLive`. Abre
//     da secção ou do passo "Scout" de um jogo, na secção Jogos (jogos.js).
//
// Tudo o que se vê no ecrã de jogo deriva da sequência de ações
// (`scout-engine.js`). A gravação é silenciosa e com cópia no dispositivo: o
// pavilhão é onde a rede é pior, e um toque não pode ficar à espera dela.

import {
  state, loadScouts, loadScoutData, createScout, saveScoutData, deleteScout, notifyScouts,
  claimScout, releaseScout, scoutHeartbeat, loadScoutStamp, subscribeScout,
  saveGameResult, saveGameParticipation, dbErrorMessage, loadPlayerScoutGames, loadSelfReviews,
} from '../store.js';
import { renderAthleteGamePreview } from './portal.js';
import { esc, emptyHTML, wireEmptyAction, loadingHTML, errorHTML } from '../ui.js';
import { openModal, confirmDialog, wireDialog } from '../modal.js';
import { canEdit, isCoordenador } from '../permissions.js';
import { myTeams, teamById, teamName, gameResult, inCurrentSeason, eventDateTime, seasonStart, selfReviewWindow } from '../compute.js';
import { toastOk, toastError, toastInfo } from '../toast.js';
import {
  ACT, COLS, ROWS, SYM, QN, MAX_SETS, emptyData, derive, court, setWinner, setsWon, hasPoints,
  partials, summarize, pointsPlayed, teamSummary, teamCounts, playerStats, playerRows, findPlayer, numOf, fmtPct,
  activeCols, usedCols, OPTIONAL_COLS, rotationStats, phaseStats, atkEff, K1_RECEPTIONS, QUALITY, qualityOf, counts,
  ZONE_ACTS, ERR_TYPES, activeExtras, extrasFor, errTypeLabel,
} from '../scout-engine.js';
import { evoChart, wireEvo } from '../scout-charts.js';
import { renderPositions } from './scout-positions.js';
import { gameInsights, gameStandouts, setterFinder, rotationLabel, roleFinder, startPhrase } from '../scout-insights.js';
import {
  runsLost, pressureStats, serveStats, receptionByRotation, onCourtStats, setBySet, firstVsLast,
  attackZoneStats, zoneTotal, ATTACK_ZONES, ZONE_LABEL, serveZoneStats, receptionZoneStats, errorTypeStats, ZONES,
} from '../scout-patterns.js';

// --- Estado local da secção -------------------------------------------------
let teamFilter = '';
let loading = false;
let loadError = '';
const seasonCache = new Map(); // teamId -> { at, games }
let seasonOpen = false;
let evoOpen = false; // "Evolução da equipa" aberta no cartão da época
// Só a época em vigor (`seasonStart()`), ou todas. Os totais, a evolução e o
// "Por posição" misturavam anos: o side-out de um plantel que já não existe a
// puxar a média do de agora. As épocas anteriores continuam a um toque.
let allSeasons = false;
// Os jogos de uma equipa que entram nas contas, conforme a escolha acima.
const scopedRows = (teamId) => state.scouts.filter((r) => r.team_id === teamId && (allSeasons || inCurrentSeason(r.game_date)));
// "Jogos" (a lista e os totais) ou "Por posição" (as atletas da mesma posição
// lado a lado — `views/scout-positions.js`).
let scoutMode = 'jogos';
// "Por equipa" só existe a quem tem duas equipas ou mais (o coordenador, a
// direção): com uma, é a lista de jogos outra vez.
const MODES = [['jogos', 'Jogos'], ['posicao', 'Por posição'], ['equipas', 'Por equipa']];
const modeToggleHTML = (teamsN = 1) => `<div class="cal-toggle scout-mode" role="group" aria-label="Ver">
  ${MODES.filter(([k]) => k !== 'equipas' || teamsN >= 2).map(([k, l]) => `<button class="cal-toggle__btn ${scoutMode === k ? 'cal-toggle__btn--active' : ''}" type="button" data-scout-mode="${k}" aria-pressed="${scoutMode === k}">${l}</button>`).join('')}
</div>`;
// O detalhe de um jogo abre NA LISTA, por baixo da linha do jogo, e não num
// modal: lê-se com a lista à vista e fecha-se no mesmo sítio onde se abriu
// (como os totais da época). Um aberto de cada vez — dois detalhes inteiros
// um por baixo do outro são três ecrãs de scroll. O estado vive no módulo
// porque a lista re-desenha a cada notificação do store.
let openGameId = null;
const detailState = new Map(); // id -> { g, stamp, filter, season }
const detailLoading = new Map(); // id -> promessa da descarga em curso
// Que secções dos "Padrões" estão abertas nos totais da época (as do detalhe
// de um jogo vivem no `detailState`): a lista re-desenha a cada notificação e
// um `<details>` aberto voltava a fechar-se.
const seasonPatOpen = new Set();

const ACTIVE_KEY = 'rumia-scout-active';
const backupKey = (id) => `rumia-scout:${id}`;
const LS = {
  get(k) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sem espaço: a nuvem chega */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* idem */ } },
};

const fmtDate = (s) => (s ? s.split('-').reverse().join('/') : '—');
const shortName = (n) => {
  const a = String(n || '').trim().split(/\s+/);
  return a.length > 1 ? `${a[0]} ${a[a.length - 1][0]}.` : a[0] || '';
};
const resultOf = (row) => {
  const s = row.summary || {};
  const o = s.setsFor || 0;
  const t = s.setsAgainst || 0;
  return { o, t, label: `${o}–${t}`, res: o > t ? 'V' : o < t ? 'D' : 'E' };
};
const teamLabelOf = (teamId) => teamName(teamById(teamId)) || 'Equipa';

// --- Quem está a marcar -----------------------------------------------------
// Um jogo é marcado por UM dispositivo de cada vez (ver supabase/scout.sql). O
// dono é o DISPOSITIVO e não a pessoa: o mesmo treinador com o telemóvel e o
// tablet abertos são dois a gravar por cima um do outro.
const DEVICE_KEY = 'rumia-device-id';
let deviceMem = null;
function deviceId() {
  if (deviceMem) return deviceMem;
  let id = LS.get(DEVICE_KEY);
  if (!id) {
    id = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    LS.set(DEVICE_KEY, id); // sem localStorage (janela privada) vale para esta sessão
  }
  deviceMem = id;
  return id;
}
// `profiles` não guarda nome: o nome é o da ficha de treinador ligada à conta.
function myName() {
  const c = (state.coaches || []).find((x) => x.user_id && x.user_id === state.profile?.id);
  if (c?.name) return c.name;
  const em = state.profile?.email || '';
  return em ? em.split('@')[0] : 'Equipa técnica';
}
// Sem sinal de vida há mais de um minuto, o dispositivo provavelmente ficou sem
// rede ou fechou a app sem sair. Não se assume: diz-se, e quem chega decide.
const STALE_MS = 60_000;
function ago(iso) {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso || 0)) / 1000));
  if (s < 10) return 'agora mesmo';
  if (s < 60) return `há ${s} s`;
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  return `há ${Math.round(s / 3600)} h`;
}
// Outro dispositivo tem este jogo? → { name, fresh, at } ou null.
function otherWriter(row) {
  if (!row?.writer_device || row.writer_device === deviceId() || row.status !== 'em_curso') return null;
  const at = row.writer_at ? Date.parse(row.writer_at) : 0;
  return { name: row.writer_name || 'Outra pessoa', fresh: Date.now() - at < STALE_MS, at: row.writer_at };
}

// Quem chega a um jogo que outro dispositivo está a marcar: ver ou ficar com
// ele. Devolve 'view' | 'take' | null (fechou).
function askTakeover(other, { viewLabel = 'Ver ao vivo' } = {}) {
  return new Promise((resolve) => {
    let result = null;
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    ov.innerHTML = `
      <div class="modal card modal--confirm" role="alertdialog" aria-modal="true" aria-labelledby="sc-tk-title">
        <h2 class="section-title" id="sc-tk-title" style="font-size:1.1rem;margin:0 0 0.5rem">${other.fresh ? 'Este jogo está a ser marcado' : 'Este jogo ficou aberto noutro dispositivo'}</h2>
        <p class="modal__confirm-text">${other.fresh
          ? `<strong>${esc(other.name)}</strong> está a marcá-lo noutro dispositivo (último sinal ${esc(ago(other.at))}).`
          : `<strong>${esc(other.name)}</strong> estava a marcá-lo, mas o último sinal foi ${esc(ago(other.at))} — pode ter ficado sem rede ou fechado a app sem sair.`}</p>
        <p class="modal__confirm-text muted" style="font-size:0.88rem">Só um dispositivo marca de cada vez. Se passares a marcar aqui, o outro passa a só ver, e o que ele tiver marcado sem conseguir enviar${other.fresh ? ' (os últimos segundos)' : ' (se ficou sem rede)'} perde-se.</p>
        <div class="modal__actions">
          <button type="button" class="btn btn--ghost" data-take>Passar a marcar aqui</button>
          <button type="button" class="btn btn--primary" data-view>${esc(viewLabel)}</button>
        </div>
      </div>`;
    const close = wireDialog(ov, { initialFocus: '[data-view]', onClose: () => resolve(result) });
    ov.querySelector('[data-view]').addEventListener('click', () => { result = 'view'; close(); });
    ov.querySelector('[data-take]').addEventListener('click', () => { result = 'take'; close(); });
  });
}

// =============================================================================
// Secção
// =============================================================================

export function renderScout(container) {
  if (state.scouts === null) {
    container.innerHTML = loadingHTML('A carregar os jogos scoutados…');
    if (!loading) {
      loading = true;
      loadScouts()
        .catch((err) => { loadError = dbErrorMessage(err); state.scouts = []; notifyScouts(); })
        .finally(() => { loading = false; });
    }
    return;
  }
  if (loadError) {
    container.innerHTML = errorHTML(loadError);
    loadError = '';
    return;
  }

  const teams = myTeams();
  const editable = canEdit('game_scouts');

  if (!state.scoutsReady) {
    container.innerHTML = `
      <header class="page-head"><h1 class="section-title">Scout</h1></header>
      <section class="card">${isCoordenador()
        ? '<p style="margin:0">Falta preparar a base de dados para o Scout: corre o ficheiro <code>supabase/scout.sql</code> no SQL Editor do Supabase.</p>'
        : '<p style="margin:0">O Scout ainda não está ativo neste clube. Pede ao coordenador para o ativar.</p>'}</section>`;
    return;
  }

  if (!teamFilter || !teams.some((t) => t.id === teamFilter)) {
    // Abre na equipa com o jogo mais recente scoutado (ou na primeira).
    const recent = state.scouts.find((r) => teams.some((t) => t.id === r.team_id));
    teamFilter = recent ? recent.team_id : teams[0]?.id || '';
  }
  const team = teamById(teamFilter);
  const teamRows = state.scouts.filter((r) => r.team_id === teamFilter);
  const rows = scopedRows(teamFilter);
  const older = teamRows.filter((r) => !inCurrentSeason(r.game_date)).length;
  const seasonName = allSeasons ? 'Todas as épocas' : `Época${state.settings?.season ? ` ${state.settings.season}` : ''}`;
  const scopeBtn = older ? `<button class="btn btn--ghost btn--sm" type="button" id="season-scope" aria-pressed="${allSeasons}">${allSeasons ? 'Só esta época' : `Épocas anteriores (${older})`}</button>` : '';
  const fin = rows.filter((r) => r.status === 'terminado');
  const v = fin.filter((r) => resultOf(r).res === 'V').length;
  // As derrotas contam-se, não se deduzem: um jogo terminado a meio (1–1, um
  // set por acabar) não é derrota nenhuma, e "jogos − vitórias" dava-o como tal.
  const dLost = fin.filter((r) => resultOf(r).res === 'D').length;
  const dOther = fin.length - v - dLost;
  const activeId = LS.get(ACTIVE_KEY);
  const active = activeId && state.scouts.find((r) => r.id === activeId && r.status === 'em_curso');
  const teamSelectHTML = teams.length > 1 ? `
      <div class="filter-bar">
        <div class="field">
          <label for="scout-team">Equipa</label>
          <select id="scout-team">
            ${teams.map((t) => `<option value="${esc(t.id)}" ${t.id === teamFilter ? 'selected' : ''}>${esc(teamName(t))}</option>`).join('')}
          </select>
        </div>
      </div>` : '';

  if (scoutMode === 'equipas' && teams.length < 2) scoutMode = 'jogos';
  if (scoutMode === 'equipas') {
    renderClubOverview(container, teams);
    return;
  }

  // "Por posição": as contas são da época toda, por isso carregam-se as ações
  // dos jogos terminados (a mesma cache dos totais da época).
  if (scoutMode === 'posicao' && teams.length) {
    container.innerHTML = `
      <header class="page-head"><h1 class="section-title">Scout</h1></header>
      ${modeToggleHTML(teams.length)}
      ${teamSelectHTML}
      <section class="card" id="pz-box">${fin.length ? loadingHTML('A juntar os jogos da época…') : '<p class="muted" style="margin:0">Ainda não há jogos terminados com scout nesta equipa.</p>'}</section>`;
    container.querySelectorAll('[data-scout-mode]').forEach((b) => b.addEventListener('click', () => { scoutMode = b.dataset.scoutMode; renderScout(container); }));
    container.querySelector('#scout-team')?.addEventListener('change', (e) => { teamFilter = e.target.value; renderScout(container); });
    if (fin.length) {
      const box = container.querySelector('#pz-box');
      seasonGames(teamFilter).then((games) => {
        if (!box.isConnected) return;
        renderPositions(box, games.filter((g) => g.status === 'terminado'));
      }).catch((err) => { box.innerHTML = errorHTML(dbErrorMessage(err)); });
    }
    return;
  }

  container.innerHTML = `
    <header class="page-head">
      <h1 class="section-title">Scout</h1>
      ${editable && teams.length ? '<button class="btn btn--accent" id="scout-new" type="button">+ Scout de um jogo</button>' : ''}
    </header>
    ${teams.length ? modeToggleHTML(teams.length) : ''}

    ${active ? `
      <section class="card scout-resume">
        <div><strong>Tens um jogo a decorrer neste dispositivo</strong>
          <p class="muted" style="margin:0.15rem 0 0">${esc(teamLabelOf(active.team_id))} vs ${esc(active.opponent || 'Adversário')} · ${esc(fmtDate(active.game_date))}</p></div>
        <button class="btn btn--primary" type="button" data-open="${esc(active.id)}">Retomar</button>
      </section>` : ''}

    ${teamSelectHTML}

    ${!teams.length ? emptyHTML('Ainda não tens equipas atribuídas. O coordenador liga-te às tuas equipas em Treinadores.', { icone: '🏐' }) : `
    <section class="card">
      <div class="scout-season">
        <div>
          <h2 class="section-title" style="font-size:1.05rem;margin:0">${esc(seasonName)} · ${esc(teamName(team))}</h2>
          <div class="scout-chips">
            <span class="badge badge--info">${fin.length} jogo${fin.length === 1 ? '' : 's'}</span>
            <span class="badge badge--ok">${v} V</span>
            <span class="badge badge--danger">${dLost} D</span>
            ${dOther ? `<span class="badge" title="Jogos terminados sem vencedor (sets por acabar)">${dOther} sem vencedor</span>` : ''}
          </div>
        </div>
        <div class="cell-actions">
          ${scopeBtn}
          <button class="btn btn--ghost btn--sm" type="button" id="season-toggle" ${fin.length ? '' : 'disabled'} aria-expanded="${seasonOpen}">${seasonOpen ? 'Esconder totais' : 'Totais por atleta'}</button>
          <button class="btn btn--ghost btn--sm" type="button" id="evo-toggle" ${fin.length ? '' : 'disabled'} aria-expanded="${evoOpen}">${evoOpen ? 'Esconder evolução' : 'Evolução da equipa'}</button>
          <button class="btn btn--ghost btn--sm" type="button" id="season-sheet" ${fin.length ? '' : 'disabled'}>Folha da época</button>
          <button class="btn btn--ghost btn--sm" type="button" id="season-xlsx" ${rows.length ? '' : 'disabled'}>Excel com todos os dados</button>
        </div>
      </div>
      <div id="evo-body"></div>
      <div id="season-body"></div>
    </section>

    ${rows.length ? `
      <section class="card">
        <ul class="scout-list">
          ${rows.map((r) => {
            const res = resultOf(r);
            const parc = (r.summary?.sets || []).map(([a, b]) => `${a}-${b}`).join(', ');
            const isOpen = openGameId === r.id;
            return `<li class="${isOpen ? 'scout-list__open' : ''}">
              <button class="scout-item" type="button" data-detail="${esc(r.id)}" aria-expanded="${isOpen}" aria-controls="scd-${esc(r.id)}">
                <span class="scout-item__date">${esc(fmtDate(r.game_date))}</span>
                <span class="scout-item__main"><strong>${esc(r.opponent || 'Adversário')}</strong>
                  <span class="muted">${esc([r.competition, parc || 'sem pontos', liveLabel(r)].filter(Boolean).join(' · '))}</span></span>
                ${r.status === 'terminado'
                  ? `<span class="scout-res scout-res--${res.res}">${res.label}</span>`
                  : '<span class="badge badge--warn">em curso</span>'}
                <span class="scout-item__chev" aria-hidden="true">▾</span>
              </button>
              <div class="cell-actions">
                ${r.status === 'em_curso' ? `<button class="btn btn--ghost btn--sm" type="button" data-watch="${esc(r.id)}">Ver ao vivo</button>` : ''}
                ${r.status === 'em_curso' && editable ? `<button class="btn btn--primary btn--sm" type="button" data-open="${esc(r.id)}">Continuar</button>` : ''}
                <button class="btn btn--ghost btn--sm" type="button" data-sheet="${esc(r.id)}">Folha A4</button>
                <button class="btn btn--ghost btn--sm" type="button" data-xlsx="${esc(r.id)}">Excel</button>
              </div>
              ${isOpen ? `<div class="scout-inline" id="scd-${esc(r.id)}" data-detail-body="${esc(r.id)}"></div>` : ''}
            </li>`;
          }).join('')}
        </ul>
      </section>`
      : emptyHTML(older && !allSeasons ? `Ainda não há jogos scoutados nesta época. Os ${older} das épocas anteriores estão em "Épocas anteriores".` : 'Ainda não há jogos scoutados nesta equipa. No separador Jogos, carrega em "Fazer scout" no jogo, ou cria um aqui.', {
        icone: '🏐', action: editable ? { key: 'scout-new', label: '+ Scout de um jogo' } : null,
      })}
    `}
  `;

  container.querySelector('#scout-team')?.addEventListener('change', (e) => {
    teamFilter = e.target.value; seasonOpen = false; evoOpen = false; renderScout(container);
  });
  container.querySelectorAll('[data-scout-mode]').forEach((b) => b.addEventListener('click', () => { scoutMode = b.dataset.scoutMode; renderScout(container); }));
  container.querySelector('#scout-new')?.addEventListener('click', () => openNewScout());
  wireEmptyAction(container, 'scout-new', () => openNewScout());
  container.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openScoutById(b.dataset.open)));
  container.querySelectorAll('[data-watch]').forEach((b) => b.addEventListener('click', () => openScoutById(b.dataset.watch, { view: true })));
  container.querySelectorAll('[data-detail]').forEach((b) => b.addEventListener('click', () => {
    openGameId = openGameId === b.dataset.detail ? null : b.dataset.detail;
    renderScout(container);
  }));
  container.querySelectorAll('[data-sheet]').forEach((b) => b.addEventListener('click', () => exportOne(b.dataset.sheet, 'sheet')));
  container.querySelectorAll('[data-xlsx]').forEach((b) => b.addEventListener('click', () => exportOne(b.dataset.xlsx, 'xlsx')));
  container.querySelector('#season-toggle')?.addEventListener('click', () => { seasonOpen = !seasonOpen; renderScout(container); });
  container.querySelector('#season-scope')?.addEventListener('click', () => { allSeasons = !allSeasons; renderScout(container); });
  container.querySelector('#evo-toggle')?.addEventListener('click', () => { evoOpen = !evoOpen; renderScout(container); });
  container.querySelector('#season-sheet')?.addEventListener('click', () => exportSeason('sheet'));
  container.querySelector('#season-xlsx')?.addEventListener('click', () => exportSeason('xlsx'));

  if (openGameId && rows.some((r) => r.id === openGameId)) fillDetail(container, openGameId);

  if (evoOpen && fin.length) {
    const body = container.querySelector('#evo-body');
    body.innerHTML = loadingHTML('A juntar os jogos da época…');
    seasonGames(teamFilter).then((games) => {
      body.innerHTML = teamEvoBlock(games.filter((g) => g.status === 'terminado'));
      wireEvo(body);
    }).catch((err) => { body.innerHTML = errorHTML(dbErrorMessage(err)); });
  }

  if (seasonOpen && fin.length) {
    const body = container.querySelector('#season-body');
    body.innerHTML = loadingHTML('A juntar os jogos da época…');
    seasonGames(teamFilter).then((games) => {
      const done = games.filter((g) => g.status === 'terminado');
      const datas = done.map((g) => g.data);
      body.innerHTML = `<div class="scout-season__body">${rotationBlock(datas, { multi: true })}${patternsBlock(datas, 'all', { multi: true, open: seasonPatOpen })}${statsBlock(datas, 'all', { multi: true, played: sumPlayed(done) })}</div>`;
      wirePatterns(body, seasonPatOpen);
    }).catch((err) => { body.innerHTML = errorHTML(dbErrorMessage(err)); });
  }
}

// --- Por equipa (coordenador) ------------------------------------------------
//
// Com dez escalões, a pergunta do coordenador não é "como jogámos?" — é "que
// equipas fazem scout, e o que diz o scout de cada uma?". Uma linha por equipa,
// nesta época (ou em todas, com o mesmo botão da lista): jogos do calendário
// já jogados, quantos têm scout (e quantos ficaram sem), o balanço, o último
// scout e os quatro números que decidem jogos. As ações carregam-se em
// segundo plano (a mesma cache dos totais), por isso a tabela aparece logo
// com o que já se sabe e os números chegam a seguir.
//
// Não se pintam as equipas umas contra as outras: um 45% de side-out nos
// infantis e nos séniores não querem dizer o mesmo. Comparar cada equipa com
// ela própria é a "Evolução da equipa", a um toque na linha.
function clubRowsBase(teams) {
  const now = new Date();
  return teams.map((t) => {
    const rows = scopedRows(t.id);
    const fin = rows.filter((r) => r.status === 'terminado');
    const scouted = new Set(rows.map((r) => r.event_id).filter(Boolean));
    const played = state.events.filter((e) => e.type === 'jogo' && e.team_id === t.id
      && (allSeasons || inCurrentSeason(e.date)) && eventDateTime(e) < now);
    const missing = played.filter((e) => !scouted.has(e.id)).length;
    const res = fin.map(resultOf);
    const last = rows.reduce((a, r) => (!a || String(r.game_date) > a ? String(r.game_date) : a), null);
    return {
      team: t, fin: fin.length, live: rows.length - fin.length, played: played.length, missing,
      v: res.filter((r) => r.res === 'V').length, d: res.filter((r) => r.res === 'D').length, last,
    };
  }).sort((a, b) => b.fin - a.fin || teamName(a.team).localeCompare(teamName(b.team)));
}
function clubMetrics(games) {
  const done = games.filter((g) => g.status === 'terminado').map((g) => g.data);
  if (!done.length) return null;
  const rt = rotationStats(done).tot;
  const rec = qualityOf(teamCounts(done), 'RECEPTION');
  const ts = teamSummary(done);
  const p = (a, b, min) => (b >= min ? Math.round((a / b) * 100) : null);
  return { so: p(rt.soWon, rt.so, 10), bp: p(rt.bpWon, rt.bp, 10), rec: p(rec.good, rec.n, 10), off: p(ts.ourErr, ts.their, 10) };
}
function renderClubOverview(container, teams) {
  const base = clubRowsBase(teams);
  const anyOlder = state.scouts.some((r) => teams.some((t) => t.id === r.team_id) && !inCurrentSeason(r.game_date));
  const pct = (v) => (v == null ? '<span class="muted">—</span>' : `${v}%`);
  const cell = (id, k) => `<td class="stat-col--center" data-cm="${esc(id)}:${k}"><span class="muted">…</span></td>`;
  const noScout = base.filter((r) => r.played && !r.fin && !r.live).length;
  container.innerHTML = `
    <header class="page-head"><h1 class="section-title">Scout</h1></header>
    ${modeToggleHTML(teams.length)}
    <section class="card">
      <div class="scout-season">
        <div>
          <h2 class="section-title" style="font-size:1.05rem;margin:0">${allSeasons ? 'Todas as épocas' : `Época${state.settings?.season ? ` ${state.settings.season}` : ''}`} · por equipa</h2>
          <p class="muted" style="margin:0.2rem 0 0">${noScout
            ? `${noScout} equipa${noScout === 1 ? '' : 's'} já ${noScout === 1 ? 'jogou' : 'jogaram'} sem nenhum jogo com scout.`
            : 'Todas as equipas que já jogaram têm scout.'}</p>
        </div>
        ${anyOlder ? `<div class="cell-actions"><button class="btn btn--ghost btn--sm" type="button" id="season-scope" aria-pressed="${allSeasons}">${allSeasons ? 'Só esta época' : 'Incluir épocas anteriores'}</button></div>` : ''}
      </div>
      <div class="stat-table-wrap">
        <table class="stat-table scout-club">
          <thead><tr>
            <th>Equipa</th>
            <th class="stat-col--center" title="Jogos com scout terminado, de quantos o calendário diz que já se jogaram">Com scout</th>
            <th class="stat-col--center">Balanço</th>
            <th class="stat-col--center">Último</th>
            <th class="stat-col--center" title="Pontos ganhos quando o adversário serve">Side-out</th>
            <th class="stat-col--center" title="Pontos ganhos quando servimos nós">Break-point</th>
            <th class="stat-col--center" title="Receções # ou +">Receção boa</th>
            <th class="stat-col--center" title="Dos pontos do adversário, quantos foram erros nossos">Pontos oferecidos</th>
          </tr></thead>
          <tbody>
            ${base.map((r) => `
              <tr>
                <td><button type="button" class="link-btn" data-club-team="${esc(r.team.id)}"><strong>${esc(teamName(r.team))}</strong></button>
                  ${r.live ? '<span class="badge badge--warn">em curso</span>' : ''}</td>
                <td class="stat-col--center">${r.fin}${r.played ? `<span class="muted"> de ${r.played}</span>` : ''}
                  ${r.missing ? `<span class="badge badge--warn" title="Jogos do calendário já jogados sem scout">${r.missing} sem</span>` : ''}</td>
                <td class="stat-col--center">${r.fin ? `${r.v}–${r.d}` : '<span class="muted">—</span>'}</td>
                <td class="stat-col--center">${r.last ? esc(fmtDate(r.last).slice(0, 5)) : '<span class="muted">—</span>'}</td>
                ${r.fin ? ['so', 'bp', 'rec', 'off'].map((k) => cell(r.team.id, k)).join('') : '<td class="stat-col--center"><span class="muted">—</span></td>'.repeat(4)}
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <p class="muted scout-footnote">Cada escalão joga a um nível diferente: estes números não servem para comparar equipas entre si, mas para ver onde cada uma está. Toca numa equipa para a ver por dentro — a "Evolução da equipa" compara-a com ela própria. Números com menos de 10 ações ficam em branco.</p>
    </section>`;

  container.querySelectorAll('[data-scout-mode]').forEach((b) => b.addEventListener('click', () => { scoutMode = b.dataset.scoutMode; renderScout(container); }));
  container.querySelector('#season-scope')?.addEventListener('click', () => { allSeasons = !allSeasons; renderScout(container); });
  container.querySelectorAll('[data-club-team]').forEach((b) => b.addEventListener('click', () => {
    teamFilter = b.dataset.clubTeam; scoutMode = 'jogos'; seasonOpen = false; evoOpen = true; renderScout(container);
  }));

  // Os números de cada equipa, à medida que as ações chegam.
  for (const r of base.filter((x) => x.fin)) {
    seasonGames(r.team.id).then((games) => {
      const m = clubMetrics(games);
      for (const k of ['so', 'bp', 'rec', 'off']) {
        const td = container.querySelector(`[data-cm="${r.team.id}:${k}"]`);
        if (td) td.innerHTML = pct(m?.[k] ?? null);
      }
    }).catch(() => {
      container.querySelectorAll(`[data-cm^="${r.team.id}:"]`).forEach((td) => { td.innerHTML = '<span class="muted" title="Não foi possível carregar">?</span>'; });
    });
  }
}

// --- Evolução da equipa (treinador) -----------------------------------------
//
// Os indicadores que decidem jogos, jogo a jogo, nos últimos 12 jogos
// terminados: é onde se vê se o que se treina à semana aparece ao sábado. Um
// gráfico por indicador (cada um tem a sua escala), com a média da época a
// tracejado. Um jogo com poucas ações nesse indicador fica oco e não puxa a
// linha — 4 ataques em transição não dizem nada. A força do adversário pesa
// em qualquer destes números, por isso cada ponto diz contra quem foi.
const EVO_TEAM_GAMES = 12;
const TEAM_EVO = [
  ['Side-out', '% de pontos ganhos quando o adversário serve', 'rallies', 10, 'up',
    (d) => { const t = rotationStats([d]).tot; return [t.soWon, t.so]; }],
  ['Break-point', '% de pontos ganhos quando servimos nós', 'rallies', 10, 'up',
    (d) => { const t = rotationStats([d]).tot; return [t.bpWon, t.bp]; }],
  ['Receção positiva', '% de receções # ou +', 'receções', 10, 'up',
    (d) => { const q = qualityOf(teamCounts([d]), 'RECEPTION'); return [q.good, q.n]; }],
  ['Ataque em side-out (K1)', 'eficácia do 1.º ataque depois da receção', 'ataques', 8, 'up',
    (d) => { const k = phaseStats([d]).k1; return [k.kill - k.err - k.blk, k.n]; }],
  ['Ataque em transição (K2)', 'eficácia depois de defesa ou bola que voltou', 'ataques', 8, 'up',
    (d) => { const k = phaseStats([d]).k2; return [k.kill - k.err - k.blk, k.n]; }],
  ['Serviço', 'eficácia: (ases − erros) ÷ serviços', 'serviços', 10, 'up',
    (d) => { const s = playerStats(teamCounts([d])); return [s.ace - s.srvErr, s.srv]; }],
  ['Pontos oferecidos', '% dos pontos do adversário que foram erros nossos', 'pontos do adversário', 10, 'down',
    (d) => { const t = teamSummary([d]); return [t.ourErr, t.their]; }],
];

function teamEvoBlock(done) {
  if (done.length < 3) {
    return '<div class="scout-season__body"><p class="muted" style="margin:0">A evolução aparece a partir de 3 jogos terminados com scout.</p></div>';
  }
  const games = done.slice().sort((a, b) => String(a.game_date).localeCompare(String(b.game_date))).slice(-EVO_TEAM_GAMES);
  const fmt = (d) => (d ? d.split('-').reverse().slice(0, 2).join('/') : '');
  const all = done.map((g) => g.data);
  const charts = TEAM_EVO.map(([title, what, unit, minN, better, fn]) => {
    // A média é da época toda e ponderada pelas ações (somam-se numeradores e
    // denominadores), não a média das percentagens de cada jogo.
    const tot = all.map(fn).reduce((a, [x, n]) => [a[0] + x, a[1] + n], [0, 0]);
    if (!tot[1]) return '';
    return evoChart({
      title, what, unit, better,
      avgOf: 'da média da época',
      avg: tot[0] / tot[1],
      points: games.map((g) => {
        const [x, n] = fn(g.data);
        return { label: fmt(g.game_date), tip: `${fmt(g.game_date)} vs ${g.opponent || 'Adversário'}`, v: n ? x / n : null, n, weak: n < minN };
      }),
    });
  }).join('');
  return `<div class="scout-season__body">
    <section class="scout-part">
      <h3 class="scout-part__title">Evolução da equipa</h3>
      <div class="evo-grid">${charts}</div>
      <p class="muted scout-footnote">Últimos ${games.length} jogos terminados, do mais antigo para o mais recente. O tracejado é a média da época. Bolinha vazia = poucas ações nesse jogo para contar. Toca ou passa por cima de um ponto para ver o jogo e em quantas ações assenta — e lembra-te de que o adversário também conta.</p>
    </section>
  </div>`;
}

// "a marcar: Diogo" na lista — do que se sabia quando a lista carregou.
function liveLabel(r) {
  if (r.status !== 'em_curso' || !r.writer_device) return '';
  if (r.writer_device === deviceId()) return 'a marcar neste dispositivo';
  const o = otherWriter(r);
  return o?.fresh ? `a marcar: ${o.name}` : '';
}

// Todos os jogos (com as ações) de uma equipa. Guarda-se em cache enquanto a
// lista não mudar — abrir e fechar os totais não volta a descarregar a época.
async function seasonGames(teamId) {
  const rows = scopedRows(teamId);
  const stamp = rows.map((r) => `${r.id}:${r.updated_at}`).join('|');
  const hit = seasonCache.get(teamId);
  if (hit && hit.stamp === stamp) return hit.games;
  const full = await loadScoutData(rows.map((r) => r.id));
  const games = full.map(toGame);
  seasonCache.set(teamId, { stamp, games });
  return games;
}

const toGame = (row) => ({
  ...row,
  teamLabel: teamLabelOf(row.team_id),
  data: normalize(row.data, row),
});

// Um registo acabado de criar (ou de uma versão anterior) pode vir sem algum
// campo: completa-se em vez de rebentar no ecrã de jogo.
function normalize(data, row) {
  const d = data && data.sets ? data : emptyData(rosterOf(row.team_id));
  d.roster = d.roster || rosterOf(row.team_id);
  d.events = d.events || [];
  d.cur = Math.min(d.cur || 0, d.sets.length - 1);
  return d;
}

function rosterOf(teamId) {
  return state.players
    .filter((p) => p.team_id === teamId)
    .map((p) => ({ id: p.id, num: p.number || '', name: p.name }))
    .sort((a, b) => numOf(a) - numOf(b));
}

function sumPlayed(games) {
  const m = {};
  for (const g of games) {
    const p = pointsPlayed(g.data);
    for (const k of Object.keys(p)) m[k] = (m[k] || 0) + p[k];
  }
  return m;
}

async function exportOne(id, kind) {
  try {
    const [row] = await loadScoutData(id);
    if (!row) throw new Error('Jogo não encontrado.');
    const g = toGame(row);
    const ex = await import('../scout-export.js');
    if (kind === 'sheet') ex.openGameSheet(g);
    else { await ex.exportGameXlsx(g); toastOk('Excel do jogo descarregado.'); }
  } catch (err) {
    toastError(err.message || dbErrorMessage(err));
  }
}

async function exportSeason(kind) {
  try {
    const games = await seasonGames(teamFilter);
    const ex = await import('../scout-export.js');
    const label = teamLabelOf(teamFilter);
    if (kind === 'sheet') ex.openSeasonSheet(label, games);
    else { await ex.exportSeasonXlsx(label, games); toastOk('Excel da época descarregado.'); }
  } catch (err) {
    toastError(err.message || dbErrorMessage(err));
  }
}

// --- Novo scout -------------------------------------------------------------

// Jogos do calendário que fazem sentido scoutar agora: das minhas equipas,
// de há duas semanas até daqui a três dias, ainda sem scout.
function candidateGames() {
  const mine = new Set(myTeams().map((t) => t.id));
  const taken = new Set((state.scouts || []).map((r) => r.event_id).filter(Boolean));
  const now = new Date();
  const from = new Date(now.getTime() - 14 * 864e5).toISOString().slice(0, 10);
  const to = new Date(now.getTime() + 3 * 864e5).toISOString().slice(0, 10);
  return state.events
    .filter((e) => e.type === 'jogo' && mine.has(e.team_id) && !taken.has(e.id) && e.date >= from && e.date <= to)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

function openNewScout() {
  const games = candidateGames();
  const OUTRO = '__outro';
  openModal({
    title: 'Scout de um jogo',
    intro: 'Escolhe o jogo do calendário. No fim, os parciais e os pontos jogados de cada atleta vão para o resultado desse jogo.',
    fields: [{
      name: 'game', label: 'Jogo', type: 'select', required: true,
      options: [
        ...games.map((e) => ({ key: e.id, label: `${teamLabelOf(e.team_id)} · ${fmtDate(e.date)} · vs ${e.opponent || 'adversário'}` })),
        { key: OUTRO, label: 'Outro jogo (fora do calendário)' },
      ],
      default: games[0]?.id || OUTRO,
    }],
    submitLabel: 'Continuar',
    onSubmit: async ({ game }) => {
      if (game !== OUTRO) {
        setTimeout(() => openScoutForEvent(game), 0);
        return;
      }
      setTimeout(openNewFreeScout, 0);
    },
  });
}

function openNewFreeScout() {
  const teams = myTeams();
  openModal({
    title: 'Jogo fora do calendário',
    intro: 'Para um particular ou torneio que não esteja no calendário. Fica no histórico da equipa, mas não preenche o resultado de nenhum jogo.',
    fields: [
      { name: 'team_id', label: 'Equipa', type: 'select', required: true,
        options: teams.map((t) => ({ key: t.id, label: teamName(t) })), default: teamFilter || teams[0]?.id },
      { name: 'opponent', label: 'Adversário', required: true },
      { name: 'game_date', label: 'Data', type: 'date', required: true, default: new Date().toISOString().slice(0, 10) },
      { name: 'competition', label: 'Competição (opcional)', placeholder: 'Torneio de Natal' },
    ],
    submitLabel: 'Começar scout',
    onSubmit: async (v) => {
      const row = await startScout({ team_id: v.team_id, opponent: v.opponent.trim(), game_date: v.game_date, competition: v.competition?.trim() || null });
      setTimeout(() => openScoutLive(row), 0);
    },
  });
}

async function startScout(values) {
  const roster = rosterOf(values.team_id);
  if (roster.length < 6) throw new Error('A equipa precisa de pelo menos 6 atletas no plantel para começar.');
  // A formação inicial do último jogo da equipa é o melhor ponto de partida.
  const last = (state.scouts || []).find((r) => r.team_id === values.team_id && r.summary?.base);
  const data = emptyData(roster, last?.summary?.base || {});
  return createScout({ ...values, data, summary: summaryOf(data) });
}

function summaryOf(data) {
  const s1 = data.sets[0];
  // As ações escolhidas vão na base: o jogo seguinte da equipa começa com as mesmas.
  return { ...summarize(data), base: { lineup: s1.lineup, libero: s1.libero, liberoDef: s1.liberoDef || null, liberoFor: s1.liberoFor, cols: data.cols || null, extras: data.extras || null } };
}

// Do botão "Scout" de um jogo no Calendário: abre o scout desse jogo ou cria-o.
export async function openScoutForEvent(eventId) {
  try {
    if (state.scouts === null) await loadScouts();
    if (!state.scoutsReady) throw new Error('O Scout ainda não está ativo neste clube (falta correr supabase/scout.sql).');
    const existing = state.scouts.find((r) => r.event_id === eventId);
    if (existing) { await openScoutById(existing.id); return; }
    const ev = state.events.find((e) => e.id === eventId);
    if (!ev) throw new Error('Jogo não encontrado.');
    const row = await startScout({
      team_id: ev.team_id, event_id: ev.id, opponent: ev.opponent || '', game_date: ev.date, competition: null,
    });
    openScoutLive(row);
  } catch (err) {
    toastError(err.message || dbErrorMessage(err));
  }
}

// Abrir um jogo para marcar passa sempre por aqui: é onde se pergunta, a quem
// chega, se outro dispositivo já o está a marcar.
async function openScoutById(id, { view = false } = {}) {
  try {
    const [row] = await loadScoutData(id);
    if (!row) throw new Error('Este jogo já não existe.');
    if (view || !canEdit('game_scouts')) { openScoutLive(row, { view: true }); return; }
    const other = otherWriter(row);
    if (other) {
      const choice = await askTakeover(other);
      if (!choice) return;
      if (choice === 'view') { openScoutLive(row, { view: true }); return; }
    }
    openScoutLive(row);
  } catch (err) {
    toastError(err.message || dbErrorMessage(err));
  }
}

// --- Detalhe de um jogo (estatísticas, só leitura) --------------------------
//
// Abre por baixo da linha do jogo (`openGameId`). As ações carregam-se na
// primeira abertura e ficam em `detailState` enquanto o jogo não mudar
// (`updated_at` da lista) — fechar e voltar a abrir não descarrega outra vez,
// e o set escolhido mantém-se.

const detailBox = (container, id) => container.querySelector(`[data-detail-body="${id}"]`);

async function fillDetail(container, id) {
  const row = state.scouts.find((r) => r.id === id);
  if (!row) return;
  let st = detailState.get(id);
  if (!st || st.stamp !== row.updated_at) {
    const box = detailBox(container, id);
    if (box) box.innerHTML = loadingHTML('A abrir o jogo…');
    // A lista re-desenha a cada notificação: sem isto, cada re-desenho a meio
    // da descarga pedia o jogo outra vez.
    if (!detailLoading.has(id)) {
      detailLoading.set(id, loadScoutData(id).then(([full]) => {
        if (!full) throw new Error('Este jogo já não existe.');
        const prev = detailState.get(id);
        const next = { g: toGame(full), stamp: full.updated_at, filter: prev?.filter || 'all', season: prev?.season || [], open: prev?.open || new Set() };
        detailState.set(id, next);
        return next;
      }).finally(() => detailLoading.delete(id)));
    }
    try {
      st = await detailLoading.get(id);
    } catch (err) {
      const b = detailBox(container, id);
      if (b) b.innerHTML = errorHTML(err.message || dbErrorMessage(err));
      return;
    }
    // Os outros jogos terminados da equipa, para o "melhor jogo da época" e o
    // "costuma ter". Chegam depois do primeiro desenho; até lá a análise sai
    // sem essas duas dicas.
    if (st.g.status === 'terminado' && st.g.team_id) {
      seasonGames(st.g.team_id).then((games) => {
        st.season = games.filter((x) => x.status === 'terminado' && x.id !== id).map((x) => x.data);
        const b = detailBox(container, id);
        if (st.season.length >= 2 && b && openGameId === id) paintDetail(container, b, st);
      }).catch(() => {});
    }
  }
  const box = detailBox(container, id);
  if (box && openGameId === id) paintDetail(container, box, st);
}

function paintDetail(container, box, st) {
  const { g } = st;
  const editable = canEdit('game_scouts');
  const f = st.filter;
  box.innerHTML = `
    ${g.status === 'terminado' ? analysisBlock(g.data, st.season) : ''}
    ${selfReviewsBlock(g, st)}
    <div class="cell-actions">${setFilterHTML(g.data, f)}</div>
    ${patternsBlock([g.data], f, { open: st.open || (st.open = new Set()) })}
    ${statsBlock([g.data], f, { played: pointsPlayed(f === 'all' ? g.data : { ...g.data, events: g.data.events.filter((e) => e.set === Number(f)) }) })}
    <div class="scout-inline__actions">
      ${editable ? '<button class="btn btn--danger btn--sm" type="button" data-d-del>Apagar scout</button>' : ''}
      <span style="flex:1"></span>
      ${g.status === 'terminado' ? '<button class="btn btn--ghost btn--sm" type="button" data-d-athlete>Ver como a atleta vê</button>' : ''}
      ${editable ? `<button class="btn btn--ghost btn--sm" type="button" data-d-resume>${g.status === 'terminado' ? 'Corrigir' : 'Continuar'}</button>` : ''}
      <button class="btn btn--ghost btn--sm" type="button" data-d-close>Fechar</button>
    </div>`;
  wirePatterns(box, st.open);
  // As autoavaliações chegam depois do primeiro desenho (uma pergunta por jogo,
  // e só quando o jogo está ligado ao calendário).
  if (g.event_id && st.reviews === undefined && state.selfReviewsReady !== false) {
    st.reviews = null;
    loadSelfReviews(g.event_id)
      .then((rows) => { st.reviews = rows; })
      .catch(() => { st.reviews = false; })
      .finally(() => { if (box.isConnected && openGameId === g.id) paintDetail(container, box, st); });
  }
  box.querySelectorAll('[data-set]').forEach((b) => b.addEventListener('click', () => {
    st.filter = b.dataset.set;
    paintDetail(container, box, st);
  }));
  box.querySelector('[data-d-resume]')?.addEventListener('click', () => openScoutById(g.id));
  box.querySelector('[data-d-athlete]')?.addEventListener('click', () => openAthleteView(g));
  box.querySelector('[data-d-close]').addEventListener('click', () => {
    openGameId = null;
    renderScout(container);
    container.querySelector(`[data-detail="${g.id}"]`)?.focus();
  });
  box.querySelector('[data-d-del]')?.addEventListener('click', async () => {
    const ok = await confirmDialog('Apagar este scout? As ações marcadas deixam de existir para toda a equipa técnica. O resultado do jogo no calendário fica como está.', { confirmLabel: 'Apagar scout' });
    if (!ok) return;
    try {
      openGameId = null;
      detailState.delete(g.id);
      await deleteScout(g.id);
      LS.del(backupKey(g.id));
      if (LS.get(ACTIVE_KEY) === g.id) LS.del(ACTIVE_KEY);
    } catch (err) { toastError(dbErrorMessage(err)); }
  });
}

// --- Autoavaliação das atletas ---------------------------------------------------
//
// O que cada atleta disse do jogo nas 12 horas a seguir (`autoavaliacao.sql`),
// ao lado do que o Scout mediu. É aí que está a conversa: "achas que
// recebeste mal, e o scout diz 8 em 10 boas" ou "dizes que o serviço correu
// bem, e foram 4 à rede". O número do Scout só aparece com 3 ações ou mais
// nesse fundamento — com duas, a comparação é ruído.
const SR_FACES = { 1: ['😣', 'Muito mal'], 2: ['🙁', 'Mal'], 3: ['😐', 'Assim-assim'], 4: ['🙂', 'Bem'], 5: ['😄', 'Muito bem'] };
function selfReviewsBlock(g, st) {
  if (!g.event_id || g.status !== 'terminado' || state.selfReviewsReady === false) return '';
  if (st.reviews === undefined || st.reviews === null) {
    return '<section class="scout-part"><h3 class="scout-part__title">Autoavaliação das atletas</h3><p class="muted" style="margin:0">A carregar…</p></section>';
  }
  if (st.reviews === false) return '';
  const ev = state.events.find((e) => e.id === g.event_id);
  const win = ev ? selfReviewWindow(ev) : null;
  const now = new Date();
  const squad = ev && (state.squads || []).find((s) => s.event_id === ev.id);
  const squadIds = squad ? state.squadPlayers.filter((sp) => sp.squad_id === squad.id).map((sp) => sp.player_id) : [];
  const expected = squadIds.length || (g.data.roster || []).length;
  const nameOf = (pid) => (g.data.roster || []).find((r) => r.id === pid)?.name
    || state.players.find((p) => p.id === pid)?.name || 'Atleta';
  const c = counts([g.data]);
  const scoutSays = (pid, k) => {
    if (!k) return '';
    const q = QUALITY.find((x) => x.k === k);
    const o = qualityOf(c[pid] || {}, k);
    if (!q || o.n < 3) return '';
    return ` <span class="muted">(scout: ${o.good} de ${o.n} ${esc(q.what)})</span>`;
  };
  const label = (k) => QUALITY.find((x) => x.k === k)?.label || '';
  const rows = st.reviews.slice().sort((a, b) => a.feeling - b.feeling);
  const status = win && now < win.opens ? 'Abre quando o jogo acabar.'
    : win && now <= win.closes ? `Aberta até às ${win.closes.toTimeString().slice(0, 5)}${win.closes.toDateString() !== now.toDateString() ? ' de amanhã' : ''}.`
      : 'Fechada.';
  const avg = rows.length ? rows.reduce((a, r) => a + r.feeling, 0) / rows.length : null;
  return `<section class="scout-part">
    <h3 class="scout-part__title">Autoavaliação das atletas</h3>
    <p class="muted" style="margin:0 0 0.5rem">${rows.length} de ${expected} responderam · ${esc(status)}${avg != null ? ` · média ${SR_FACES[Math.round(avg)][0]} ${avg.toFixed(1).replace('.', ',')}` : ''}</p>
    ${rows.length ? `<ul class="sr-list">${rows.map((r) => `
      <li class="sr-row${r.feeling <= 2 ? ' sr-row--low' : ''}">
        <span class="sr-row__face" title="${esc(SR_FACES[r.feeling][1])}" aria-label="${esc(SR_FACES[r.feeling][1])}">${SR_FACES[r.feeling][0]}</span>
        <div class="sr-row__body">
          <strong>${esc(nameOf(r.player_id))}</strong>
          ${r.best ? `<span>Melhor: ${esc(label(r.best))}${scoutSays(r.player_id, r.best)}</span>` : ''}
          ${r.improve ? `<span>A melhorar: ${esc(label(r.improve))}${scoutSays(r.player_id, r.improve)}</span>` : ''}
          ${r.note ? `<span class="sr-row__note">“${esc(r.note)}”</span>` : ''}
        </div>
      </li>`).join('')}</ul>` : '<p class="muted" style="margin:0">Ainda ninguém respondeu. As atletas com conta recebem um aviso quando o jogo acaba.</p>'}
  </section>`;
}

// --- "Ver como a atleta vê" ---------------------------------------------------
//
// O treinador escolhe uma atleta do plantel do jogo e vê a página que ela tem
// no portal — a mesma função de desenho (`renderAthleteGamePreview`), com os
// dados recortados como o `my_scout_games` os entrega: só ela no plantel e as
// ações das colegas sem dono. Serve para saber o que ela leu antes da
// conversa de terça, e para confirmar que o portal não diz nada que não deva.
// Os jogos com que se compara são os DELA (pelo plantel copiado para o jogo),
// da época do jogo — a regra do portal.
function asAthleteSees(row, pid) {
  const d = row.data || {};
  return {
    id: row.id,
    opponent: row.opponent,
    game_date: row.game_date,
    competition: row.competition || null,
    data: {
      v: d.v, cur: d.cur, cols: d.cols,
      sets: d.sets || [],
      roster: (d.roster || []).filter((r) => String(r.id) === String(pid)),
      events: (d.events || []).map((e) => {
        if (e.t === 'SUB' || String(e.pid) === String(pid)) return e;
        const { pid: _drop, ...rest } = e;
        return rest;
      }),
    },
  };
}

function openAthleteView(g) {
  const roster = (g.data.roster || []).slice().sort((a, b) => numOf(a) - numOf(b));
  const played = pointsPlayed(g.data);
  const acted = new Set((g.data.events || []).map((e) => e.pid).filter(Boolean));
  const male = teamById(g.team_id)?.gender === 'M';
  const ov = document.createElement('div');
  ov.className = 'modal-overlay';
  ov.innerHTML = `
    <div class="modal card modal--wide scout-asathlete" role="dialog" aria-modal="true" aria-labelledby="sc-aa-title">
      <div class="modal__head">
        <h2 class="section-title" id="sc-aa-title">Ver como a atleta vê</h2>
        <button class="modal__close" type="button" aria-label="Fechar">&times;</button>
      </div>
      <div class="scout-asathlete__body"></div>
    </div>`;
  const body = ov.querySelector('.scout-asathlete__body');
  const cache = new Map(); // pid -> jogos dela, já recortados
  let closeDlg = () => {};

  const pick = () => {
    body.innerHTML = `
      <p class="muted" style="margin:0 0 0.75rem">Escolhe uma atleta para ver a página deste jogo tal como lhe aparece no portal: só os números dela, as colegas sem nome e a equipa em totais.</p>
      <div class="scout-asathlete__list">
        ${roster.map((p) => {
          const n = played[p.id] || 0;
          const off = !n && !acted.has(p.id);
          return `<button type="button" class="scout-asathlete__pick${off ? ' is-off' : ''}" data-aa="${esc(p.id)}">
            <span class="scout-asathlete__num">${esc(p.num || '–')}</span>
            <span class="scout-asathlete__name">${esc(p.name)}</span>
            <span class="muted">${off ? 'não jogou' : `${n} pts em campo`}</span>
          </button>`;
        }).join('')}
      </div>`;
    body.querySelectorAll('[data-aa]').forEach((b) => b.addEventListener('click', () => show(b.dataset.aa)));
    body.querySelector('[data-aa]')?.focus();
  };

  const show = async (pid) => {
    const p = roster.find((r) => String(r.id) === String(pid));
    const name = p?.name || 'Atleta';
    body.innerHTML = loadingHTML(`A abrir o jogo da ${name}…`);
    let games = cache.get(pid);
    if (!games) {
      try {
        const rows = await loadPlayerScoutGames(pid, inCurrentSeason(g.game_date) ? seasonStart() : null);
        if (!rows.some((r) => r.id === g.id)) rows.push({ ...g, data: g.data });
        games = rows
          .sort((a, b) => String(b.game_date || '').localeCompare(String(a.game_date || '')))
          .map((r) => asAthleteSees(r, pid));
        cache.set(pid, games);
      } catch (err) {
        body.innerHTML = `${errorHTML(dbErrorMessage(err))}<button type="button" class="btn btn--ghost btn--sm" data-aa-back>‹ Outra atleta</button>`;
        body.querySelector('[data-aa-back]').addEventListener('click', pick);
        return;
      }
    }
    if (!ov.isConnected) return;
    const me = state.players.find((x) => x.id === pid) || { id: pid, name };
    body.innerHTML = `
      <div class="scout-asathlete__bar">
        <span>O que <strong>${esc(name)}</strong> vê no portal</span>
        <button type="button" class="btn btn--ghost btn--sm" data-aa-back>‹ Outra atleta</button>
      </div>
      <div class="scout-asathlete__page"></div>`;
    body.querySelector('[data-aa-back]').addEventListener('click', pick);
    renderAthleteGamePreview(body.querySelector('.scout-asathlete__page'), {
      me, games, gameId: g.id, male, onClose: pick,
    });
  };

  closeDlg = wireDialog(ov, { initialFocus: '.modal__close' });
  pick();
  return closeDlg;
}

// --- Blocos de estatística (secção, detalhe e ecrã de jogo) -----------------

function setFilterHTML(data, cur) {
  return `<div class="cal-toggle" role="group" aria-label="Filtro de set">
    <button class="cal-toggle__btn ${cur === 'all' ? 'cal-toggle__btn--active' : ''}" type="button" data-set="all" aria-pressed="${cur === 'all'}">Total</button>
    ${data.sets.map((_, i) => `<button class="cal-toggle__btn ${cur === String(i) ? 'cal-toggle__btn--active' : ''}" type="button" data-set="${i}" aria-pressed="${cur === String(i)}">${i + 1}º set</button>`).join('')}
  </div>`;
}

// --- Análise pós-jogo e rotações -------------------------------------------
//
// As dicas vêm de `scout-insights.js` (regras com mínimos, cada uma com o
// número que a sustenta). Aparecem no detalhe de um jogo TERMINADO: a meio do
// jogo uma "rotação mais difícil" com seis rallies é ruído.

function analysisBlock(data, season) {
  const isSetter = setterFinder();
  const tips = gameInsights(data, { season, isSetter, roleOf: roleFinder() });
  return `${standoutsBlock(data)}<section class="scout-part">
    <h3 class="scout-part__title">Análise do jogo</h3>
    ${tips.length
      ? `<ul class="scout-tips">${tips.map((t) => `<li class="scout-tip scout-tip--${t.tone}">
          <span class="scout-tip__icon" aria-hidden="true">${t.icon}</span>
          <div><strong>${esc(t.title)}</strong><p>${esc(t.text)}</p></div></li>`).join('')}</ul>`
      : '<p class="muted" style="margin:0">Ainda não há ações que cheguem para tirar conclusões deste jogo.</p>'}
    ${rotationBlock([data])}
  </section>`;
}

// As jogadoras em destaque no jogo: um cartão por jogadora (até 3), cada uma
// pelo que fez de melhor contra a equipa nesse jogo (`gameStandouts`). Vem à
// cabeça do detalhe: é a primeira pergunta depois de um jogo, e a que se leva
// ao balneário. Sem ninguém claramente acima da equipa, não aparece — um
// destaque inventado num jogo cinzento tira valor aos verdadeiros.
function standoutsBlock(data) {
  const list = gameStandouts(data);
  if (!list.length) return '';
  const pct = (v) => `${Math.round(v * 100)}%`;
  return `<section class="scout-part">
    <h3 class="scout-part__title">Jogadoras em destaque</h3>
    <ul class="scout-stars">${list.map((r) => `<li class="scout-star">
      <strong class="scout-star__name">${esc(r.name)}</strong>
      <ul class="scout-star__why">${r.reasons.slice(0, 2).map((x) => `<li><b>${esc(x.label)}</b> ${pct(x.rate)} ${esc(x.what)} em ${x.n} <span class="muted">· equipa ${pct(x.team)}</span></li>`).join('')}</ul>
      ${r.played ? `<span class="muted scout-star__played">${r.played} pontos em campo</span>` : ''}
    </li>`).join('')}</ul>
    <p class="muted scout-footnote">Cada jogadora medida no seu fundamento contra a equipa neste jogo — por isso a líbero entra pela receção e a oposta pelo ataque. Conta a diferença para a equipa e em quantas ações assenta (mínimo de 6, e 10 pontos acima).</p>
  </section>`;
}

// Pontos por rotação, com side-out (recebemos) e break-point (servimos)
// separados: são fases diferentes do jogo e treinam-se à parte.
function rotationBlock(datas, { multi = false } = {}) {
  const isSetter = setterFinder();
  const { list, tot } = rotationStats(datas, { isSetter });
  if (!tot.n) return '';
  const p = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  const anySetter = list.some((r) => r.setter);
  const rate = (r) => (r.n ? r.won / r.n : 0);
  // Cada fase compara-se com a MÉDIA DA EQUIPA nessa fase, e não com 50%: o
  // side-out ganha-se muito mais vezes do que o break-point, e uma rotação a
  // 45% de break-point pode ser das melhores. O total da linha (Ganhos, %) fica
  // sem cor pela mesma razão — mistura as duas fases.
  const phaseCell = (won, n, avg) => {
    if (!n) return '<td>—</td>';
    const v = won / n;
    const tone = n < 5 || avg == null ? '' : v >= avg + 0.1 ? 'ok' : v <= avg - 0.1 ? 'danger' : '';
    return `<td${tone ? ` class="scout-rot__ph scout-rot__ph--${tone}"` : ''}>${p(won, n)} <span class="muted">${won}/${n}</span></td>`;
  };
  const soAvg = tot.so ? tot.soWon / tot.so : null;
  const bpAvg = tot.bp ? tot.bpWon / tot.bp : null;
  const body = `
    <div class="scout-kpis scout-kpis--sm">
      <div class="scout-kpi"><span class="muted">Side-out</span><strong>${p(tot.soWon, tot.so)}</strong>
        <span class="muted scout-kpi__legend">ganhámos ${tot.soWon} de ${tot.so} quando o adversário servia</span></div>
      <div class="scout-kpi"><span class="muted">Break-point</span><strong>${p(tot.bpWon, tot.bp)}</strong>
        <span class="muted scout-kpi__legend">ganhámos ${tot.bpWon} de ${tot.bp} quando servíamos nós</span></div>
    </div>
    <div class="table-wrap"><table class="no-stack scout-table scout-rot">
      <thead><tr><th>Rotação</th><th>Pontos</th><th>Ganhos</th><th class="scout-rot__bar-h">%</th><th>Side-out</th><th>Break-point</th></tr></thead>
      <tbody>${list.map((r) => {
        const l = rotationLabel(r, datas);
        const v = rate(r);
        return `<tr${r.n < 6 ? ' class="scout-rot--few"' : ''}>
          <td title="${esc(l.long)}"><strong>${esc(l.short)}</strong>${r.setter ? '' : ' <span class="muted">a servir</span>'}</td>
          <td>${r.n}</td><td>${r.won}</td>
          <td class="scout-rot__bar"><span class="scout-rot__track"><span class="sc-tone--neutral" style="width:${Math.round(v * 100)}%"></span></span>${p(r.won, r.n)}</td>
          ${phaseCell(r.soWon, r.so, soAvg)}
          ${phaseCell(r.bpWon, r.bp, bpAvg)}</tr>`;
      }).join('')}</tbody></table></div>
    <p class="muted scout-footnote">${anySetter
      ? 'R1 a R6 = zona onde está a distribuidora (lida da posição na ficha).'
      : 'Nenhuma atleta tem "Distribuidora" na posição da ficha, por isso cada rotação diz quem estava a servir (zona 1). Com a posição preenchida passa a R1–R6, que se compara entre jogos.'}
      Side-out e break-point a verde ou vermelho quando estão 10 pontos acima ou abaixo da média da equipa nessa fase (com 5 rallies ou mais) — compara-se side-out com side-out, porque ganha-se muito mais vezes do que o break-point.
      Rotações com menos de 6 pontos ficam a cinzento: são poucas para concluir.</p>`;
  return multi
    ? `<section class="scout-part"><h3 class="scout-part__title">Por rotação</h3>${body}</section>`
    : `<h4 class="scout-part__sub">Por rotação</h4>${body}`;
}

// Grupos da tabela por ação — só entram os das ações que se marcaram. Cada
// grupo leva os ERROS da ação: o total de erros da atleta sozinho não diz se
// foram cinco serviços na rede ou cinco receções, e é isso que decide o que
// se treina na terça.
const STAT_GROUPS = [
  ['SERVICE', 'Serviço', (s) => [s.srv, s.ace, s.srvErr, fmtPct(s.effS)], ['Tot', 'Ace', 'Err', 'Ef.']],
  ['RECEPTION', 'Receção', (s) => [s.rec, s.recErr, fmtPct(s.posR), fmtPct(s.perfR)], ['Tot', 'Err', 'Pos', 'Perf']],
  ['ATTACK', 'Ataque', (s) => [s.atk, s.kill, s.atkErr, s.atkBlk, fmtPct(s.effA)], ['Tot', 'Pto', 'Err', 'Blq', 'Ef.']],
  ['BLOCK', 'Bloco', (s) => [s.blkT, s.blk, s.blkErr], ['Tot', 'Pto', 'Err']],
  ['DEFENSE', 'Defesa', (s) => [s.def, s.defErr, fmtPct(s.posD)], ['Tot', 'Err', 'Pos']],
  ['SETTING', 'Passe', (s) => [s.pas, s.pasErr, fmtPct(s.posP)], ['Tot', 'Err', 'Pos']],
];

// O número que resume cada ação no quadro "Por ação".
const ACTION_KEY = {
  SERVICE: ['Eficácia', (s) => fmtPct(s.effS)],
  RECEPTION: ['Positiva', (s) => fmtPct(s.posR)],
  ATTACK: ['Eficácia', (s) => fmtPct(s.effA)],
  BLOCK: ['Pontos', (s) => String(s.blk)],
  DEFENSE: ['Positiva', (s) => fmtPct(s.posD)],
  SETTING: ['Positivo', (s) => fmtPct(s.posP)],
};
const Q_TONE = { PERFECT: 'ok', OK: 'info', BAD: 'neutral', BLOCKED: 'warn', ERROR: 'danger' };

// A equipa por ação: a distribuição da qualidade (# + − / =) numa barra, com
// os erros à vista. É a pergunta "onde é que perdemos pontos?", que a tabela
// por atleta só responde somando colunas de cabeça.
function actionsBlock(tc, ts, used) {
  const ts2 = playerStats(tc);
  const rows = STAT_GROUPS.filter(([k]) => used.has(k)).map(([k, label]) => {
    const qs = ROWS.filter((q) => ACT[k].q[q]);
    const vals = qs.map((q) => [q, tc[`${k}.${q}`] || 0]);
    const total = vals.reduce((a, [, n]) => a + n, 0);
    if (!total) return '';
    const err = tc[`${k}.ERROR`] || 0;
    const [kl, kf] = ACTION_KEY[k];
    return `<div class="scout-act">
      <div class="scout-act__head">
        <strong>${esc(label)}</strong><span class="muted">${total}</span>
        <span class="scout-act__err${err ? ' scout-act__err--on' : ''}">${err} erro${err === 1 ? '' : 's'}${total ? ` · ${Math.round((err / total) * 100)}%` : ''}</span>
        <span class="scout-act__key">${kl} <b>${kf(ts2)}</b></span>
      </div>
      <div class="sc-bar" role="img" aria-label="${esc(`${label}: ${vals.filter(([, n]) => n).map(([q, n]) => `${n} ${QN[q]}`).join(', ')}`)}">
        ${vals.filter(([, n]) => n).map(([q, n]) => `<span class="sc-bar__seg sc-tone--${Q_TONE[q]}" style="flex-grow:${n}"></span>`).join('')}
      </div>
      <p class="sc-legend">${vals.filter(([, n]) => n).map(([q, n]) => `<span><i class="sc-dot sc-tone--${Q_TONE[q]}"></i>${SYM[q]} ${n}</span>`).join('')}</p>
    </div>`;
  }).join('');
  const other = tc['OTHER.ERROR'] || 0;
  if (!rows && !other) return '';
  return `<section class="scout-part">
    <h3 class="scout-part__title">Por ação</h3>
    <div class="scout-acts">${rows}</div>
    <p class="muted scout-footnote">${ts.ourErr} erros nossos no total${other ? ` · ${other} erro${other === 1 ? '' : 's'} noutras ações (rede, invasão…)` : ''} · # perfeito · + bom · − fraco · / bloqueado · = erro</p>
  </section>`;
}

// O ataque por FASE: side-out (K1, a partir da receção) e transição (K2, a
// partir de defesa ou de uma bola que voltou), e o K1 partido pela qualidade
// da receção. Sai da ordem das ações no rally — não pede nada a mais a quem
// marca (`phaseStats` no motor). A eficácia de ataque da tabela mistura as
// duas fases, e são fases que se treinam à parte.
const REC_LABEL = { PERFECT: 'Receção #', OK: 'Receção +', BAD: 'Receção −', NONE: 'Sem receção marcada' };
function phaseBlock(datas, f, used) {
  if (!used.has('ATTACK')) return '';
  const ph = phaseStats(datas, f);
  if (!ph.k1.n && !ph.k2.n) return '';
  const effTxt = (o) => (o.n ? fmtPct(atkEff(o)) : '—');
  const line = (o) => `${o.kill} pto · ${o.err} err · ${o.blk} blq em ${o.n}`;
  const recRows = K1_RECEPTIONS.filter((q) => ph.byRec[q].n);
  return `<section class="scout-part">
    <h3 class="scout-part__title">Ataque por fase</h3>
    <div class="scout-kpis scout-kpis--sm">
      <div class="scout-kpi"><span class="muted">Side-out (K1)</span><strong>${effTxt(ph.k1)}</strong>
        <span class="muted scout-kpi__legend">eficácia do 1.º ataque depois da receção · ${line(ph.k1)}</span></div>
      <div class="scout-kpi"><span class="muted">Transição (K2)</span><strong>${effTxt(ph.k2)}</strong>
        <span class="muted scout-kpi__legend">eficácia depois de defesa ou bola que voltou · ${line(ph.k2)}</span></div>
    </div>
    ${recRows.length ? `<div class="table-wrap"><table class="no-stack scout-table">
      <thead><tr><th>K1 por receção</th><th>Ataques</th><th>Pto</th><th>Err</th><th>Blq</th><th>Ef.</th></tr></thead>
      <tbody>${recRows.map((q) => {
        const o = ph.byRec[q];
        return `<tr${o.n < 6 ? ' class="scout-rot--few"' : ''}><td>${REC_LABEL[q]}</td><td>${o.n}</td><td>${o.kill}</td><td${o.err ? ' class="scout-table__err"' : ''}>${o.err}</td><td>${o.blk}</td><td><strong>${effTxt(o)}</strong></td></tr>`;
      }).join('')}</tbody></table></div>` : ''}
    <p class="muted scout-footnote">K1 = o primeiro ataque nosso num rally em que o adversário serviu; K2 = os outros (servimos nós, ou o 1.º ataque não acabou o rally). A receção é a última marcada antes do ataque — para a tabela por receção, marca-se a receção e o ataque do mesmo rally. Grupos com menos de 6 ataques ficam a cinzento.</p>
  </section>`;
}

// =============================================================================
// Padrões do jogo (`scout-patterns.js`)
// =============================================================================
//
// "Onde" e "quando", e não só "quanto": séries de pontos perdidos, final de
// set, serviço pelo efeito, receção por rotação, com e sem cada atleta em
// campo, set a set e ataque por zona. Tudo sai das ações já marcadas — nenhum
// toque a mais no banco, e serve também os jogos antigos.
//
// Cada padrão é um `<details>` fechado com o número que o resume no cabeçalho:
// são sete quadros, e abertos de uma vez eram cinco ecrãs entre a análise e a
// tabela por atleta. Quem prepara a conversa com a equipa abre os que lhe
// interessam; o estado sobrevive ao re-desenho (`open`).

const pctN = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const PAT_MIN = 10; // rallies para uma percentagem de equipa contar
function nameIn(datas, id) {
  for (const d of datas) { const p = findPlayer(d, id); if (p) return `${p.num} · ${shortName(p.name)}`; }
  return '—';
}
// Uma célula de percentagem com cor quando se afasta de uma referência.
function cmpCell(won, n, ref, { min = 5, gap = 0.1, few = '—' } = {}) {
  if (!n) return `<td class="muted">${few}</td>`;
  const v = won / n;
  const tone = n < min || ref == null ? '' : v >= ref + gap ? 'ok' : v <= ref - gap ? 'danger' : '';
  return `<td${tone ? ` class="scout-rot__ph scout-rot__ph--${tone}"` : ''}>${pctN(won, n)} <span class="muted">${won}/${n}</span></td>`;
}
function patGroup(key, title, count, body, open) {
  if (!body) return '';
  return `<details class="group scout-pat" data-pat="${key}"${open.has(key) ? ' open' : ''}>
    <summary class="group__head"><span class="group__title">${esc(title)}</span>${count ? `<span class="group__count">${esc(count)}</span>` : ''}</summary>
    <div class="scout-pat__body">${body}</div>
  </details>`;
}

function patternsBlock(datas, f, { multi = false, open = new Set() } = {}) {
  const isSetter = setterFinder();
  const used = usedCols(datas);
  const parts = [
    zonesPattern(datas, f, used, open),
    runsPattern(datas, f, isSetter, multi, open),
    pressurePattern(datas, f, used, open),
    servePattern(datas, f, open),
    receptionPattern(datas, f, isSetter, used, open),
    courtPattern(datas, f, multi, open),
    serveZonesPattern(datas, f, open),
    recZonesPattern(datas, f, open),
    errTypesPattern(datas, f, open),
    f === 'all' ? setsPattern(datas, multi, used, open) : '',
  ].join('');
  if (!parts) return '';
  return `<section class="scout-part">
    <h3 class="scout-part__title">Padrões ${multi ? 'da época' : 'do jogo'}</h3>
    <p class="muted scout-footnote">Onde e quando se ganharam e perderam os pontos. Sai da ordem das ações já marcadas, sem marcar nada a mais.${f === 'all' ? '' : ' Só o set escolhido.'}</p>
    <div class="scout-pats">${parts}</div>
  </section>`;
}

function wirePatterns(root, open) {
  root.querySelectorAll('details[data-pat]').forEach((d) => d.addEventListener('toggle', () => {
    if (d.open) open.add(d.dataset.pat); else open.delete(d.dataset.pat);
  }));
}

// --- Ataque por zona e distribuição ---
function zonesPattern(datas, f, used, open) {
  if (!used.has('ATTACK')) return '';
  const az = attackZoneStats(datas, { roleOf: roleFinder(), f });
  const total = zoneTotal(az.all);
  if (!total) return '';
  const zs = ATTACK_ZONES.filter((k) => az.all[k].n);
  const eff = (o) => (o.n ? fmtPct(atkEff(o)) : '—');
  const table = `<div class="table-wrap"><table class="no-stack scout-table">
    <thead><tr><th>Zona</th><th>Ataques</th><th>% do total</th><th>Pto</th><th>Err</th><th>Blq</th><th>Ef.</th></tr></thead>
    <tbody>${zs.map((k) => {
      const o = az.all[k];
      return `<tr${o.n < 6 ? ' class="scout-rot--few"' : ''}><td>${esc(ZONE_LABEL[k])}</td><td>${o.n}</td><td>${pctN(o.n, total)}</td><td>${o.kill}</td><td${o.err ? ' class="scout-table__err"' : ''}>${o.err}</td><td>${o.blk}</td><td><strong>${eff(o)}</strong></td></tr>`;
    }).join('')}</tbody></table></div>`;
  // A distribuição: para onde foi a bola em cada situação, em % da linha, com a
  // eficácia de cada zona por baixo.
  const REC = { PERFECT: 'K1 · receção #', OK: 'K1 · receção +', BAD: 'K1 · receção −', NONE: 'K1 · sem receção marcada' };
  const lines = [...K1_RECEPTIONS.map((q) => [REC[q], az.byRec[q]]), ['Transição (K2)', az.k2]]
    .map(([l, z]) => [l, z, zoneTotal(z)]).filter(([, , n]) => n);
  const dz = ATTACK_ZONES.filter((k) => lines.some(([, z]) => z[k].n));
  const dist = lines.length ? `<h4 class="scout-part__sub">Distribuição: para onde foi a bola</h4>
    <div class="table-wrap"><table class="no-stack scout-table scout-dist">
      <thead><tr><th>Situação</th><th>Ataques</th>${dz.map((k) => `<th>${esc(ZONE_LABEL[k])}</th>`).join('')}</tr></thead>
      <tbody>${lines.map(([l, z, n]) => `<tr${n < 6 ? ' class="scout-rot--few"' : ''}><td>${esc(l)}</td><td>${n}</td>${dz.map((k) => {
        const o = z[k];
        return o.n ? `<td><strong>${pctN(o.n, n)}</strong><span class="muted scout-dist__eff">ef. ${eff(o)} · ${o.n}</span></td>` : '<td class="muted">—</td>';
      }).join('')}</tr>`).join('')}</tbody></table></div>` : '';
  const unknown = az.all['?'].n;
  return patGroup('zonas', 'Ataque por zona e distribuição', `${total} ataques`, `${table}${dist}
    <p class="muted scout-footnote">A zona deduz-se da posição da ficha e de onde a atleta estava em campo: à frente, ponta na 4, central na 3, oposta na 2; atrás, oposta na 1 e ponta de pipe. "2.º toque" é a distribuidora a atacar. Uma ponta que ataca da 2 numa combinação conta como zona 4.${unknown ? ` ${unknown} ataque${unknown === 1 ? '' : 's'} de atletas sem posição na ficha.` : ''} Na distribuição, a percentagem é da linha (para onde foi a bola nessa situação) e por baixo vem a eficácia dessa zona.</p>`, open);
}

// --- Séries de pontos perdidos ---
function runsPattern(datas, f, isSetter, multi, open) {
  const rl = runsLost(datas, { isSetter, f });
  if (!rl.runs.length) {
    return patGroup('series', 'Séries de pontos perdidos', 'nenhuma', '<p class="muted" style="margin:0">Nunca perdemos 3 ou mais pontos seguidos.</p>', open);
  }
  const START = { SERVICE: 'Erro de serviço', RECEPTION: 'Erro de receção', ATTACK: 'Erro de ataque', BLOCK: 'Erro de bloco', DEFENSE: 'Erro de defesa', SETTING: 'Erro de passe', OTHER: 'Outro erro nosso', OPPONENT: 'Ponto do adversário' };
  const byRot = `<div class="table-wrap"><table class="no-stack scout-table">
    <thead><tr><th>Rotação</th><th>Séries</th><th>Pontos perdidos</th></tr></thead>
    <tbody>${rl.byRot.map((r) => `<tr><td><strong>${esc(rotationLabel(r, datas).short)}</strong></td><td>${r.runs}</td><td>${r.points}</td></tr>`).join('')}</tbody></table></div>`;
  const starts = `<p class="scout-pat__line"><strong>Como começaram:</strong> ${Object.entries(rl.starts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${START[k] || k} ${n}`).join(' · ')}</p>`;
  const list = multi ? '' : `<ul class="scout-runs">${rl.runs.map((r) => {
    const d = r.g;
    return `<li><span><strong>${r.len} pontos</strong> · ${r.set + 1}º set, de ${r.from.our}-${r.from.their} para ${r.to.our}-${r.to.their} · ${esc(rotationLabel(r.rot, d).short)}</span>
      <span class="muted">Começou ${esc(startPhrase(r, d))}; ${r.errs} erro${r.errs === 1 ? '' : 's'} nosso${r.errs === 1 ? '' : 's'}.</span></li>`;
  }).join('')}</ul>`;
  return patGroup('series', 'Séries de pontos perdidos', `${rl.runs.length} · ${rl.points} pts`, `${list}${starts}${byRot}
    <p class="muted scout-footnote">Séries de 3 ou mais pontos seguidos para o adversário. Uma série acontece toda na mesma rotação (só se roda ao ganhar o side-out), por isso a rotação é a que ficou presa. O que mais importa é como começou.</p>`, open);
}

// --- Final de set disputado ---
function pressurePattern(datas, f, used, open) {
  const pr = pressureStats(datas, { f });
  const P = pr.pressure.r;
  const R = pr.rest.r;
  if (!P.n) return '';
  const rate = (o) => (o.n ? o.won / o.n : null);
  const kpi = (label, a, an, b, bn, legend) => `<div class="scout-kpi"><span class="muted">${label}</span><strong>${pctN(a, an)}</strong>
    <span class="muted scout-kpi__legend">${legend} · resto do jogo ${pctN(b, bn)}</span></div>`;
  const kpis = `<div class="scout-kpis scout-kpis--sm">
    ${kpi('Pontos ganhos', P.won, P.n, R.won, R.n, `${P.won} de ${P.n}`)}
    ${kpi('Side-out', P.soWon, P.so, R.soWon, R.so, `${P.soWon} de ${P.so}`)}
    ${kpi('Break-point', P.bpWon, P.bp, R.bpWon, R.bp, `${P.bpWon} de ${P.bp}`)}
    ${kpi('Perdidos por erro nosso', P.lostErr, P.lost, R.lostErr, R.lost, `${P.lostErr} de ${P.lost}`)}
  </div>`;
  const fund = QUALITY.filter((q) => used.has(q.k)).map((q) => [q, qualityOf(pr.pressure.team, q.k), qualityOf(pr.rest.team, q.k)]).filter(([, a]) => a.n);
  const fundTable = fund.length ? `<div class="table-wrap"><table class="no-stack scout-table">
    <thead><tr><th>Fundamento</th><th>No final</th><th>No resto</th></tr></thead>
    <tbody>${fund.map(([q, a, b]) => `<tr${a.n < 5 ? ' class="scout-rot--few"' : ''}><td>${esc(q.label)} <span class="muted">${esc(q.what)}</span></td>${cmpCell(a.good, a.n, b.rate)}<td>${pctN(b.good, b.n)} <span class="muted">${b.good}/${b.n}</span></td></tr>`).join('')}</tbody></table></div>` : '';
  // Por atleta: o fundamento em que ela mais mexe na bola no final, contra o
  // que é normal NELA no resto do jogo (não contra as colegas).
  const rows = [];
  for (const id of Object.keys(pr.pressure.byPid)) {
    for (const q of QUALITY) {
      const a = qualityOf(pr.pressure.byPid[id], q.k);
      const b = qualityOf(pr.rest.byPid[id] || {}, q.k);
      if (a.n < 4 || b.n < 5) continue;
      rows.push({ id, q, a, b, gap: a.rate - b.rate });
    }
  }
  rows.sort((x, y) => x.gap - y.gap);
  const pl = rows.length ? `<h4 class="scout-part__sub">Cada atleta contra ela própria</h4>
    <div class="table-wrap"><table class="no-stack scout-table">
      <thead><tr><th>Atleta</th><th>Fundamento</th><th>No final</th><th>No resto</th></tr></thead>
      <tbody>${rows.slice(0, 10).map((r) => `<tr><td>${esc(nameIn(datas, r.id))}</td><td>${esc(r.q.label)}</td>${cmpCell(r.a.good, r.a.n, r.b.rate, { min: 4 })}<td>${pctN(r.b.good, r.b.n)} <span class="muted">${r.b.good}/${r.b.n}</span></td></tr>`).join('')}</tbody></table></div>` : '';
  const dir = R.n >= 15 && P.n >= PAT_MIN ? (rate(P) - rate(R) <= -0.1 ? ' ↓' : rate(P) - rate(R) >= 0.1 ? ' ↑' : '') : '';
  return patGroup('pressao', 'Final de set disputado', `${P.n} rallies${dir}`, `${kpis}${fundTable}${pl}
    <p class="muted scout-footnote">Final de set disputado = alguma equipa com 20 pontos ou mais (10 no 5.º set) e a diferença em 3 ou menos. A cor compara com o resto do jogo (10 pontos acima ou abaixo). Por atleta, só quem tem 4 ações ou mais no final, comparada com ela própria, e no máximo dez linhas, primeiro as que mais caem.</p>`, open);
}

// --- Serviço pelo efeito ---
function servePattern(datas, f, open) {
  const ss = serveStats(datas, { f });
  if (!ss.tot.n) return '';
  const ref = ss.tot.n ? ss.tot.won / ss.tot.n : null;
  const anyMarked = ss.tot.marked > 0;
  const body = `<div class="table-wrap"><table class="no-stack scout-table">
    <thead><tr><th>Atleta</th><th>Serviços</th><th>Ganhámos o ponto</th>${anyMarked ? '<th>Ases</th><th>Erros</th><th>Com a bola em jogo</th>' : ''}</tr></thead>
    <tbody>${ss.list.map((o) => `<tr${o.n < 5 ? ' class="scout-rot--few"' : ''}><td>${esc(nameIn(datas, o.pid))}</td><td>${o.n}</td>${cmpCell(o.won, o.n, ref)}${anyMarked ? `<td>${o.ace}</td><td${o.err ? ' class="scout-table__err"' : ''}>${o.err}</td><td>${o.inPlay ? `${pctN(o.inPlayWon, o.inPlay)} <span class="muted">${o.inPlayWon}/${o.inPlay}</span>` : '—'}</td>` : ''}</tr>`).join('')}</tbody>
    <tfoot><tr class="scout-table__total"><td>Equipa</td><td>${ss.tot.n}</td><td>${pctN(ss.tot.won, ss.tot.n)}</td>${anyMarked ? `<td>${ss.tot.ace}</td><td>${ss.tot.err}</td><td>${ss.tot.inPlay ? pctN(ss.tot.inPlayWon, ss.tot.inPlay) : '—'}</td>` : ''}</tr></tfoot></table></div>`;
  return patGroup('servico', 'Serviço: o que acontece depois', `break-point ${pctN(ss.tot.won, ss.tot.n)}`, `${body}
    <p class="muted scout-footnote">Cada linha são os rallies em que a atleta serviu. "Ganhámos o ponto" é o break-point dela (a verde ou vermelho quando está 10 pontos acima ou abaixo da equipa). "Com a bola em jogo" tira os ases e os erros: é a pergunta "o meu serviço dificultou a vida ao adversário?", que o serviço que só entra não responde.</p>`, open);
}

// --- Receção por rotação ---
function receptionPattern(datas, f, isSetter, used, open) {
  if (!used.has('RECEPTION')) return '';
  const rr = receptionByRotation(datas, { isSetter, f });
  if (!rr.rows.length) return '';
  const cell = (c, avg) => {
    if (!c || !c.n) return '<td class="muted">—</td>';
    const v = c.good / c.n;
    const tone = c.n < 4 || avg == null ? '' : v >= avg + 0.15 ? 'ok' : v <= avg - 0.15 ? 'danger' : '';
    return `<td${tone ? ` class="scout-rot__ph scout-rot__ph--${tone}"` : ''}>${pctN(c.good, c.n)} <span class="muted">${c.n}</span></td>`;
  };
  const body = `<div class="table-wrap"><table class="no-stack scout-table">
    <thead><tr><th>Atleta</th>${rr.rots.map((r) => `<th>${esc(rotationLabel(r, datas).short)}</th>`).join('')}<th>Total</th></tr></thead>
    <tbody>${rr.rows.map((row) => {
      const avg = row.tot.n ? row.tot.good / row.tot.n : null;
      return `<tr><td>${esc(nameIn(datas, row.pid))}</td>${rr.rots.map((r) => cell(row.byRot[r.key], avg)).join('')}<td><strong>${pctN(row.tot.good, row.tot.n)}</strong> <span class="muted">${row.tot.n}</span></td></tr>`;
    }).join('')}</tbody>
    <tfoot><tr class="scout-table__total"><td>Equipa</td>${rr.rots.map((r) => { const c = rr.team[r.key]; return `<td>${c ? pctN(c.good, c.n) : '—'}</td>`; }).join('')}<td></td></tr></tfoot></table></div>`;
  return patGroup('rececao', 'Receção por rotação', `${rr.rows.length} recetora${rr.rows.length === 1 ? '' : 's'}`, `${body}
    <p class="muted scout-footnote">Receções boas (# ou +) de cada atleta em cada rotação, com o número de receções ao lado. A verde ou vermelho quando está 15 pontos acima ou abaixo do total DELA (com 4 receções ou mais): a mesma recetora pode estar bem em quatro rotações e perdida numa.</p>`, open);
}

// --- Com e sem a atleta em campo ---
function courtPattern(datas, f, multi, open) {
  const list = onCourtStats(datas, { f }).filter((r) => r.on.n >= PAT_MIN);
  if (!list.length) return '';
  const pair = (onW, onN, offW, offN) => {
    const ok = onN >= PAT_MIN && offN >= PAT_MIN;
    const gap = ok ? onW / onN - offW / offN : 0;
    const tone = ok && gap >= 0.1 ? 'ok' : ok && gap <= -0.1 ? 'danger' : '';
    return `<td${tone ? ` class="scout-rot__ph scout-rot__ph--${tone}"` : ''}>${pctN(onW, onN)}</td><td class="muted">${offN >= PAT_MIN ? pctN(offW, offN) : '—'}</td>`;
  };
  const anyOff = list.some((r) => r.off.n >= PAT_MIN);
  const body = `<div class="table-wrap"><table class="no-stack scout-table">
    <thead><tr><th rowspan="2">Atleta</th><th rowspan="2">Rallies em campo</th><th colspan="2" class="scout-table__grp">Side-out</th><th colspan="2" class="scout-table__grp">Break-point</th></tr>
      <tr><th>com ela</th><th>sem ela</th><th>com ela</th><th>sem ela</th></tr></thead>
    <tbody>${list.map((r) => `<tr><td>${esc(nameIn(datas, r.pid))}</td><td>${r.on.n}</td>${pair(r.on.soWon, r.on.so, r.off.soWon, r.off.so)}${pair(r.on.bpWon, r.on.bp, r.off.bpWon, r.off.bp)}</tr>`).join('')}</tbody></table></div>`;
  return patGroup('campo', 'Com e sem cada atleta em campo', '', `${body}
    <p class="muted scout-footnote">O side-out e o break-point da equipa nos rallies em que a atleta estava em campo e nos outros. Mostra o valor que não aparece em contagem nenhuma (a central que fecha o bloco, a líbero que segura a receção). A verde ou vermelho com 10 pontos de diferença, quando os dois lados têm ${PAT_MIN} rallies ou mais.${!multi || !anyOff ? ' Num jogo, quem joga tudo não tem "sem ela" com que comparar: é nos totais da época que isto fala.' : ''}</p>`, open);
}

// --- Zonas marcadas (detalhe opcional) ---
// O campo desenhado como se vê do nosso lado: no serviço o ADVERSÁRIO (a fila
// de trás deles mais longe, por cima), na receção o nosso (rede por cima).
function zoneMapHTML(far, cell) {
  const rows = far ? [[1, 6, 5], [2, 3, 4]] : [[4, 3, 2], [5, 6, 1]];
  const net = '<div class="scout-zmap__net">rede</div>';
  const grid = rows.map((r) => r.map((z) => cell(z)).join('')).join('');
  return `<div class="scout-zmap${far ? ' scout-zmap--far' : ''}">${far ? `${grid}${net}` : `${net}${grid}`}</div>`;
}
function zoneCell(z, main, sub, tone) {
  return `<div class="scout-zmap__cell${tone ? ` scout-zmap__cell--${tone}` : ''}"><span class="scout-zmap__z">Z${z}</span><strong>${main}</strong><span class="muted">${sub}</span></div>`;
}
const toneVs = (v, ref, n, min = 5, gap = 0.1) => (v == null || ref == null || n < min ? '' : v >= ref + gap ? 'ok' : v <= ref - gap ? 'danger' : '');

function serveZonesPattern(datas, f, open) {
  const st = serveZoneStats(datas, { f });
  if (!st.marked) return '';
  const all = Object.values(st.team).reduce((a, o) => ({ n: a.n + o.n, won: a.won + o.won }), { n: 0, won: 0 });
  const ref = all.n ? all.won / all.n : null;
  const map = zoneMapHTML(true, (z) => {
    const o = st.team[z];
    return o.n ? zoneCell(z, pctN(o.won, o.n), `${o.n} serv.${o.ace ? ` · ${o.ace} ase${o.ace === 1 ? '' : 's'}` : ''}`, toneVs(o.won / o.n, ref, o.n)) : zoneCell(z, '—', '0 serv.');
  });
  const ids = Object.keys(st.byPid);
  const table = ids.length ? `<div class="table-wrap"><table class="no-stack scout-table">
    <thead><tr><th>Atleta</th>${ZONES.map((z) => `<th>Z${z}</th>`).join('')}</tr></thead>
    <tbody>${ids.map((id) => `<tr><td>${esc(nameIn(datas, id))}</td>${ZONES.map((z) => {
      const o = st.byPid[id][z];
      return o.n ? `<td>${pctN(o.won, o.n)} <span class="muted">${o.n}</span></td>` : '<td class="muted">—</td>';
    }).join('')}</tr>`).join('')}</tbody></table></div>` : '';
  return patGroup('srvzonas', 'Serviço por zona', `${st.marked} serviços`, `${map}${table}
    <p class="muted scout-footnote">Onde caíram os nossos serviços (campo adversário, visto do nosso lado) e em quantos desses rallies ganhámos o ponto. A verde ou vermelho com 10 pontos de diferença para a média (5 serviços ou mais na zona). Na tabela, em quantos dos rallies de cada atleta ganhámos o ponto, por zona, com o número de serviços ao lado. Conta só os serviços que entraram e têm zona marcada: ${st.marked} de ${st.total}.</p>`, open);
}

function recZonesPattern(datas, f, open) {
  const st = receptionZoneStats(datas, { f });
  if (!st.marked) return '';
  const all = Object.values(st.team).reduce((a, o) => ({ n: a.n + o.n, good: a.good + o.good }), { n: 0, good: 0 });
  const ref = all.n ? all.good / all.n : null;
  const map = zoneMapHTML(false, (z) => {
    const o = st.team[z];
    return o.n ? zoneCell(z, pctN(o.good, o.n), `${o.n} rec. · side-out ${pctN(o.soWon, o.n)}`, toneVs(o.good / o.n, ref, o.n)) : zoneCell(z, '—', '0 rec.');
  });
  const ids = Object.keys(st.byPid);
  const table = ids.length ? `<div class="table-wrap"><table class="no-stack scout-table">
    <thead><tr><th>Atleta</th>${ZONES.map((z) => `<th>Z${z}</th>`).join('')}<th>Total</th></tr></thead>
    <tbody>${ids.map((id) => {
      const zs = st.byPid[id];
      const tot = ZONES.reduce((a, z) => ({ n: a.n + zs[z].n, good: a.good + zs[z].good }), { n: 0, good: 0 });
      const own = tot.n ? tot.good / tot.n : null;
      return `<tr><td>${esc(nameIn(datas, id))}</td>${ZONES.map((z) => {
        const o = zs[z];
        if (!o.n) return '<td class="muted">—</td>';
        const tone = toneVs(o.good / o.n, own, o.n, 4, 0.15);
        return `<td${tone ? ` class="scout-rot__ph scout-rot__ph--${tone}"` : ''}>${pctN(o.good, o.n)} <span class="muted">${o.n}</span></td>`;
      }).join('')}<td><strong>${pctN(tot.good, tot.n)}</strong> <span class="muted">${tot.n}</span></td></tr>`;
    }).join('')}</tbody></table></div>` : '';
  return patGroup('reczonas', 'Receção por zona', `${st.marked} receções`, `${map}${table}
    <p class="muted scout-footnote">Receções boas (# ou +) por zona onde estava a recetora, e o side-out a partir dela. No mapa, a verde ou vermelho com 10 pontos de diferença para a média da equipa; na tabela, com 15 pontos de diferença para o total DELA (4 receções ou mais). Conta só as receções com zona marcada: ${st.marked} de ${st.total}.</p>`, open);
}

function errTypesPattern(datas, f, open) {
  const st = errorTypeStats(datas, { f });
  const fund = Object.keys(ERR_TYPES).filter((t) => st.team[t] && st.team[t].total > st.team[t].none);
  if (!fund.length) return '';
  const label = (t) => (t === 'OTHER' ? 'Outros' : ACT[t].l);
  const line = (o, t) => [...ERR_TYPES[t].filter(([k]) => o[k]).map(([k, l]) => [o[k], l]).sort((a, b) => b[0] - a[0]).map(([n, l]) => `${l} <strong>${n}</strong>`),
    ...(o.none ? [`<span class="muted">sem tipo ${o.none}</span>`] : [])].join(' · ');
  const team = `<ul class="scout-errlist">${fund.map((t) => {
    const o = st.team[t];
    const parts = ERR_TYPES[t].filter(([k]) => o[k]);
    return `<li><div class="scout-errlist__head"><strong>${esc(label(t))}</strong><span class="muted">${o.total} erro${o.total === 1 ? '' : 's'}</span></div>
      <div class="sc-bar" role="img" aria-label="${esc(`${label(t)}: ${parts.map(([k, l]) => `${o[k]} ${l}`).join(', ')}`)}">${parts.map(([k], i) => `<span class="sc-bar__seg scout-errseg--${i}" style="flex-grow:${o[k]}"></span>`).join('')}${o.none ? `<span class="sc-bar__seg sc-tone--neutral" style="flex-grow:${o.none}"></span>` : ''}</div>
      <p class="sc-legend">${parts.map(([k, l], i) => `<span><i class="sc-dot scout-errseg--${i}"></i>${esc(l)} ${o[k]}</span>`).join('')}${o.none ? `<span><i class="sc-dot sc-tone--neutral"></i>sem tipo ${o.none}</span>` : ''}</p></li>`;
  }).join('')}</ul>`;
  const ids = Object.keys(st.byPid).filter((id) => fund.some((t) => st.byPid[id][t] && st.byPid[id][t].total > st.byPid[id][t].none));
  const table = ids.length ? `<div class="table-wrap"><table class="no-stack scout-table">
    <thead><tr><th>Atleta</th>${fund.map((t) => `<th>${esc(label(t))}</th>`).join('')}</tr></thead>
    <tbody>${ids.map((id) => `<tr><td>${esc(nameIn(datas, id))}</td>${fund.map((t) => {
      const o = st.byPid[id][t];
      return o ? `<td class="scout-errcell">${line(o, t)}</td>` : '<td class="muted">—</td>';
    }).join('')}</tr>`).join('')}</tbody></table></div>` : '';
  const typed = fund.reduce((a, t) => a + st.team[t].total - st.team[t].none, 0);
  return patGroup('erros', 'Tipo de erro', `${typed} com tipo`, `${team}${table}
    <p class="muted scout-footnote">"5 erros de serviço" e "5 serviços na rede" pedem treinos diferentes. Os erros sem tipo marcado contam-se à parte. Receção e defesa não têm tipo: o erro já diz que a bola caiu.</p>`, open);
}

// --- Set a set (jogo) / 1.º contra o último (época) ---
function setsPattern(datas, multi, used, open) {
  const buckets = multi ? firstVsLast(datas).rows : setBySet(datas[0]);
  if (buckets.length < 2) return '';
  const metric = (label, fn, show = true) => (show ? `<tr><td>${label}</td>${buckets.map((b) => `<td>${fn(b)}</td>`).join('')}</tr>` : '');
  const q = (b, k) => { const o = qualityOf(b.team, k); return o.n ? `${fmtPct(o.rate)} <span class="muted">${o.n}</span>` : '—'; };
  const st = (b) => playerStats(b.team);
  // Uma linha só entra se houver ações dessa ação em algum set: "—" em todas
  // as colunas lê-se como "não fizemos nenhuma defesa".
  const has = (k) => used.has(k) && buckets.some((b) => qualityOf(b.team, k).n);
  const body = `<div class="table-wrap"><table class="no-stack scout-table">
    <thead><tr><th></th>${buckets.map((b) => `<th>${esc(b.label)}</th>`).join('')}</tr></thead>
    <tbody>
      ${metric('Pontos ganhos', (b) => `${pctN(b.r.won, b.r.n)} <span class="muted">${b.r.won}/${b.r.n}</span>`)}
      ${metric('Side-out', (b) => pctN(b.r.soWon, b.r.so))}
      ${metric('Break-point', (b) => pctN(b.r.bpWon, b.r.bp))}
      ${metric('Perdidos por erro nosso', (b) => `${pctN(b.r.lostErr, b.r.lost)} <span class="muted">${b.r.lostErr}/${b.r.lost}</span>`)}
      ${metric('Receção positiva', (b) => q(b, 'RECEPTION'), has('RECEPTION'))}
      ${metric('Eficácia de ataque', (b) => { const s = st(b); return s.atk ? `${fmtPct(s.effA)} <span class="muted">${s.atk}</span>` : '—'; }, has('ATTACK'))}
      ${metric('Eficácia de serviço', (b) => { const s = st(b); return s.srv ? `${fmtPct(s.effS)} <span class="muted">${s.srv}</span>` : '—'; }, has('SERVICE'))}
      ${metric('Defesa positiva', (b) => q(b, 'DEFENSE'), has('DEFENSE'))}
    </tbody></table></div>`;
  const games = multi ? firstVsLast(datas).games : 0;
  return patGroup('sets', multi ? '1.º set contra o último' : 'Set a set', multi ? `${games} jogos` : `${buckets.length} sets`, `${body}
    <p class="muted scout-footnote">${multi
      ? `O 1.º set de cada jogo contra o último, nos ${games} jogos com dois sets ou mais. Diz se a equipa cai ao longo do jogo (cansaço, concentração) ou se entra a dormir.`
      : 'Os mesmos números em cada set: diz se a equipa caiu ao longo do jogo ou se entrou a dormir.'} O número pequeno é em quantas ações assenta.</p>`, open);
}

function statsBlock(datas, f, { multi = false, played = {} } = {}) {
  const ts = teamSummary(datas, f);
  const tc = teamCounts(datas, f);
  // Pela ordem das camisolas e não por pontos: ordenar por pontos punha a
  // líbero sempre no fundo, como se fosse a que jogou pior.
  const rows = playerRows(datas, f).sort((a, b) => numOf(a.p) - numOf(b.p));
  const cnt = counts(datas, f);
  const used = usedCols(datas);
  const groups = STAT_GROUPS.filter(([k]) => used.has(k));
  const min = multi ? 15 : 5;
  const bar = (parts) => {
    const s = parts.reduce((a, p) => a + p[0], 0) || 1;
    return `<div class="scout-bar">${parts.map(([v, c]) => `<span style="width:${(v / s) * 100}%;background:${c}"></span>`).join('')}</div>`;
  };
  // Destaques por QUALIDADE: a melhor percentagem em cada fundamento, entre
  // quem tem ações que cheguem nele. Contar pontos ou ases deixava a líbero
  // de fora de todos os quadros, por mais que a receção dela decidisse o jogo.
  const rank = (title, col, val) => {
    if (!used.has(col)) return '';
    const list = rows
      .map((r) => ({ r, n: qualityOf(cnt[r.id], col).n, v: val(r.s, cnt[r.id]) }))
      // Um destaque é bom por definição: uma eficácia negativa não entra.
      .filter((x) => x.v != null && x.v > 0 && x.n >= min)
      .sort((a, b) => b.v - a.v || b.n - a.n).slice(0, 3);
    return `<div class="scout-rank"><h3>${title}</h3>${list.length
      ? `<ol>${list.map(({ r, n, v }) => `<li><span>${esc(`${r.p.num} · ${shortName(r.p.name)}`)}</span><span>${fmtPct(v)} <span class="muted">(${n})</span></span></li>`).join('')}</ol>`
      : '<p class="muted">Sem destaque</p>'}</div>`;
  };
  // Os erros por ação a vermelho quando os há: numa tabela de trinta números
  // por linha, são os que se procuram primeiro.
  const cell = (v, i, h) => {
    const err = h[i] === 'Err' && Number(v) > 0;
    return `<td class="${i ? '' : 'scout-table__gl'}${err ? ' scout-table__err' : ''}">${v}</td>`;
  };
  const team = playerStats(tc);
  const meritPct = ts.our ? Math.round(((ts.our - ts.oppErr) / ts.our) * 100) : 0;
  return `
    <section class="scout-part">
      <h3 class="scout-part__title">Equipa</h3>
      <div class="scout-kpis">
        <div class="scout-kpi"><span class="muted">Pontos nossos</span><strong>${ts.our}</strong>
          ${bar([[ts.kill, 'var(--ok)'], [ts.ace, 'var(--info)'], [ts.blk, 'var(--navy-300)'], [ts.oppErr, 'var(--border)']])}
          <span class="muted scout-kpi__legend">${ts.kill} ataque · ${ts.ace} serviço · ${ts.blk} bloco · ${ts.oppErr} erros adv.</span></div>
        <div class="scout-kpi"><span class="muted">Pontos do adversário</span><strong>${ts.their}</strong>
          ${bar([[ts.ourErr, 'var(--danger)'], [ts.oppPt, 'var(--border)']])}
          <span class="muted scout-kpi__legend">${ts.ourErr} erros nossos · ${ts.oppPt} mérito do adversário</span></div>
        <div class="scout-kpi"><span class="muted">Pontos por mérito próprio</span><strong>${meritPct}%</strong>
          <span class="muted scout-kpi__legend">dos pontos ganhos vieram de ações nossas</span></div>
      </div>
    </section>
    ${actionsBlock(tc, ts, used)}
    ${phaseBlock(datas, f, used)}
    <section class="scout-part">
      <h3 class="scout-part__title">Por atleta</h3>
      ${rows.length ? `<div class="table-wrap"><table class="no-stack scout-table">
        <thead><tr><th rowspan="2">Atleta</th>${multi ? '<th rowspan="2">Jogos</th>' : ''}<th rowspan="2" title="Pontos em que esteve em campo">Pts jog.</th><th rowspan="2">Pts</th><th rowspan="2">Erros</th>
          ${groups.map(([, l, , h]) => `<th colspan="${h.length}" class="scout-table__grp">${l}</th>`).join('')}</tr>
          <tr>${groups.map(([, , , h]) => h.map((x, i) => `<th${i ? '' : ' class="scout-table__gl"'}>${x}</th>`).join('')).join('')}</tr></thead>
        <tbody>${rows.map(({ id, p, s, j }) => `<tr>
          <td>${esc(`${p.num} · ${p.name}`)}</td>${multi ? `<td>${j}</td>` : ''}<td>${played[id] || 0}</td><td><strong>${s.pts}</strong></td><td>${s.errs}</td>
          ${groups.map(([, , cells, h]) => cells(s).map((v, i) => cell(v, i, h)).join('')).join('')}</tr>`).join('')}</tbody>
        <tfoot><tr class="scout-table__total"><td>Equipa</td>${multi ? '<td></td>' : ''}<td></td><td><strong>${team.pts}</strong></td><td>${team.errs}</td>
          ${groups.map(([, , cells, h]) => cells(team).map((v, i) => cell(v, i, h)).join('')).join('')}</tr></tfoot></table></div>`
        : `<p class="muted">Sem ações registadas${f === 'all' ? '' : ' neste set'}.</p>`}
      <p class="muted scout-footnote">Pts jog. = pontos em que a atleta estava em campo · Err = erros nessa ação (ponto para o adversário) · Blq = ataques bloqueados · Ef. serviço = (ases − erros) ÷ total · Ef. ataque = (pontos − erros − bloqueados) ÷ total · Pos. = (# + +) ÷ total</p>
    </section>
    <section class="scout-part">
      <h3 class="scout-part__title">Destaques</h3>
      <div class="scout-ranks">
        ${rank('Receção positiva', 'RECEPTION', (st) => st.posR)}${rank('Eficácia de ataque', 'ATTACK', (st) => st.effA)}${rank('Defesa positiva', 'DEFENSE', (st) => st.posD)}
        ${rank('Eficácia de serviço', 'SERVICE', (st) => st.effS)}${rank('Passe positivo', 'SETTING', (st) => st.posP)}${rank('Bloco positivo', 'BLOCK', (st, o) => qualityOf(o, 'BLOCK').rate)}
      </div>
      <p class="muted scout-footnote">Destaques por qualidade, não por quantidade: a melhor percentagem em cada fundamento, entre quem tem pelo menos ${min} ações nele (entre parênteses). É assim que a líbero entra pela receção e pela defesa. Positiva = (# + +) ÷ total · Eficácia de ataque = (pontos − erros − bloqueados) ÷ total · Eficácia de serviço = (ases − erros) ÷ total.</p>
    </section>`;
}

// =============================================================================
// Ecrã de jogo
// =============================================================================

let live = null;

// Dois modos no mesmo ecrã: MARCAR (o dono do jogo) e VER AO VIVO (só
// leitura, atualiza sozinho). Um dispositivo pode passar de um a outro sem
// sair: o adjunto que estava a ver fica com a marcação quando a bateria do
// outro telemóvel morre, e quem marcava passa a ver quando lha tiram.
export function openScoutLive(row, { view = false } = {}) {
  if (live) live.close();
  const g = toGame(row);
  const DEV = deviceId();
  let mode = view ? 'view' : 'write';
  // A cópia do dispositivo tem os toques que não chegaram a sair (rede no
  // pavilhão), e ganha à nuvem — mas só se a nuvem ainda for a versão de onde
  // ela partiu (`base`, o `updated_at` que este dispositivo conhecia). Ganhava
  // por ser "mais recente", comparando a hora do telemóvel com a do servidor:
  // com o relógio adiantado, uma cópia velha reabria por cima das ações que
  // outro dispositivo marcou entretanto e apagava-as ao gravar. Cópias de
  // antes disto (sem `base`) seguem a regra antiga. Só para quem marca — quem
  // vê quer o que está na nuvem.
  const backup = view ? null : LS.get(backupKey(g.id));
  let pendingFromBackup = false;
  let staleBackup = false;
  if (backup && backup.data) {
    const hasBase = Object.prototype.hasOwnProperty.call(backup, 'base');
    const usable = hasBase
      ? (backup.base || null) === (row.updated_at || null)
      : backup.at > Date.parse(row.updated_at || 0);
    if (usable) {
      g.data = normalize(backup.data, row);
      g.status = backup.status || g.status;
      pendingFromBackup = true;
    } else if (hasBase) {
      staleBackup = true;
      LS.del(backupKey(g.id));
    }
  }
  if (!view && g.status === 'em_curso') LS.set(ACTIVE_KEY, g.id);
  // Quem tem o jogo, tal como se sabe agora. `prevWriter` é o dono que quem
  // abriu aceitou substituir: a marcação só se tira a ESSE (ou a ninguém) — se
  // entretanto um terceiro a tiver, quem volta da falta de rede não lha rouba.
  let writer = { device: row.writer_device || null, name: row.writer_name || '', at: row.writer_at || null };
  let prevWriter = writer.device;
  let owner = false;
  let claiming = null;
  let closed = false;
  let closing = false;
  let unsub = null;
  let pollTimer = null;
  let tickTimer = null;
  let beatTimer = null;

  const ui = {
    sel: null, tab: 'jogo', statSet: 'all', logOpen: window.matchMedia('(min-width: 700px)').matches,
    sync: 'ok', hit: null,
    // Índice da última ação à espera de detalhe (zona / tipo de erro). Não
    // bloqueia nada: marcar a ação seguinte larga-a, e ela fica sem detalhe.
    pend: null,
  };
  let saveTimer = null;
  let retryTimer = null;
  let saving = false;
  let again = false;
  // Há alterações que ainda não chegaram à nuvem? É ESTA a pergunta que decide
  // se se grava ao sair — e não o estado da última gravação: um toque feito
  // menos de um segundo antes de "Sair" encontrava a última gravação "ok" e o
  // temporizador cancelado, e a ação ficava só no dispositivo.
  let dirty = false;
  let wakeLock = null;
  const team = teamById(g.team_id);
  let canWrite = !view && canEdit('game_scouts');

  const overlay = document.createElement('div');
  overlay.className = 'scout-live';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Scout ao vivo');
  document.body.appendChild(overlay);
  document.body.classList.add('no-scroll');

  const D = () => g.data;
  const P = (id) => findPlayer(g.data, id) || (() => { const p = state.players.find((x) => x.id === id); return p ? { id, num: p.number || '', name: p.name } : null; })();
  const pname = (id) => { const p = P(id); return p ? `${p.num} · ${p.name}` : '—'; };

  // --- Gravação ---------------------------------------------------------------
  function touch() {
    dirty = true;
    LS.set(backupKey(g.id), { at: Date.now(), base: g.updated_at || null, data: g.data, status: g.status });
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 800);
  }
  async function flush() {
    clearTimeout(saveTimer); saveTimer = null;
    clearTimeout(retryTimer); retryTimer = null;
    if (mode !== 'write') return;
    if (saving) { again = true; return; }
    if (!dirty) return;
    saving = true; dirty = false; ui.sync = 'saving'; paintSync();
    const snap = JSON.parse(JSON.stringify(g.data));
    let lost = false;
    try {
      if (!(await ensureOwner())) lost = true;
      else {
        const saved = await saveScoutData(g.id, { data: snap, summary: summaryOf(snap), status: g.status }, DEV);
        if (saved.lost) lost = true;
        else { g.updated_at = saved.updated_at; ui.sync = 'ok'; }
      }
    } catch (err) {
      // O que não subiu continua por subir: volta a marcar-se e tenta-se outra
      // vez daqui a pouco. O evento `online` não chega sozinho — no pavilhão a
      // rede "existe" e não responde, e o browser nunca dá pela falha.
      dirty = true;
      ui.sync = 'err';
      retryTimer = setTimeout(flush, 15000);
    }
    saving = false;
    if (lost) { dirty = true; lose(await loadScoutStamp(g.id).catch(() => null)); return; }
    // Tudo na nuvem: a cópia do dispositivo já não tem nada que a nuvem não
    // tenha. Fica só enquanto houver alguma coisa por subir — é isso que faz
    // uma cópia encontrada ao reabrir querer dizer "ações por enviar".
    if (!dirty && ui.sync === 'ok') LS.del(backupKey(g.id));
    paintSync();
    if (again) { again = false; flush(); }
    else if (closing && !dirty && ui.sync === 'ok') releaseScout(g.id, DEV).catch(() => {});
  }

  // --- Dono do jogo e ver ao vivo ---------------------------------------------
  function ensureOwner() {
    if (owner) return Promise.resolve(true);
    if (!claiming) {
      claiming = claimScout(g.id, DEV, myName(), prevWriter)
        .then((r) => {
          claiming = null;
          if (!r) return false;
          owner = true;
          writer = { device: DEV, name: r.writer_name, at: r.writer_at };
          return true;
        })
        .catch((err) => { claiming = null; throw err; });
    }
    return claiming;
  }

  // Outro dispositivo ficou com o jogo: este passa a ver. O que estava por
  // enviar já não pode subir (gravava por cima do que o outro marcou), e a
  // cópia do dispositivo sai também — senão, ao reabrir, ganhava à nuvem.
  function lose(st) {
    if (mode !== 'write') return;
    const hadPending = dirty;
    mode = 'view'; canWrite = false; owner = false; dirty = false;
    clearTimeout(saveTimer); clearTimeout(retryTimer); clearInterval(beatTimer);
    LS.del(backupKey(g.id));
    if (LS.get(ACTIVE_KEY) === g.id) LS.del(ACTIVE_KEY);
    if (st) writer = { device: st.writer_device || null, name: st.writer_name || '', at: st.writer_at || null };
    const who = writer.name || 'Outra pessoa';
    const msg = `${who} passou a marcar este jogo noutro dispositivo.${hadPending ? ' As últimas ações marcadas aqui não chegaram a ser guardadas.' : ''}`;
    if (closed) { toastInfo(msg); return; }
    toastInfo(`${msg} Aqui ficas a ver ao vivo.`);
    lineupDlg?.close();
    ui.sel = null; ui.pend = null; ui.sync = 'ok';
    startViewing();
    paint();
    refresh();
  }

  // Um jogo que chega de fora (Realtime ou a pergunta periódica).
  function apply(r) {
    if (!r) return;
    writer = { device: r.writer_device || null, name: r.writer_name || '', at: r.writer_at || null };
    if (r.status) g.status = r.status;
    if (r.data && r.updated_at !== g.updated_at) {
      g.data = normalize(r.data, g);
      g.updated_at = r.updated_at;
      ui.sel = null;
      ui.pend = null;
      paint();
      lineupDlg?.render();
    } else paintSync();
  }

  async function refresh() {
    if (closed || mode !== 'view') return;
    try {
      const st = await loadScoutStamp(g.id);
      if (!st) { gone(); return; }
      if (st.updated_at !== g.updated_at) {
        const [full] = await loadScoutData(g.id);
        if (full) apply(full); else gone();
      } else apply(st);
      ui.sync = 'ok';
    } catch {
      ui.sync = 'err';
    }
    paintSync();
  }

  function gone() {
    if (closed) return;
    toastInfo('Este jogo foi apagado.');
    LS.del(backupKey(g.id));
    close();
  }

  function onRemote(type, r) {
    if (closed) return;
    if (type === 'DELETE') { gone(); return; }
    if (mode === 'write') {
      if (r?.writer_device && r.writer_device !== DEV) lose(r);
      return;
    }
    // O aviso pode chegar sem as ações (registo grande demais para o Realtime):
    // aí vai-se buscar o jogo inteiro.
    if (r && !r.data && r.updated_at !== g.updated_at) refresh();
    else apply(r);
  }

  // Quem vê: Realtime para o que acontece já, e uma pergunta leve a cada 10 s
  // para quando o Realtime não chega (rede que cai e volta, separador que
  // adormeceu). Só descarrega as ações quando o carimbo mudou.
  function startViewing() {
    clearInterval(pollTimer); clearInterval(tickTimer);
    pollTimer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 10000);
    tickTimer = setInterval(paintSync, 5000); // o "há N s" anda
  }
  // Quem marca: um sinal de vida a cada 20 s mesmo sem toques (intervalo,
  // time-out). Se o servidor disser que o jogo já não é dele, passa a ver.
  function startWriting() {
    clearInterval(pollTimer); clearInterval(tickTimer); clearInterval(beatTimer);
    beatTimer = setInterval(async () => {
      if (mode !== 'write' || saving || !owner || document.visibilityState !== 'visible') return;
      try {
        if (!(await scoutHeartbeat(g.id, DEV))) lose(await loadScoutStamp(g.id).catch(() => null));
      } catch { /* sem rede: a gravação seguinte trata disso */ }
    }, 20000);
  }

  async function takeHere() {
    if (!canEdit('game_scouts') || g.status !== 'em_curso') return;
    const o = otherWriter({ ...g, writer_device: writer.device, writer_name: writer.name, writer_at: writer.at });
    if (o) {
      const choice = await askTakeover(o, { viewLabel: 'Continuar a ver' });
      if (choice !== 'take') return;
    }
    prevWriter = writer.device;
    try {
      // Antes de marcar, o jogo mais recente: quem estava a ver pode ter ficado
      // uns segundos atrás.
      const [full] = await loadScoutData(g.id);
      if (!full) { gone(); return; }
      if (full.writer_device && full.writer_device !== prevWriter && full.writer_device !== DEV) { toastInfo('Entretanto outra pessoa ficou com o jogo.'); apply(full); return; }
      apply(full);
      mode = 'write';
      if (!(await ensureOwner())) { mode = 'view'; toastInfo('Entretanto outra pessoa ficou com o jogo.'); refresh(); return; }
    } catch (err) {
      mode = 'view';
      toastError(`Não foi possível ficar com o jogo: ${dbErrorMessage(err)}`);
      return;
    }
    canWrite = true;
    LS.set(ACTIVE_KEY, g.id);
    startWriting();
    toastOk('Estás a marcar este jogo neste dispositivo.');
    paint();
  }
  const onOnline = () => { if (ui.sync === 'err') flush(); };
  window.addEventListener('online', onOnline);

  async function keepAwake() {
    try {
      if (wakeLock || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { wakeLock = null; }
  }
  const onVisible = () => {
    if (document.visibilityState === 'visible') { keepAwake(); if (mode === 'view') refresh(); } else if (dirty) flush();
  };
  // Fechar o separador ou a app: última tentativa (a cópia do dispositivo já está gravada).
  const onPageHide = () => { if (dirty) flush(); };
  window.addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVisible);
  keepAwake();

  // --- Ações -----------------------------------------------------------------
  const curSet = () => D().sets[D().cur];

  // Um set acabado não leva mais ações. Com o "Set ganho" no ecrã os botões
  // continuavam a contar, e quem se esquecia de carregar em "Novo set" metia
  // os pontos seguintes no set errado (26–20, 27–20…) — estragando o parcial,
  // o resultado e os pontos jogados de cada atleta. Pergunta-se uma vez.
  let askingSet = false;
  async function setOver() {
    const si = D().cur;
    if (!setWinner(D(), si)) return false;
    if (askingSet) return true;
    askingSet = true;
    const d = derive(D(), si);
    const more = D().sets.length < MAX_SETS;
    const ok = await confirmDialog(
      `O ${si + 1}º set já acabou (${d.our}–${d.their}): esta ação não entra nele. ${more ? 'Passar ao set seguinte?' : 'Terminar o jogo?'} (Se o set foi dado por acabar por engano, usa "Anular última".)`,
      { confirmLabel: more ? 'Novo set' : 'Fim de jogo', danger: false },
    );
    askingSet = false;
    if (ok && canWrite) { if (more) newSet(); else finish(); }
    return true;
  }

  async function act(t, q) {
    if (!canWrite) return;
    const set = curSet();
    if (!set.firstServer) { toastInfo('Indica primeiro quem começa a servir.'); return; }
    if (derive(D(), D().cur).lineup.some((x) => !x)) { toastInfo('Completa a formação (6 atletas) antes de marcar.'); openLineup(); return; }
    if (await setOver()) return;
    if (t !== 'OPPONENT' && !ui.sel) {
      toastInfo('Toca primeiro na atleta (ou usa as teclas 1–6).');
      const c = overlay.querySelector('.scout-court');
      if (c) { c.classList.remove('scout-court--flash'); void c.offsetWidth; c.classList.add('scout-court--flash'); }
      return;
    }
    const before = derive(D(), D().cur);
    const ev = { set: D().cur, t, q, pid: t === 'OPPONENT' ? null : ui.sel, ts: Date.now() };
    D().events.push(ev);
    ui.pend = extrasFor(D(), ev) ? D().events.length - 1 : null;
    ui.hit = `${t}.${q}`;
    try { navigator.vibrate?.(15); } catch { /* sem vibração */ }
    const after = derive(D(), D().cur);
    // Fim do rally a servir nós: a servidora fica já escolhida.
    const rallyEnded = after.our + after.their !== before.our + before.their;
    ui.sel = rallyEnded && after.srv === 'OUR' ? court(D(), D().cur).pos[0].pid : null;
    touch(); paint();
  }

  function undo() {
    for (let i = D().events.length - 1; i >= 0; i--) {
      if (D().events[i].set === D().cur) {
        const [e] = D().events.splice(i, 1);
        ui.sel = null; ui.pend = null; touch(); paint();
        toastInfo(`Anulado: ${describe(e)}`);
        return;
      }
    }
    toastInfo('Nada para anular neste set.');
  }

  function describe(e) {
    if (e.t === 'SUB') return `substituição (${pname(e.out)} ⇄ ${pname(e.in)})`;
    if (e.t === 'OPPONENT') return e.q === 'ERROR' ? 'erro do adversário' : 'mérito do adversário';
    return `${ACT[e.t].l} ${SYM[e.q]} · ${pname(e.pid)}${detailTxt(e)}`;
  }
  // " · zona 5 · rede": o detalhe que a ação leva, para o registo e o anular.
  function detailTxt(e) {
    const et = e.et ? errTypeLabel(e.t, e.et) : null;
    return `${e.z ? ` · zona ${e.z}` : ''}${et ? ` · ${et.toLowerCase()}` : ''}`;
  }

  // --- Detalhe da última ação (zona / tipo de erro) ----------------------------
  // A faixa vive POR CIMA dos botões das ações, logo a seguir ao campo: por
  // baixo obrigava a deslizar a cada serviço no telemóvel. Para não empurrar os
  // botões a cada toque (era o que fazia carregar no botão errado), o espaço é
  // RESERVADO enquanto o jogo tiver detalhe ligado: vazio, diz o que lá vai
  // aparecer, e a grelha das ações nunca muda de sítio.
  // O que ainda falta perguntar sobre a ação pendente (o que já foi dado sai).
  function pendingAsk() {
    if (ui.pend == null) return null;
    const e = D().events[ui.pend];
    const ex = extrasFor(D(), e);
    if (!e || !ex || e.set !== D().cur) return null;
    const zone = ex.zone && !e.z;
    const err = ex.err && !e.et;
    return zone || err ? { e, zone, err } : null;
  }
  // As zonas desenham-se como se veem do nosso lado do campo. No serviço é o
  // campo ADVERSÁRIO (do outro lado da rede: a fila de trás deles fica mais
  // longe); na receção é o nosso, com a mesma disposição dos cartões do campo.
  function zoneGridHTML(t) {
    const btn = (n) => `<button class="scout-zbtn" type="button" data-xz="${n}" aria-label="Zona ${n}">${n}</button>`;
    const net = '<div class="scout-zgrid__net">rede</div>';
    const rows = t === 'SERVICE' ? [[1, 6, 5], [2, 3, 4]] : [[4, 3, 2], [5, 6, 1]];
    const grid = rows.map((r) => r.map(btn).join('')).join('');
    return `<div class="scout-zgrid${t === 'SERVICE' ? ' scout-zgrid--far' : ''}">${t === 'SERVICE' ? `${grid}${net}` : `${net}${grid}`}</div>`;
  }
  function extraHTML() {
    if (!canWrite) return '';
    const x = activeExtras(D());
    if (!x.zones.length && !x.errTypes) return '';
    const ask = pendingAsk();
    if (!ask) {
      const both = x.zones.length && x.errTypes;
      const what = both ? 'a zona e o tipo de erro escolhem-se' : x.zones.length ? 'a zona escolhe-se' : 'o tipo de erro escolhe-se';
      return `<div class="scout-extra scout-extra--idle" aria-hidden="true"><span class="muted">Depois de marcar a ação, ${what} aqui.</span></div>`;
    }
    const { e } = ask;
    // Linhas curtas, uma ideia cada: ao lado da grelha, no telemóvel, a coluna
    // do texto tem uns 100px. A frase inteira vai no `title` e no aria-label.
    const [q, full] = !ask.zone ? ['Que erro foi?', 'Que erro foi?']
      : e.t === 'SERVICE' ? ['Onde caiu?', 'Onde caiu o serviço? (campo adversário, visto do nosso lado)']
        : ['Onde estava?', 'Onde estava a recetora?'];
    return `<div class="scout-extra" role="group" aria-label="Detalhe da última ação: ${esc(full)}">
      <div class="scout-extra__txt" title="${esc(full)}">
        <strong>${esc(ACT[e.t].l)} ${SYM[e.q]}</strong>
        <span>${esc(pname(e.pid))}</span>
        <p class="scout-extra__q">${q}</p>
        <button class="scout-linkbtn" type="button" data-xskip>Saltar</button>
      </div>
      ${ask.zone ? zoneGridHTML(e.t) : `<div class="scout-extra__chips">${ERR_TYPES[e.t].map(([k, l]) => `<button class="btn btn--ghost btn--sm" type="button" data-xe="${k}">${esc(l)}</button>`).join('')}</div>`}
    </div>`;
  }
  function setDetail(field, value) {
    if (!canWrite) return;
    const ask = pendingAsk();
    if (!ask) return;
    ask.e[field] = value;
    if (!pendingAsk()) ui.pend = null;
    touch(); paint();
  }

  function selectPos(n) {
    const c = court(D(), D().cur).pos[n - 1];
    if (c && c.pid) { ui.sel = ui.sel === c.pid ? null : c.pid; paint(); }
  }

  async function newSet() {
    if (D().sets.length >= MAX_SETS) { toastInfo('Um jogo tem no máximo 5 sets.'); return; }
    if (!setWinner(D(), D().cur) && hasPoints(D(), D().cur)) {
      const d = derive(D(), D().cur);
      const ok = await confirmDialog(`O ${D().cur + 1}º set ainda não terminou (${d.our}–${d.their}). Passar ao set seguinte mesmo assim?`, { confirmLabel: 'Novo set', danger: false });
      if (!ok) return;
    }
    const prev = curSet();
    const d = derive(D(), D().cur);
    D().sets.push({ lineup: d.lineup.slice(), libero: prev.libero, liberoDef: prev.liberoDef || null, liberoFor: prev.liberoFor.slice(), firstServer: null });
    D().cur = D().sets.length - 1;
    ui.sel = null; touch(); paint(); openLineup();
  }

  function changeSlot(slot, pid) {
    const set = curSet();
    const d = derive(D(), D().cur);
    const pts = hasPoints(D(), D().cur);
    // Antes do 1.º ponto, escolher uma atleta que já está noutra posição TROCA
    // as duas: o set seguinte nasce com a formação do anterior, e recusar
    // obrigava a esvaziar posições e a voltar a pôr as seis para mudar a ordem.
    const other = pid ? d.lineup.indexOf(pid) : -1;
    if (pid && other >= 0 && other !== slot && pts) { toastInfo(`${pname(pid)} já está na formação.`); lineupDlg?.render(); return; }
    if (pid && (pid === set.libero || pid === set.liberoDef)) { toastInfo('Uma líbero não entra na formação base: escolhe-a nos campos de líbero.'); lineupDlg?.render(); return; }
    if (!pts) {
      if (other >= 0 && other !== slot) set.lineup[other] = set.lineup[slot];
      set.lineup[slot] = pid;
    } else {
      if (!pid) { lineupDlg?.render(); return; }
      D().events.push({ set: D().cur, t: 'SUB', out: d.lineup[slot], in: pid, ts: Date.now() });
      toastInfo(`Substituição: sai ${pname(d.lineup[slot])}, entra ${pname(pid)}.`);
      if (ui.sel === d.lineup[slot]) ui.sel = null;
    }
    changed();
  }

  // Depois de mudar a formação: grava, redesenha o ecrã de jogo e o modal.
  function changed() {
    touch(); paint(); lineupDlg?.render();
  }

  async function finish() {
    const linked = g.event_id && state.events.some((e) => e.id === g.event_id);
    const canResult = linked && canEdit('game_results');
    const prior = canResult && gameResult(g.event_id);
    const cs = D().cur;
    const open = hasPoints(D(), cs) && !setWinner(D(), cs) ? (() => { const x = derive(D(), cs); return `O ${cs + 1}º set ficou por acabar (${x.our}–${x.their}). `; })() : '';
    const msg = open + (canResult
      ? `Terminar o jogo? Os parciais (${partials(D()).map((s) => `${s.our}-${s.their}`).join(', ') || 'sem pontos'}) e os pontos jogados de cada atleta vão para o resultado do jogo no calendário${prior ? ', substituindo o que lá está' : ''}.`
      : 'Terminar o jogo? Fica guardado no histórico da equipa, onde podes ver as estatísticas e exportar.');
    const ok = await confirmDialog(msg, { confirmLabel: 'Terminar jogo', danger: false });
    if (!ok) return;
    g.status = 'terminado';
    dirty = true;
    LS.set(backupKey(g.id), { at: Date.now(), base: g.updated_at || null, data: g.data, status: g.status });
    await flush();
    if (mode !== 'write') return; // outro dispositivo ficou com o jogo entretanto
    if (ui.sync !== 'ok') {
      toastError('Sem ligação: o jogo ficou guardado neste dispositivo e sobe quando houver rede. O resultado é registado depois, ao terminar de novo.');
      return;
    }
    LS.del(ACTIVE_KEY);
    LS.del(backupKey(g.id));
    if (canResult) {
      try {
        const ps = partials(D());
        const w = setsWon(D());
        await saveGameResult(g.event_id, {
          setsFor: w.o, setsAgainst: w.t, notes: prior?.notes || null,
          sets: ps.map((s) => ({ points_for: s.our, points_against: s.their })),
        });
        const played = pointsPlayed(D());
        const teamPlayers = state.players.filter((p) => p.team_id === g.team_id).map((p) => p.id);
        const ids = new Set([...teamPlayers, ...Object.keys(played).filter((id) => state.players.some((p) => p.id === id))]);
        await saveGameParticipation(g.event_id, [...ids].map((id) => ({ playerId: id, field: 'points', value: played[id] ? played[id] : '' })));
      } catch (err) {
        toastError(`O scout ficou guardado, mas não foi possível registar o resultado: ${dbErrorMessage(err)}`);
      }
    } else {
      toastOk('Jogo terminado e guardado.');
    }
    close();
  }

  function close() {
    if (closed) return;
    closed = true;
    closing = true;
    lineupDlg?.close();
    unsub?.();
    clearInterval(pollTimer); clearInterval(tickTimer); clearInterval(beatTimer);
    // Sai SEMPRE com tudo enviado (ou a caminho): o que estiver por subir
    // grava-se agora, e se falhar a nova tentativa continua a correr mesmo com
    // o ecrã fechado, enquanto a app estiver aberta. Só depois de subir larga a
    // marcação — largá-la antes deixava outro ficar com um jogo a meio de gravar.
    if (mode === 'write') {
      if (dirty || saving) flush();
      else if (owner) releaseScout(g.id, DEV).catch(() => {});
    }
    window.removeEventListener('online', onOnline);
    window.removeEventListener('pagehide', onPageHide);
    document.removeEventListener('visibilitychange', onVisible);
    document.removeEventListener('keydown', onKey);
    try { wakeLock?.release(); } catch { /* já libertado */ }
    overlay.remove();
    document.body.classList.remove('no-scroll');
    live = null;
    notifyScouts();
  }

  // --- Desenho ---------------------------------------------------------------
  function syncHTML() {
    if (mode === 'view') {
      const take = canEdit('game_scouts') && g.status === 'em_curso' ? ' <button type="button" class="scout-linkbtn" data-take>Marcar aqui</button>' : '';
      if (g.status === 'terminado') return '<span class="scout-sync">Jogo terminado</span>';
      if (ui.sync === 'err') return `<span class="scout-sync scout-sync--warn">Sem rede: a tentar de novo</span>${take}`;
      const fresh = writer.device && writer.at && Date.now() - Date.parse(writer.at) < STALE_MS;
      if (fresh) return `<span class="scout-sync scout-sync--live">Ao vivo · ${esc(writer.name || 'a marcar')}</span>${take}`;
      if (writer.device) return `<span class="scout-sync scout-sync--warn">Sem sinal de ${esc(writer.name || 'quem marca')} ${esc(ago(writer.at))}</span>${take}`;
      return `<span class="scout-sync">Ninguém a marcar</span>${take}`;
    }
    if (!canWrite) return '<span class="scout-sync">Só leitura</span>';
    return {
      ok: '<span class="scout-sync scout-sync--ok">Guardado</span>',
      saving: '<span class="scout-sync">A guardar…</span>',
      err: '<span class="scout-sync scout-sync--warn">Sem rede: guardado no dispositivo <button type="button" class="scout-linkbtn" data-retry>Tentar</button></span>',
    }[ui.sync];
  }
  function paintSync() {
    const el = overlay.querySelector('#scout-sync');
    if (el) el.innerHTML = syncHTML();
    overlay.querySelector('[data-retry]')?.addEventListener('click', flush);
    overlay.querySelector('#scout-sync [data-take]')?.addEventListener('click', takeHere);
  }

  function tile(c, n, srv) {
    if (!c || !c.pid) return `<button class="scout-tile scout-tile--empty" type="button" data-pos="${n}" aria-label="Posição ${n} vazia"><span class="scout-tile__pos">P${n}</span><span class="scout-tile__nm">vazia</span></button>`;
    const p = P(c.pid) || { num: '?', name: '' };
    const sel = ui.sel === c.pid;
    return `<button class="scout-tile${c.lib ? ' scout-tile--lib' : ''}${sel ? ' scout-tile--sel' : ''}" type="button" data-pos="${n}" aria-pressed="${sel}" aria-label="Posição ${n}: ${esc(`${p.num} ${p.name}`)}${c.lib ? ' (líbero)' : ''}">
      <span class="scout-tile__pos">P${n}</span>${srv ? '<span class="scout-tile__srv" title="A servir"></span>' : ''}
      <span class="scout-tile__n">${esc(p.num)}</span><span class="scout-tile__nm">${esc(shortName(p.name))}</span></button>`;
  }

  function gameHTML() {
    const si = D().cur;
    const set = curSet();
    const { d, pos } = court(D(), si);
    const w = setWinner(D(), si);
    const pts = hasPoints(D(), si);
    const our = esc(team ? teamName(team) : 'Nós');
    const their = esc(g.opponent || 'Adversário');
    const subsN = D().events.filter((e) => e.set === si && e.t === 'SUB').length;
    const needsSetup = !set.firstServer || d.lineup.some((x) => !x);

    let banner = '';
    if (needsSetup) {
      banner = `<div class="scout-banner scout-banner--warn o-banner"><span>${d.lineup.some((x) => !x) ? `Define a formação e quem serve no ${si + 1}º set.` : `Quem começa a servir no ${si + 1}º set?`}</span>
        ${canWrite ? '<button class="btn btn--primary btn--sm" type="button" data-lineup>Definir formação</button>' : ''}</div>`;
    } else if (w) {
      banner = `<div class="scout-banner scout-banner--${w === 'OUR' ? 'win' : 'lose'} o-banner"><span>${w === 'OUR' ? 'Set ganho' : 'Set perdido'} ${d.our}–${d.their}</span>
        <span class="cell-actions">${D().sets.length < MAX_SETS ? '<button class="btn btn--primary btn--sm" type="button" data-newset>Novo set</button>' : ''}<button class="btn btn--ghost btn--sm" type="button" data-finish>Fim de jogo</button></span></div>`;
    }

    let o = 0; let t = 0;
    const evs = [];
    for (const e of D().events) {
      if (e.set !== si) continue;
      if (e.t !== 'SUB') { const inc = ACT[e.t].q[e.q]; if (inc === 'OUR') o++; else if (inc === 'THEIR') t++; }
      evs.push({ e, sc: `${o}–${t}` });
    }
    const log = evs.slice(-10).reverse().map(({ e, sc }) => {
      if (e.t === 'SUB') return `<li><span class="scout-q">⇄</span><span class="scout-log__wh">Sai ${esc(pname(e.out))}, entra ${esc(pname(e.in))}</span><span class="scout-log__sc">${sc}</span></li>`;
      const q = e.t === 'OPPONENT' ? (e.q === 'ERROR' ? 'PERFECT' : 'ERROR') : e.q;
      const who = e.t === 'OPPONENT' ? (e.q === 'ERROR' ? 'Erro do adversário' : 'Mérito do adversário') : `${ACT[e.t].l} · ${esc(pname(e.pid))}`;
      return `<li><span class="scout-q scout-q--${q}">${e.t === 'OPPONENT' ? '◦' : SYM[e.q]}</span><span class="scout-log__wh">${who}${esc(detailTxt(e))}</span><span class="scout-log__sc">${sc}</span></li>`;
    }).join('') || '<li><span></span><span class="muted">Ainda sem ações neste set.</span><span></span></li>';

    // Só as colunas escolhidas para este jogo, e só as linhas que ainda têm
    // algum botão (sem Ataque, a linha "/ bloqueado" fica vazia e sai).
    const act = activeCols(D());
    const cols = COLS.filter(([k]) => act.includes(k));
    const has = (k, r) => (k === 'OPPONENT' ? r === 'PERFECT' || r === 'ERROR' : r in ACT[k].q);
    const rows = ROWS.filter((r) => cols.some(([k]) => has(k, r)));
    const head = cols.map(([, l, s]) => `<div class="scout-ch"><span class="scout-ch__l">${l}</span><span class="scout-ch__s">${s}</span></div>`).join('');
    const body = rows.map((r) => cols.map(([k]) => {
      let q = r;
      let txt = '';
      if (k === 'OPPONENT') {
        if (r === 'PERFECT') { q = 'ERROR'; txt = 'Erro'; } else if (r === 'ERROR') { q = 'POINT'; txt = 'Mérito'; } else return '<div class="scout-blank"></div>';
      }
      if (!(q in ACT[k].q)) return '<div class="scout-blank"></div>';
      const inc = ACT[k].q[q];
      return `<button class="scout-ab scout-ab--${r}${inc === 'OUR' ? ' scout-ab--our' : inc === 'THEIR' ? ' scout-ab--their' : ''}" type="button" data-t="${k}" data-q="${q}" ${canWrite ? '' : 'disabled'}
        aria-label="${ACT[k].l} – ${k === 'OPPONENT' ? txt : QN[r]}"><span class="scout-ab__sym">${k === 'OPPONENT' ? (q === 'ERROR' ? '+1' : '−1') : SYM[r]}</span>${txt ? `<span class="scout-ab__tx">${txt}</span>` : ''}</button>`;
    }).join('')).join('');

    const order = [4, 3, 2, 5, 6, 1];
    const selP = ui.sel ? P(ui.sel) : null;

    return `<div class="scout-grid">
      <div class="scout-col">
        ${banner}
        <section class="card scout-court-card o-court" aria-label="Campo">
          <div class="scout-net"><span>REDE</span></div>
          <div class="scout-court">${order.map((n) => `<div class="scout-spot${[1, 5, 6].includes(n) ? ' scout-spot--back' : ''}">${tile(pos[n - 1], n, n === 1 && d.srv === 'OUR')}</div>`).join('')}</div>
          <div class="scout-status"><span>Rotação <strong>${d.rot + 1}</strong></span><span>Serviço: <strong>${set.firstServer ? (d.srv === 'OUR' ? our : their) : '—'}</strong></span><span class="muted scout-kbd">Teclas 1–6 · Z anula</span></div>
          <button class="btn btn--ghost scout-lineup-btn" type="button" data-lineup>${pts ? 'Formação · substituições' : 'Formação e líberos'}${subsN ? ` <span class="badge badge--info">${subsN} subst.</span>` : ''}</button>
        </section>
        <div class="cell-actions o-buttons">
          <button class="btn btn--ghost" type="button" data-newset ${D().sets.length >= MAX_SETS || !canWrite ? 'disabled' : ''}>Novo set</button>
          <button class="btn btn--primary" type="button" data-finish ${canWrite ? '' : 'disabled'}>Fim de jogo</button>
        </div>
        ${D().sets.length > 1 ? `<div class="cell-actions o-sets"><span class="muted">Set ativo:</span>${D().sets.map((_, i) => {
          const x = derive(D(), i);
          return `<button class="btn btn--sm ${i === si ? 'btn--primary' : 'btn--ghost'}" type="button" data-goset="${i}">${i + 1}º ${x.our}–${x.their}</button>`;
        }).join('')}</div>` : ''}
      </div>
      <div class="scout-col">
        <section class="card o-actions">
          <div class="scout-selline">
            <div><span class="muted">Atleta selecionada</span><div class="scout-selname">${selP ? esc(`${selP.num} · ${selP.name}`) : '<span class="muted">Toca numa atleta</span>'}</div></div>
            <span class="cell-actions">
              ${canWrite && pts && ui.sel && d.lineup.includes(ui.sel) ? `<button class="btn btn--ghost" type="button" data-subout="${esc(ui.sel)}">Substituir</button>` : ''}
              <button class="btn btn--ghost" type="button" data-undo ${canWrite ? '' : 'disabled'}>Anular última</button>
              ${canWrite ? `<button class="btn btn--ghost" type="button" data-cols title="Escolher que ações marcar neste jogo">Ações (${cols.length - 1})</button>` : ''}
            </span>
          </div>
          ${extraHTML()}
          <div class="scout-agrid" style="grid-template-columns:repeat(${cols.length}, minmax(0, 1fr))">${head}${body}</div>
          <div class="scout-legend">
            <span><code>#</code> perfeito</span><span><code>+</code> bom</span><span><code>−</code> fraco</span><span><code>/</code> bloqueado</span><span><code>=</code> erro</span>
            <span><i class="scout-dot" style="background:var(--ok)"></i>ponto nosso</span><span><i class="scout-dot" style="background:var(--danger)"></i>ponto do adversário</span>
          </div>
        </section>
        <details class="card o-log" ${ui.logOpen ? 'open' : ''} data-toggle="log">
          <summary class="scout-summary">Últimas ações</summary>
          <ul class="scout-log">${log}</ul>
        </details>
      </div>
    </div>`;
  }

  function statsHTML() {
    const f = ui.statSet;
    const one = f === 'all' ? D() : { ...D(), events: D().events.filter((e) => e.set === Number(f)) };
    return `<div class="scout-stats">
      <div class="cell-actions">${setFilterHTML(D(), f)}
        <span style="flex:1"></span>
        <button class="btn btn--ghost btn--sm" type="button" data-copy>Copiar resumo</button>
        <button class="btn btn--ghost btn--sm" type="button" data-sheet>Folha A4</button>
        <button class="btn btn--ghost btn--sm" type="button" data-xlsx>Excel</button></div>
      ${statsBlock([D()], f, { played: pointsPlayed(one) })}
    </div>`;
  }

  function paint() {
    const si = D().cur;
    const d = derive(D(), si);
    const w = setsWon(D());
    const our = esc(team ? teamName(team) : 'Nós');
    const their = esc(g.opponent || 'Adversário');
    overlay.innerHTML = `
      <header class="scout-board">
        <div class="scout-board__top">
          <button class="scout-board__close" type="button" data-close aria-label="Sair do scout">← Sair</button>
          <span id="scout-sync">${syncHTML()}</span>
        </div>
        <div class="scout-score">
          <span class="scout-score__team">${our}</span>
          <span class="scout-score__pts"><i class="scout-ball${d.srv === 'OUR' ? ' scout-ball--on' : ''}"></i>${d.our}</span>
          <span class="scout-score__mid"><strong>${si + 1}º SET</strong><span>sets ${w.o}–${w.t}</span></span>
          <span class="scout-score__pts">${d.their}<i class="scout-ball${d.srv === 'THEIR' ? ' scout-ball--on' : ''}"></i></span>
          <span class="scout-score__team scout-score__team--r">${their}</span>
        </div>
        <nav class="scout-tabs" role="tablist">
          <button class="scout-tab" role="tab" type="button" data-tab="jogo" aria-selected="${ui.tab === 'jogo'}">Jogo</button>
          <button class="scout-tab" role="tab" type="button" data-tab="stats" aria-selected="${ui.tab === 'stats'}">Estatísticas</button>
        </nav>
      </header>
      <main class="scout-main">${ui.tab === 'jogo' ? gameHTML() : statsHTML()}</main>`;
    wire();
    if (ui.hit) {
      const [t, q] = ui.hit.split('.');
      overlay.querySelector(`.scout-ab[data-t="${t}"][data-q="${q}"]`)?.classList.add('scout-ab--hit');
      ui.hit = null;
    }
  }

  function wire() {
    const on = (sel, ev, fn) => overlay.querySelectorAll(sel).forEach((el) => el.addEventListener(ev, fn));
    on('[data-close]', 'click', close);
    on('[data-retry]', 'click', flush);
    on('[data-take]', 'click', takeHere);
    on('[data-tab]', 'click', (e) => { ui.tab = e.currentTarget.dataset.tab; paint(); });
    on('[data-pos]', 'click', (e) => selectPos(Number(e.currentTarget.dataset.pos)));
    on('[data-t]', 'click', (e) => act(e.currentTarget.dataset.t, e.currentTarget.dataset.q));
    on('[data-undo]', 'click', undo);
    on('[data-newset]', 'click', newSet);
    on('[data-finish]', 'click', finish);
    on('[data-goset]', 'click', (e) => { D().cur = Number(e.currentTarget.dataset.goset); ui.sel = null; ui.pend = null; if (canWrite) touch(); paint(); });
    on('[data-lineup]', 'click', () => openLineup());
    on('[data-cols]', 'click', openCols);
    on('[data-xz]', 'click', (e) => setDetail('z', Number(e.currentTarget.dataset.xz)));
    on('[data-xe]', 'click', (e) => setDetail('et', e.currentTarget.dataset.xe));
    on('[data-xskip]', 'click', () => { ui.pend = null; paint(); });
    on('[data-subout]', 'click', (e) => openLineup({ out: e.currentTarget.dataset.subout }));
    on('details[data-toggle]', 'toggle', (e) => { ui.logOpen = e.currentTarget.open; });
    on('[data-set]', 'click', (e) => { ui.statSet = e.currentTarget.dataset.set; paint(); });
    on('[data-sheet]', 'click', () => import('../scout-export.js').then((ex) => ex.openGameSheet(g)).catch((err) => toastError(err.message)));
    on('[data-xlsx]', 'click', () => import('../scout-export.js').then((ex) => ex.exportGameXlsx(g)).catch((err) => toastError(err.message)));
    on('[data-copy]', 'click', copySummary);
  }


  // --- Que ações marcar -------------------------------------------------------
  // Escolhe-se por JOGO (`data.cols`) e o jogo seguinte da equipa herda a
  // escolha. Desligar uma ação a meio não apaga o que já se marcou nela: os
  // botões saem, os registos ficam nas estatísticas.
  function colsHTML() {
    const on = activeCols(D());
    const ex = activeExtras(D());
    const dis = canWrite ? '' : 'disabled';
    return `<fieldset class="scout-cols">
      <legend>Ações a marcar neste jogo</legend>
      <div class="scout-cols__list">
        ${OPTIONAL_COLS.map((k) => `<label class="scout-cols__opt"><input type="checkbox" data-col="${k}" ${on.includes(k) ? 'checked' : ''} ${dis}> ${esc(ACT[k].l)}</label>`).join('')}
        <label class="scout-cols__opt scout-cols__opt--fixed"><input type="checkbox" checked disabled> Adversário <span class="muted">(sempre)</span></label>
      </div>
      <p class="muted scout-footnote">Menos ações, menos botões no ecrã — dá para marcar sozinho no banco. Os próximos jogos desta equipa começam com esta escolha.</p>
    </fieldset>
    <fieldset class="scout-cols">
      <legend>Detalhe (opcional)</legend>
      <div class="scout-cols__list">
        <label class="scout-cols__opt"><input type="checkbox" data-extra="zone:SERVICE" ${ex.zones.includes('SERVICE') ? 'checked' : ''} ${dis}> Zona do serviço</label>
        <label class="scout-cols__opt"><input type="checkbox" data-extra="zone:RECEPTION" ${ex.zones.includes('RECEPTION') ? 'checked' : ''} ${dis}> Zona da receção</label>
        <label class="scout-cols__opt"><input type="checkbox" data-extra="err" ${ex.errTypes ? 'checked' : ''} ${dis}> Tipo de erro</label>
      </div>
      <p class="muted scout-footnote">Um toque a mais depois da ação: onde caiu o serviço, onde estava a recetora, que erro foi (rede, fora…). Dá jeito a quem marca depois do jogo, a ver o vídeo. Pode saltar-se: a ação conta na mesma. A zona do ataque não se marca: sai da posição da ficha.</p>
    </fieldset>`;
  }
  function wireCols(root, rerender) {
    root.querySelectorAll('[data-col]').forEach((el) => el.addEventListener('change', () => {
      if (!canWrite) return;
      const picked = [...root.querySelectorAll('[data-col]:checked')].map((x) => x.dataset.col);
      if (!picked.length) { toastInfo('Escolhe pelo menos uma ação.'); rerender(); return; }
      D().cols = OPTIONAL_COLS.filter((k) => picked.includes(k));
      touch(); paint(); rerender();
    }));
    root.querySelectorAll('[data-extra]').forEach((el) => el.addEventListener('change', () => {
      if (!canWrite) return;
      const on = [...root.querySelectorAll('[data-extra]:checked')].map((x) => x.dataset.extra);
      D().extras = {
        zones: ZONE_ACTS.filter((k) => on.includes(`zone:${k}`)),
        errTypes: on.includes('err'),
      };
      if (!extrasFor(D(), D().events[ui.pend])) ui.pend = null;
      touch(); paint(); rerender();
    }));
  }
  function openCols() {
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    ov.innerHTML = `
      <div class="modal card" role="dialog" aria-modal="true" aria-labelledby="sc-cols-title">
        <div class="modal__head">
          <h2 class="section-title" id="sc-cols-title">Ações a marcar</h2>
          <button class="modal__close" type="button" aria-label="Fechar">&times;</button>
        </div>
        <div class="scout-cols-body"></div>
        <div class="modal__actions"><button class="btn btn--primary" type="button" data-done>Feito</button></div>
      </div>`;
    const body = ov.querySelector('.scout-cols-body');
    const render = () => { body.innerHTML = colsHTML().replace('<legend>Ações a marcar neste jogo</legend>', ''); wireCols(body, render); };
    render();
    const closeDlg = wireDialog(ov, { initialFocus: '[data-done]' });
    ov.querySelector('[data-done]').addEventListener('click', closeDlg);
  }

  // --- Formação (modal) -------------------------------------------------------
  // A formação vive num modal e não no ecrã de jogo: acerta-se no aquecimento e
  // entre sets, e durante o rally o ecrã é do campo e das ações. Antes do 1.º
  // ponto do set mudam-se as posições à vontade; depois disso, trocar uma
  // atleta é uma SUBSTITUIÇÃO (sai/entra), que fica na sequência de ações — é
  // assim que os pontos jogados e o "anular" continuam certos.
  let lineupDlg = null;
  let subOut = null; // atleta pré-escolhida para sair (botão "Substituir")

  function lineupHTML() {
    const si = D().cur;
    const set = curSet();
    const d = derive(D(), si);
    const pts = hasPoints(D(), si);
    const our = esc(team ? teamName(team) : 'Nós');
    const their = esc(g.opponent || 'Adversário');
    const roster = D().roster.slice().sort((a, b) => numOf(a) - numOf(b));
    const opts = (selId, allowEmpty, list = roster) => `${allowEmpty ? '<option value="">—</option>' : ''}${list.map((p) => `<option value="${esc(p.id)}" ${p.id === selId ? 'selected' : ''}>${esc(`${p.num} · ${p.name}`)}</option>`).join('')}`;
    const dis = canWrite ? '' : 'disabled';
    const libBox = (pid, slot) => `<input type="checkbox" id="sc-lib-${slot}" data-libfor="${esc(pid || '')}" ${pid && set.liberoFor.includes(pid) ? 'checked' : ''} ${!pid || !(set.libero || set.liberoDef) || !canWrite ? 'disabled' : ''} aria-label="Troca com a líbero">`;

    const rows = d.lineup.map((pid, slot) => pts
      ? `<span class="scout-lineup__p">${slot + 1}</span><span class="scout-lineup__name">${esc(pname(pid))}</span>${libBox(pid, slot)}`
      : `<span class="scout-lineup__p">${slot + 1}</span>
         <select id="sc-slot-${slot}" data-slot="${slot}" aria-label="Posição inicial ${slot + 1}" ${dis}>${opts(pid, true)}</select>${libBox(pid, slot)}`).join('');

    let subs = '';
    if (pts) {
      const onCourt = d.lineup.filter(Boolean).map((id) => findPlayer(D(), id) || { id, num: '', name: pname(id) });
      const bench = roster.filter((p) => !d.lineup.includes(p.id) && p.id !== set.libero && p.id !== set.liberoDef);
      const done = D().events.filter((e) => e.set === si && e.t === 'SUB');
      const outSel = subOut && d.lineup.includes(subOut) ? subOut : '';
      subs = `<section class="scout-subs">
        <h3>Substituição</h3>
        <div class="scout-subs__form">
          <label class="field"><span>Sai</span><select id="sc-sub-out" ${dis}><option value="">—</option>${onCourt.map((p) => `<option value="${esc(p.id)}" ${p.id === outSel ? 'selected' : ''}>${esc(`${p.num} · ${p.name}`)}</option>`).join('')}</select></label>
          <label class="field"><span>Entra</span><select id="sc-sub-in" ${dis}><option value="">—</option>${bench.map((p) => `<option value="${esc(p.id)}">${esc(`${p.num} · ${p.name}`)}</option>`).join('')}</select></label>
          <button class="btn btn--primary" type="button" data-dosub ${dis}>Substituir</button>
        </div>
        <p class="muted scout-footnote">${done.length} de 6 substituições neste set${done.length > 6 ? ' — acima do limite regulamentar' : ''}.${done.length ? ` ${done.map((e) => `${esc(pname(e.out))} → ${esc(pname(e.in))}`).join(' · ')}` : ''} A líbero não conta: troca-se sozinha.</p>
      </section>`;
    }

    return `
      ${!pts && canWrite ? `<div class="cell-actions scout-lineup-tools">
        <button class="btn btn--ghost btn--sm" type="button" data-lu-rotate ${d.lineup.some(Boolean) ? '' : 'disabled'} title="Quem está na posição 2 passa à 1, e assim por diante">Rodar ↻</button>
        <button class="btn btn--ghost btn--sm" type="button" data-lu-clear ${d.lineup.some(Boolean) ? '' : 'disabled'}>Limpar</button>
        <span class="muted">Escolher uma atleta que já está na formação troca as duas de posição.</span>
      </div>` : ''}
      <div class="scout-lineup">
        <span class="scout-lineup__h">Pos.</span><span class="scout-lineup__h">${pts ? 'Em campo (posição de partida)' : 'Atleta'}</span><span class="scout-lineup__h">Líbero</span>
        ${rows}
        <span class="scout-lineup__p" title="Líbero de receção">L</span>
        <label class="scout-lineup__lib"><span class="muted">Líbero de receção${set.liberoDef ? '' : ' (ou única)'}</span>
          <select id="sc-libero" data-libero="libero" ${dis}>${opts(set.libero, true)}</select></label><span></span>
        <span class="scout-lineup__p" title="Líbero de defesa">L2</span>
        <label class="scout-lineup__lib"><span class="muted">Líbero de defesa (opcional)</span>
          <select id="sc-libero-def" data-libero="liberoDef" ${dis}>${opts(set.liberoDef, true)}</select></label><span></span>
      </div>
      ${!pts ? `<div class="cell-actions scout-firstserve"><span class="muted">Começa a servir:</span>
        <span class="cal-toggle"><button class="cal-toggle__btn ${set.firstServer === 'OUR' ? 'cal-toggle__btn--active' : ''}" type="button" data-fs="OUR" aria-pressed="${set.firstServer === 'OUR'}" ${dis}>${our}</button>
        <button class="cal-toggle__btn ${set.firstServer === 'THEIR' ? 'cal-toggle__btn--active' : ''}" type="button" data-fs="THEIR" aria-pressed="${set.firstServer === 'THEIR'}" ${dis}>${their}</button></span></div>` : ''}
      ${subs}
      ${si === 0 && !pts ? colsHTML() : ''}
      <p class="muted scout-footnote">${pts
        ? 'As posições de partida já não mudam: o set começou. Para trocar uma atleta usa a substituição.'
        : 'Posição 1 = zona de serviço. A líbero entra nas zonas 5, 6 e 1 no lugar das atletas marcadas (nunca a servir). Com duas, a de receção joga quando o adversário serve e a de defesa quando servimos nós.'}</p>`;
  }

  function wireLineup(root) {
    const on = (sel, ev, fn) => root.querySelectorAll(sel).forEach((el) => el.addEventListener(ev, fn));
    wireCols(root, () => lineupDlg?.render());
    on('[data-fs]', 'click', (e) => {
      if (!canWrite) return;
      if (hasPoints(D(), D().cur)) { toastInfo('Este set já tem pontos.'); return; }
      curSet().firstServer = e.currentTarget.dataset.fs;
      ui.sel = curSet().firstServer === 'OUR' ? court(D(), D().cur).pos[0].pid : null;
      changed();
    });
    on('[data-slot]', 'change', (e) => changeSlot(Number(e.currentTarget.dataset.slot), e.currentTarget.value || null));
    // Só antes do 1.º ponto: depois disso as posições de partida estão fixas.
    on('[data-lu-rotate]', 'click', () => {
      if (!canWrite || hasPoints(D(), D().cur)) return;
      const l = curSet().lineup;
      l.push(l.shift()); // posição 2 → 1, 3 → 2, …, 1 → 6 (o sentido da rotação)
      changed();
    });
    on('[data-lu-clear]', 'click', () => {
      if (!canWrite || hasPoints(D(), D().cur)) return;
      curSet().lineup = [null, null, null, null, null, null];
      ui.sel = null;
      changed();
    });
    on('[data-libero]', 'change', (e) => {
      const field = e.currentTarget.dataset.libero; // 'libero' (receção) | 'liberoDef' (defesa)
      const other = field === 'libero' ? 'liberoDef' : 'libero';
      const id = e.currentTarget.value || null;
      if (id && derive(D(), D().cur).lineup.includes(id)) { toastInfo('Essa atleta já está na formação.'); lineupDlg?.render(); return; }
      if (id && curSet()[other] === id) { toastInfo('Essa atleta já é a outra líbero.'); lineupDlg?.render(); return; }
      curSet()[field] = id;
      // Só a de defesa, sem a de receção, é a mesma coisa que uma líbero única.
      if (!curSet().libero && curSet().liberoDef) { curSet().libero = curSet().liberoDef; curSet().liberoDef = null; }
      changed();
    });
    on('[data-libfor]', 'change', (e) => {
      const id = e.currentTarget.dataset.libfor;
      if (!id) return;
      const st = curSet();
      st.liberoFor = e.currentTarget.checked ? [...new Set([...st.liberoFor, id])] : st.liberoFor.filter((x) => x !== id);
      changed();
    });
    on('[data-dosub]', 'click', () => {
      const out = root.querySelector('#sc-sub-out')?.value;
      const inn = root.querySelector('#sc-sub-in')?.value;
      if (!out || !inn) { toastInfo('Escolhe quem sai e quem entra.'); return; }
      const slot = derive(D(), D().cur).lineup.indexOf(out);
      if (slot < 0) { toastInfo('Essa atleta já não está em campo.'); lineupDlg?.render(); return; }
      subOut = null;
      changeSlot(slot, inn);
    });
  }

  function openLineup({ out = null } = {}) {
    subOut = out;
    if (lineupDlg) { lineupDlg.render(); return; }
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    ov.innerHTML = `
      <div class="modal card modal--wide scout-lineup-modal" role="dialog" aria-modal="true" aria-labelledby="sc-lu-title">
        <div class="modal__head">
          <h2 class="section-title" id="sc-lu-title"></h2>
          <button class="modal__close" type="button" aria-label="Fechar">&times;</button>
        </div>
        <div class="scout-lineup-body"></div>
        <div class="modal__actions"><button class="btn btn--primary" type="button" data-done>Feito</button></div>
      </div>`;
    const body = ov.querySelector('.scout-lineup-body');
    const render = () => {
      ov.querySelector('#sc-lu-title').textContent = `${hasPoints(D(), D().cur) ? 'Formação e substituições' : 'Formação'} · ${D().cur + 1}º set`;
      body.innerHTML = lineupHTML();
      wireLineup(body);
    };
    render();
    const closeDlg = wireDialog(ov, {
      initialFocus: out ? '#sc-sub-in' : '[data-done]',
      onClose: () => { lineupDlg = null; subOut = null; },
    });
    ov.querySelector('[data-done]').addEventListener('click', closeDlg);
    lineupDlg = { render, close: closeDlg };
  }

  function copySummary() {
    const w = setsWon(D());
    const ts = teamSummary([D()]);
    const played = pointsPlayed(D());
    const txt = [
      `${team ? teamName(team) : 'Nós'} ${w.o}–${w.t} ${g.opponent || 'Adversário'} (${fmtDate(g.game_date)})`,
      `Sets: ${partials(D()).map((s) => `${s.our}-${s.their}`).join(', ')}`, '',
      `Pontos nossos: ${ts.our} (${ts.kill} ataque, ${ts.ace} serviço, ${ts.blk} bloco, ${ts.oppErr} erros adv.)`,
      `Pontos do adversário: ${ts.their} (${ts.ourErr} erros nossos, ${ts.oppPt} mérito)`, '',
      ...playerRows([D()]).map(({ id, p, s }) => `${p.num} ${p.name}: ${s.pts} pts · ${s.errs} erros · ataque ${s.kill}/${s.atk} (${fmtPct(s.effA)}) · receção ${fmtPct(s.posR)} · ${played[id] || 0} pontos jogados`),
    ].join('\n');
    navigator.clipboard?.writeText(txt).then(() => toastOk('Resumo copiado.'), () => toastError('Não foi possível copiar neste browser.'));
  }

  function onKey(ev) {
    if (ui.tab !== 'jogo' || !canWrite) return;
    if (ev.target.closest?.('input, select, textarea')) return;
    if (document.querySelector('.modal-overlay')) return;
    if (/^[1-6]$/.test(ev.key)) { selectPos(Number(ev.key)); ev.preventDefault(); }
    else if (ev.key === 'Escape') { ui.sel = null; ui.pend = null; paint(); }
    else if ((ev.key === 'z' || ev.key === 'Z') && !ev.ctrlKey && !ev.metaKey && !ev.altKey) { undo(); ev.preventDefault(); }
  }
  document.addEventListener('keydown', onKey);

  live = { close };
  try { unsub = subscribeScout(g.id, onRemote); } catch { unsub = null; /* a pergunta periódica chega */ }
  paint();
  if (mode === 'view') { startViewing(); return; }
  {
    const st = curSet();
    if (canWrite && !hasPoints(D(), D().cur) && (!st.firstServer || derive(D(), D().cur).lineup.some((x) => !x))) openLineup();
  }
  startWriting();
  // Fica com o jogo logo ao abrir — é isso que diz aos outros que está a ser
  // marcado. Sem rede tenta-se outra vez na primeira gravação.
  ensureOwner()
    .then(async (ok) => { if (!ok) lose(await loadScoutStamp(g.id).catch(() => null)); })
    .catch(() => { /* sem rede */ });
  if (pendingFromBackup && canWrite) { dirty = true; flush(); }
  if (staleBackup) toastInfo('Este dispositivo tinha ações deste jogo por enviar, mas o jogo foi alterado noutro dispositivo depois disso. Ficou a versão guardada na nuvem.');
}
