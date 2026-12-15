// Ficha do atleta em folha A4 imprimível.
//
// É o documento que se entrega ao encarregado de educação no fim da época, ou
// que se leva para uma reunião com o atleta. Junta numa página o que hoje está
// espalhado por três separadores — comparência, participação em jogo, evolução
// física, lesões, quotas e documentos.
//
// O relatório mostra apenas o que quem o gera já podia ver na app: o detalhe
// clínico e o físico têm as suas permissões, e sem elas as secções não são
// sequer geradas. Imprimir não pode ser uma porta lateral para dados
// reservados.

import { state } from './store.js';
import {
  teamById,
  teamName,
  teamCoaches,
  playerAttendanceStats,
  playerAttendanceDrop,
  playerRecentTrainings,
  playerGameShare,
  playerQuotas,
  playerAvailability,
  physicalProfile,
  bmi,
  playerTestProgress,
  playerEpisodes,
  playerInjurySummary,
  episodeReturnDays,
  eventDateTime,
  sport,
  seasonStart,
} from './compute.js';
import { loadPlayerScoutGames } from './store.js';
import { counts, qualityOf, QUALITY, usedCols, pointsPlayed, playerStats } from './scout-engine.js';
import { canAccess, canEdit } from './permissions.js';
import {
  ATTENDANCE_LABEL,
  AVAILABILITY_LABEL,
  REVIEW_LABEL,
  DOCUMENT_TYPES,
  DOC_TYPE_LABEL,
  EPISODE_STATUS_LABEL,
  MONTHS,
} from './constants.js';
import { openSheet, section, item, stat, tag, empty, fmtDate } from './report-sheet.js';
import { esc, euros } from './ui.js';

const ATT_TAG = { presente: 'ok', atraso: 'warn', justificado: 'info', falta: 'danger' };

// `win`: a janela já aberta no toque (ver `openSheet`) — aqui vai-se à rede
// buscar o Scout antes de desenhar.
export async function openAthleteReport(playerId, { win = null } = {}) {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) throw new Error('Atleta não encontrado.');

  const team = teamById(player.team_id);
  // O Scout só entra para quem o lê na app (o RLS diria o mesmo, com uma
  // lista vazia). Se a rede falhar, a ficha sai sem ele e di-lo — sem ficha
  // nenhuma era pior.
  let scout = '';
  if (canAccess('scout') && state.scoutsReady !== false) {
    try {
      scout = scoutBlock(player, await loadPlayerScoutGames(player.id, seasonStart()));
    } catch {
      scout = section('No jogo (Scout)', empty('Não foi possível carregar os jogos com scout. Tenta gerar a ficha outra vez.'));
    }
  }
  const blocks = [
    identificacao(player, team),
    comparencia(player),
    participacao(player),
    scout,
    canAccess('fisica') ? fisico(player) : '',
    canAccess('medico') ? clinico(player) : '',
    canAccess('quotas') ? quotasBlock(player) : '',
    canEdit('documents') ? documentos(player) : '',
  ].filter(Boolean);

  openSheet({
    win,
    title: player.name,
    subtitle: [
      team ? teamName(team) : 'Sem equipa',
      player.number ? `Nº ${player.number}` : '',
      player.position || '',
      state.settings?.season ? `Época ${state.settings.season}` : '',
    ].filter(Boolean).join(' · '),
    body: blocks.join(''),
  });
}

// --- Identificação --------------------------------------------------------

function identificacao(player, team) {
  const coaches = team ? teamCoaches(team.id) : [];
  const av = playerAvailability(player.id);
  const status = av?.status || 'apto';

  return section('Identificação', `
    <div class="rp-grid">
      ${item('Nome', player.name)}
      ${item('Número', player.number || '')}
      ${item('Posição', player.position || '')}
      ${item('Data de nascimento', player.birth_date
        ? new Date(player.birth_date + 'T00:00:00').toLocaleDateString('pt-PT',
            { day: '2-digit', month: '2-digit', year: 'numeric' })
        : player.birth_year || '')}
      ${item('Equipa', team ? teamName(team) : '')}
      ${item('Treinador', coaches.map((c) => c.coach?.name).filter(Boolean).join(', '))}
      ${item('Disponibilidade', AVAILABILITY_LABEL[status] || status)}
      ${item('Avaliação de plantel', REVIEW_LABEL[player.review_status || 'pendente'] || '')}
    </div>
    ${av?.limitations ? `<p class="rp-note">Limitações ao treino: ${esc(av.limitations)}</p>` : ''}
  `);
}

// --- Comparência ----------------------------------------------------------

function comparencia(player) {
  const att = playerAttendanceStats(player.id);
  const drop = playerAttendanceDrop(player.id);
  const recentes = playerRecentTrainings(player.id, 10).filter((r) => r.attendance);

  if (!att.total) {
    return section('Comparência nos treinos', empty('Ainda não há presenças registadas para este atleta.'));
  }

  const variant = att.rate >= 80 ? 'ok' : att.rate >= 60 ? 'warn' : 'danger';
  const stats = [
    stat(att.rate + '%', 'comparência na época', variant),
    stat(att.counts.presente, 'presenças'),
    stat(att.counts.atraso, 'atrasos'),
    stat(att.counts.justificado, 'faltas justificadas'),
    stat(att.counts.falta, 'faltas', att.counts.falta ? 'danger' : ''),
  ].join('');

  // A tendência individual é o que a taxa da época esconde: quem vinha sempre
  // e deixou de vir mantém uma média alta durante semanas.
  const tendencia = drop
    ? `<p class="rp-note">Últimos ${drop.treinosRecentes} treinos: ${drop.recente}% (antes: ${drop.anterior}%${
        drop.delta === 0 ? '' : `, ${drop.delta > 0 ? '+' : ''}${drop.delta} pontos`
      }).${drop.faltasSeguidas >= 2 ? ` ${drop.faltasSeguidas} faltas seguidas.` : ''}</p>`
    : '';

  const lista = recentes.length ? `
    <table class="rp-table" style="margin-top:3mm">
      <thead><tr><th>Data</th><th>Treino</th><th>Estado</th></tr></thead>
      <tbody>
        ${recentes.map((r) => {
          const dt = eventDateTime(r.event);
          return `<tr>
            <td>${esc(dt.toLocaleDateString('pt-PT', { day: '2-digit', month: 'short' }))}</td>
            <td>${esc(r.event.title || 'Treino')}</td>
            <td>${tag(ATTENDANCE_LABEL[r.attendance.status] || r.attendance.status, ATT_TAG[r.attendance.status] || '')}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>` : '';

  return section('Comparência nos treinos',
    `<div class="rp-stats">${stats}</div>${tendencia}${lista}`,
    att.semRegisto > 0
      ? `${att.semRegisto} treino(s) da equipa ainda sem registo de presenças — não contam para a percentagem.`
      : ''
  );
}

// --- Participação em jogo -------------------------------------------------

function participacao(player) {
  const share = playerGameShare(player.id);
  const emPontos = sport() === 'voleibol';
  const unidade = emPontos ? 'pontos' : 'minutos';

  // Sem parciais (ou sem minutos) não há denominador: prefere-se dizer que
  // falta o registo a mostrar uma percentagem inventada.
  if (share.share == null) {
    return section('Participação em jogo', empty(
      `Sem dados de participação. É preciso registar os ${unidade} de jogo (e, no voleibol, os parciais de cada jogo).`
    ));
  }

  return section('Participação em jogo', `
    <div class="rp-stats">
      ${stat(share.share + '%', `dos ${unidade} disputados`, share.share >= 25 ? 'ok' : 'warn')}
      ${stat(share.jogados, `${unidade} jogados`)}
      ${stat(share.totais, `${unidade} disputados pela equipa`)}
      ${stat(share.jogos, 'jogos considerados')}
    </div>
  `, `Só entram jogos com participação registada — um jogo por preencher não conta como zero.`);
}

// --- No jogo (Scout) ------------------------------------------------------
//
// O que a atleta fez nos jogos desta época, para a reunião com a família.
// Tudo contra ELA PRÓPRIA — o início da época contra os últimos jogos —, e
// nunca contra as colegas: é a regra do portal, e esta folha vai parar às
// mesmas mãos. "Bem feitas" é a régua única do `QUALITY`.
const SCOUT_SIDE_MIN = 5; // ações de cada lado para o "início / agora" contar

function scoutBlock(player, rows) {
  const games = rows.map((r) => r.data).filter((d) => d && Array.isArray(d.events));
  const mine = games.filter((d) => {
    const c = counts([d])[player.id];
    return (c && Object.keys(c).length) || pointsPlayed(d)[player.id];
  });
  if (!mine.length) {
    return section('No jogo (Scout)', empty('Sem jogos com scout em que tenha jogado nesta época.'));
  }
  const c = counts(mine)[player.id] || {};
  const played = mine.reduce((a, d) => a + (pointsPlayed(d)[player.id] || 0), 0);
  const nActs = Object.values(c).reduce((a, b) => a + b, 0);
  const errs = playerStats(c).errs;
  const used = usedCols(mine);

  // Início e agora: os primeiros e os últimos jogos (até 3 de cada lado).
  const k = mine.length >= 4 ? Math.min(3, Math.floor(mine.length / 2)) : 0;
  const cb = k ? counts(mine.slice(0, k))[player.id] || {} : null;
  const cn = k ? counts(mine.slice(-k))[player.id] || {} : null;
  const pct = (o) => (o && o.n >= SCOUT_SIDE_MIN ? `${Math.round(o.rate * 100)}%` : '—');

  const linhas = QUALITY.filter((q) => used.has(q.k)).map((q) => {
    const o = qualityOf(c, q.k);
    if (!o.n) return '';
    const e = c[`${q.k}.ERROR`] || 0;
    const a = k ? qualityOf(cb, q.k) : null;
    const b = k ? qualityOf(cn, q.k) : null;
    const d = a && b && a.n >= SCOUT_SIDE_MIN && b.n >= SCOUT_SIDE_MIN ? Math.round((b.rate - a.rate) * 100) : null;
    return `<tr>
      <td>${esc(q.label)}</td>
      <td class="rp-num">${o.n}</td>
      <td class="rp-num">${o.good} (${Math.round(o.rate * 100)}%)</td>
      ${k ? `<td class="rp-num">${pct(a)}</td><td class="rp-num">${pct(b)}</td>
      <td>${d == null ? '' : Math.abs(d) < 5 ? tag('igual', '') : d > 0 ? tag(`+${d} pontos`, 'ok') : tag(`${d} pontos`, 'warn')}</td>` : ''}
      <td class="rp-num">${e}</td>
    </tr>`;
  }).join('');

  const errNow = k ? playerStats(cn).errs / k : null;
  const errBefore = k ? playerStats(cb).errs / k : null;
  const f1 = (v) => String(Math.round(v * 10) / 10).replace('.', ',');

  return section('No jogo (Scout)', `
    <div class="rp-stats">
      ${stat(mine.length, `jogo${mine.length === 1 ? '' : 's'} com scout`)}
      ${stat(played, 'pontos em campo')}
      ${stat(nActs, 'ações marcadas')}
      ${stat(f1(errs / mine.length), 'erros por jogo')}
    </div>
    <table class="rp-table" style="margin-top:3mm">
      <thead><tr>
        <th>Fundamento</th><th class="rp-num">Ações</th><th class="rp-num">Bem feitas</th>
        ${k ? `<th class="rp-num">Primeiros ${k}</th><th class="rp-num">Últimos ${k}</th><th>Evolução</th>` : ''}
        <th class="rp-num">Erros</th>
      </tr></thead>
      <tbody>${linhas}</tbody>
    </table>
    ${k ? `<p class="rp-note">Erros por jogo: ${f1(errBefore)} nos primeiros ${k} jogos, ${f1(errNow)} nos últimos ${k}.</p>` : ''}
  `, `Comparado só com a própria atleta, nunca com as colegas. "Bem feitas": receção, defesa e passe # ou +; ataque que deu ponto; serviço que entrou; bloco que deu ponto ou amorteceu. Com menos de ${SCOUT_SIDE_MIN} ações de um lado a evolução fica em branco.`);
}

// --- Preparação física ----------------------------------------------------

function fisico(player) {
  const prof = physicalProfile(player.id);
  const imc = bmi(player.id);
  const progress = playerTestProgress(player.id);
  const comEvolucao = progress.filter((p) => p.medicoes > 1);

  const dados = `
    <div class="rp-grid">
      ${item('Altura', prof?.height_cm ? `${prof.height_cm} cm` : '')}
      ${item('Peso', prof?.weight_kg ? `${prof.weight_kg} kg` : '')}
      ${item('IMC', imc != null ? String(imc) : '')}
    </div>`;

  if (!progress.length) {
    return section('Preparação física', dados + empty('Sem avaliações físicas registadas.'));
  }

  const tabela = `
    <table class="rp-table" style="margin-top:3mm">
      <thead><tr>
        <th>Teste</th><th class="rp-num">Primeira</th><th class="rp-num">Última</th>
        <th class="rp-num">Variação</th><th>Evolução</th><th class="rp-num">Medições</th>
      </tr></thead>
      <tbody>${progress.map(progressRow).join('')}</tbody>
    </table>`;

  return section('Preparação física', dados + tabela,
    comEvolucao.length
      ? ''
      : 'Cada teste tem uma só medição: a evolução aparece a partir da segunda avaliação.'
  );
}

function progressRow(p) {
  const unit = p.unit ? ' ' + p.unit : '';
  const sinal = p.delta > 0 ? '+' : '';
  const variacao = p.delta == null
    ? '—'
    : `${sinal}${p.delta}${unit}${p.pct != null ? ` (${sinal}${p.pct}%)` : ''}`;
  const dir = { melhor: ['Melhorou', 'ok'], pior: ['Regrediu', 'danger'],
                igual: ['Sem alteração', ''], neutro: ['Variação', 'info'] }[p.direction];
  return `
    <tr>
      <td>${esc(p.label)}</td>
      <td class="rp-num">${esc(String(p.first.value))}${esc(unit)}</td>
      <td class="rp-num">${esc(String(p.last.value))}${esc(unit)}</td>
      <td class="rp-num">${esc(variacao)}</td>
      <td>${dir ? tag(dir[0], dir[1]) : '<span class="rp-tag">Uma medição</span>'}</td>
      <td class="rp-num">${p.medicoes}</td>
    </tr>`;
}

// --- Fisioterapia ---------------------------------------------------------

function clinico(player) {
  const eps = playerEpisodes(player.id);
  if (!eps.length) {
    return section('Histórico clínico', empty('Sem episódios clínicos registados.'));
  }
  const resumo = playerInjurySummary(player.id);

  const stats = [
    stat(resumo.total, 'episódios'),
    stat(resumo.emCurso, 'em curso', resumo.emCurso ? 'warn' : 'ok'),
    stat(resumo.diasMedios != null ? resumo.diasMedios : '—', 'dias até à alta (média)'),
    stat(resumo.zonasRepetidas.length, 'zonas recorrentes', resumo.zonasRepetidas.length ? 'warn' : ''),
  ].join('');

  const tabela = `
    <table class="rp-table" style="margin-top:3mm">
      <thead><tr><th>Episódio</th><th>Zona</th><th>Lesão</th><th>Alta</th><th class="rp-num">Dias</th><th>Estado</th></tr></thead>
      <tbody>
        ${eps.map((ep) => {
          const dias = episodeReturnDays(ep);
          return `<tr>
            <td>${esc(ep.title || '—')}</td>
            <td>${esc(ep.body_area || '—')}</td>
            <td>${esc(fmtDate(ep.injury_date))}</td>
            <td>${esc(fmtDate(ep.discharge_date))}</td>
            <td class="rp-num">${dias != null ? dias : '—'}</td>
            <td>${tag(EPISODE_STATUS_LABEL[ep.status] || ep.status,
                      ep.status === 'alta' ? 'ok' : ep.status === 'ativo' ? 'danger' : 'warn')}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>`;

  const repetidas = resumo.zonasRepetidas.length
    ? `Zonas lesionadas mais do que uma vez: ${resumo.zonasRepetidas.map((z) => `${z.zona} (${z.n})`).join(', ')}.`
    : '';

  return section('Histórico clínico', `<div class="rp-stats">${stats}</div>${tabela}`, repetidas);
}

// --- Quotas ---------------------------------------------------------------

function quotasBlock(player) {
  const q = playerQuotas(player.id);
  if (!q.list.length) {
    return section('Quotas', empty('Sem quotas emitidas para este atleta.'));
  }
  const pendentes = q.list.filter((x) => !x.pago);

  const stats = [
    stat(q.paidCount, 'quotas pagas', 'ok'),
    stat(q.owedCount, 'por pagar', q.owedCount ? 'danger' : ''),
    stat(euros(q.owed), 'em dívida', q.owed > 0 ? 'danger' : 'ok'),
  ].join('');

  const lista = pendentes.length ? `
    <table class="rp-table" style="margin-top:3mm">
      <thead><tr><th>Mês</th><th class="rp-num">Valor</th></tr></thead>
      <tbody>
        ${pendentes.map((x) => `<tr>
          <td>${esc(MONTHS[x.mes - 1] || x.mes)} ${x.ano}</td>
          <td class="rp-num">${esc(euros(Number(x.valor || 0)))}</td>
        </tr>`).join('')}
      </tbody>
    </table>` : '';

  return section('Quotas', `<div class="rp-stats">${stats}</div>${lista}`);
}

// --- Documentos -----------------------------------------------------------

function documentos(player) {
  const docs = state.playerDocuments.filter((d) => d.player_id === player.id);
  const hoje = new Date();

  const linhas = DOCUMENT_TYPES.map((tipo) => {
    const doc = docs.find((d) => d.doc_type === tipo.key);
    let estado = ['Em falta', 'danger'];
    if (doc) {
      if (!doc.expires_at) {
        estado = tipo.hasExpiry ? ['Sem validade', 'warn'] : ['Entregue', 'ok'];
      } else {
        estado = new Date(doc.expires_at) < hoje ? ['Caducado', 'danger'] : ['Válido', 'ok'];
      }
    }
    return `<tr>
      <td>${esc(DOC_TYPE_LABEL[tipo.key] || tipo.key)}</td>
      <td>${esc(doc?.expires_at ? fmtDate(doc.expires_at) : '—')}</td>
      <td>${tag(estado[0], estado[1])}</td>
    </tr>`;
  }).join('');

  return section('Documentos', `
    <table class="rp-table">
      <thead><tr><th>Documento</th><th>Validade</th><th>Estado</th></tr></thead>
      <tbody>${linhas}</tbody>
    </table>`);
}
