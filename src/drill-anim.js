// Campo animado de um exercício do treino criado pelo Claude.
//
// O formato da animação (ver docs/superpowers/specs/2026-12-04-treino-ia-design.md)
// está em METROS no mesmo sistema do campo tático — rede em y=3, o nosso campo
// para y maior —, por isso o desenho reaproveita as linhas e as cores do
// `tactical-court.js` e serve ao telemóvel e ao projetor sem mudar nada.
//
// Desenha-se UMA vez; cada passo só muda a posição das peças (transform com
// transição CSS) e as setas. Reescrever o SVG a cada passo tirava a transição,
// que é a razão de isto ser uma animação e não uma sequência de imagens.

import { COURT, PLAYER_R, BALL_R } from './tactical-court.js';
import { positionsAt, animationViewBox, cleanAnimation } from './training-ai-core.js';
import { esc } from './ui.js';

const STEP_MS = 1200;      // duração do movimento entre passos
const HOLD_MS = 900;       // tempo parado em cada passo, para se ler a legenda
const LOOP_PAUSE_MS = 1500; // pausa no fim, antes de recomeçar

let uid = 0;

function pieceBody(p) {
  if (p.kind === 'bola') return `<circle r="${BALL_R}" class="tb-ball-dot" />`;
  if (p.kind === 'cone') {
    const r = 0.32;
    return `<polygon class="drill-cone" points="0,${-r} ${r * 0.9},${r * 0.6} ${-r * 0.9},${r * 0.6}" />`;
  }
  if (p.kind === 'treinador') {
    const s = PLAYER_R * 0.95;
    return `<rect class="drill-coach" x="${-s}" y="${-s}" width="${2 * s}" height="${2 * s}" rx="0.12" />
            <text class="tb-piece-label" y="0.16">${esc(p.label || 'T')}</text>`;
  }
  return `<circle r="${PLAYER_R}" class="tb-${p.side === 'adv' ? 'blk' : 'our'}-dot" />
          <text class="tb-piece-label" y="0.16">${esc(p.label || '')}</text>`;
}

function arrowsSVG(arrows, id) {
  return (arrows || []).map((a) => {
    const kind = ['bola', 'corrida', 'passe'].includes(a.kind) ? a.kind : 'corrida';
    return `<line class="drill-arrow drill-arrow--${kind}" x1="${a.from[0]}" y1="${a.from[1]}"
              x2="${a.to[0]}" y2="${a.to[1]}" marker-end="url(#drill-head-${kind}-${id})" />`;
  }).join('');
}

// O SVG do passo `stepIndex`, com as peças já no sítio. É o que a apresentação
// usa como imagem parada e o que `mountDrill` anima a seguir.
export function drillSVG(raw, stepIndex = 0, { id = ++uid } = {}) {
  const animation = cleanAnimation(raw);
  const { width, netY, ourBackY, oppBackY, ourAttackY, oppAttackY } = COURT;
  const pos = positionsAt(animation, stepIndex);
  const step = animation?.steps?.[stepIndex] || {};
  const pieces = (animation?.pieces || []).map((p) => {
    const at = pos[p.id];
    const style = at ? `transform:translate(${at[0]}px,${at[1]}px)` : 'display:none';
    return `<g class="tb-piece drill-piece drill-piece--${esc(p.kind)}" data-id="${esc(p.id)}" style="${style}">
      ${pieceBody(p)}
    </g>`;
  }).join('');
  const heads = ['bola', 'corrida', 'passe'].map((k) => `
    <marker id="drill-head-${k}-${id}" viewBox="0 0 10 10" refX="8" refY="5"
            markerWidth="4" markerHeight="4" orient="auto-start-reverse">
      <path d="M0,0 L10,5 L0,10 z" class="drill-head drill-head--${k}" />
    </marker>`).join('');
  return `
    <svg class="tb-court drill-court" viewBox="${animationViewBox(animation)}" role="img"
         aria-label="Campo de voleibol com o exercício">
      <defs>${heads}</defs>
      <rect class="tb-opp"   x="0" y="${oppBackY}" width="${width}" height="${netY - oppBackY}" />
      <rect class="tb-floor" x="0" y="${netY}"     width="${width}" height="${ourBackY - netY}" />
      <line class="tb-line"  x1="0"        y1="${oppBackY}" x2="0"        y2="${ourBackY}" />
      <line class="tb-line"  x1="${width}" y1="${oppBackY}" x2="${width}" y2="${ourBackY}" />
      <line class="tb-line"  x1="0" y1="${ourAttackY}" x2="${width}" y2="${ourAttackY}" />
      <line class="tb-line"  x1="0" y1="${oppAttackY}" x2="${width}" y2="${oppAttackY}" />
      <line class="tb-line"  x1="0" y1="${ourBackY}"   x2="${width}" y2="${ourBackY}" />
      <line class="tb-line"  x1="0" y1="${oppBackY}"   x2="${width}" y2="${oppBackY}" />
      <line class="tb-net"   x1="0" y1="${netY}"       x2="${width}" y2="${netY}" />
      <g class="drill-arrows" data-arrows>${arrowsSVG(step.arrows, id)}</g>
      <g class="drill-pieces">${pieces}</g>
    </svg>`;
}

const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// Monta o campo animado em `host`. Devolve `{ destroy }`, que tem de ser
// chamado quando o campo sai do ecrã (mudar de diapositivo, fechar): é ele que
// pára os temporizadores.
export function mountDrill(host, raw, { autoplay = true } = {}) {
  const animation = cleanAnimation(raw);
  const steps = animation?.steps || [];
  const id = ++uid;
  const still = reducedMotion();
  let index = 0;
  let playing = autoplay && !still && steps.length > 1;
  let timer = null;

  host.innerHTML = `
    <div class="drill${still ? ' drill--still' : ''}">
      <div class="drill__stage">${drillSVG(animation, 0, { id })}</div>
      <p class="drill__caption" aria-live="polite"></p>
      ${steps.length > 1 ? `
        <div class="drill__controls">
          <button type="button" class="drill__btn" data-drill-prev aria-label="Passo anterior">◀</button>
          <button type="button" class="drill__btn" data-drill-play aria-label="Reproduzir"></button>
          <button type="button" class="drill__btn" data-drill-next aria-label="Passo seguinte">▶</button>
          <span class="drill__count" data-drill-count></span>
        </div>` : ''}
    </div>`;

  const root = host.querySelector('.drill');
  const caption = root.querySelector('.drill__caption');
  const arrowsEl = root.querySelector('[data-arrows]');
  const playBtn = root.querySelector('[data-drill-play]');
  const count = root.querySelector('[data-drill-count]');
  const pieceEls = new Map([...root.querySelectorAll('.drill-piece')].map((g) => [g.dataset.id, g]));

  function paint(i, { snap = false } = {}) {
    index = i;
    const pos = positionsAt(animation, i);
    root.classList.toggle('drill--snap', snap);
    for (const [pid, g] of pieceEls) {
      const at = pos[pid];
      if (!at) { g.style.display = 'none'; continue; }
      g.style.display = '';
      g.style.transform = `translate(${at[0]}px,${at[1]}px)`;
    }
    if (snap) {
      void root.offsetWidth; // aplica a posição sem transição antes de a repor
      root.classList.remove('drill--snap');
    }
    arrowsEl.innerHTML = arrowsSVG(steps[i]?.arrows, id);
    caption.textContent = steps[i]?.caption || '';
    if (count) count.textContent = `${i + 1}/${steps.length}`;
    if (playBtn) {
      playBtn.textContent = playing ? '⏸' : '⏵';
      playBtn.setAttribute('aria-label', playing ? 'Pausa' : 'Reproduzir');
    }
  }

  function schedule() {
    clearTimeout(timer);
    if (!playing) return;
    const last = index >= steps.length - 1;
    timer = setTimeout(() => {
      if (last) paint(0, { snap: true });
      else paint(index + 1);
      schedule();
    }, last ? LOOP_PAUSE_MS : STEP_MS + HOLD_MS);
  }

  const pause = () => { playing = false; clearTimeout(timer); };

  root.querySelector('[data-drill-prev]')?.addEventListener('click', () => {
    pause();
    paint(index > 0 ? index - 1 : steps.length - 1, { snap: index === 0 });
  });
  root.querySelector('[data-drill-next]')?.addEventListener('click', () => {
    pause();
    const last = index >= steps.length - 1;
    paint(last ? 0 : index + 1, { snap: last });
  });
  playBtn?.addEventListener('click', () => {
    if (playing) { pause(); paint(index); return; }
    playing = true;
    if (index >= steps.length - 1) paint(0, { snap: true });
    else paint(index);
    schedule();
  });

  paint(0, { snap: true });
  schedule();

  return {
    destroy() {
      pause();
      playing = false;
    },
  };
}
