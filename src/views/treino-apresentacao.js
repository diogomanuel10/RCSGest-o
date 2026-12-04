// Apresentação do treino em diapositivos: a capa com a curva de carga e um
// diapositivo por exercício, com o campo animado e o texto todo. É o que o
// treinador abre no telemóvel antes do treino, ou no tablet, no pavilhão,
// para mostrar à equipa. Ver docs/superpowers/specs/2026-12-04-treino-ia-design.md.

import { state, subscribe, aiTrainingAvailable } from '../store.js';
import { esc } from '../ui.js';
import { wireDialog } from '../modal.js';
import { canEdit } from '../permissions.js';
import { PLAN_CATEGORY_LABEL } from '../constants.js';
import { teamById, teamName, eventTimeRange } from '../compute.js';
import { mountDrill } from '../drill-anim.js';
import {
  INTENSITY_LABEL, INTENSITY_LEVEL, DESCRIPTION_SECTIONS, parseDescription,
} from '../training-ai-core.js';
import { animationStatus, animateMissing, openSwapDialog, subscribeAnimations } from './treino-ia.js';

const INTENSITY_TONE = { maxima: 'danger', alta: 'warn', media: 'info', baixa: 'ok' };
const SWIPE_PX = 50;

function planOf(eventId) {
  const plan = state.trainingPlans.find((p) => p.event_id === eventId) || null;
  const items = plan
    ? state.trainingPlanItems.filter((i) => i.plan_id === plan.id).sort((a, b) => a.position - b.position)
    : [];
  return { plan, items };
}

const intensityBadge = (key, prefix = '') => (key
  ? `<span class="badge badge--${INTENSITY_TONE[key] || 'muted'}">${esc(prefix)}${esc(INTENSITY_LABEL[key] || key)}</span>`
  : '');

// --- Capa --------------------------------------------------------------------

function loadCurveHTML(items) {
  const withTime = items.filter((i) => i.duration_min > 0);
  if (!withTime.length) return '';
  return `
    <figure class="tpres-curve" aria-label="Curva de carga do treino">
      <div class="tpres-curve__bars">
        ${withTime.map((i) => {
          const level = INTENSITY_LEVEL[i.intensity] || 0;
          const h = level ? Math.round((level / 4) * 100) : 12;
          return `
            <div class="tpres-curve__col" style="flex-grow:${i.duration_min}">
              <div class="tpres-curve__bar tpres-curve__bar--${INTENSITY_TONE[i.intensity] || 'muted'}"
                   style="height:${h}%" title="${esc(i.name)} · ${i.duration_min} min"></div>
            </div>`;
        }).join('')}
      </div>
      <div class="tpres-curve__labels">
        ${withTime.map((i) => `
          <span class="tpres-curve__label" style="flex-grow:${i.duration_min}">
            <span class="tpres-curve__name">${esc(i.name)}</span>
            <span class="muted">${i.duration_min}′</span>
          </span>`).join('')}
      </div>
      <figcaption class="muted tpres-curve__caption">A altura é a intensidade; a largura, o tempo.</figcaption>
    </figure>`;
}

function coverHTML(event, plan, items) {
  const team = teamById(event.team_id);
  const date = new Date(`${event.date}T00:00:00`).toLocaleDateString('pt-PT', {
    weekday: 'long', day: 'numeric', month: 'long',
  });
  const total = items.reduce((t, i) => t + (i.duration_min || 0), 0);
  const range = eventTimeRange(event);
  return `
    <div class="tpres-cover">
      <p class="tpres-kicker">${esc(date)}${range ? ` · ${esc(range)}` : ''}</p>
      <h2 class="tpres-cover__title">${esc(team ? teamName(team) : (event.title || 'Treino'))}</h2>
      <div class="tpres-cover__meta">
        ${total ? `<span class="badge badge--muted">${total} min</span>` : ''}
        <span class="badge badge--muted">${items.length} exercício${items.length === 1 ? '' : 's'}</span>
        ${intensityBadge(plan?.intensity, 'Intensidade ')}
      </div>
      ${plan?.focus?.length
        ? `<p class="tpres-cover__focus"><strong>A treinar:</strong> ${plan.focus.map(esc).join(' · ')}</p>`
        : ''}
      ${plan?.objective ? `<p class="tpres-cover__focus"><strong>Objetivo:</strong> ${esc(plan.objective)}</p>` : ''}
      ${loadCurveHTML(items)}
      ${items.length ? '<p class="muted tpres-hint">Desliza para o lado para ver cada exercício.</p>' : '<p class="muted">Ainda não há exercícios neste plano.</p>'}
    </div>`;
}

// --- Exercício ---------------------------------------------------------------

function fieldHTML(item, canAI) {
  if (item.animation) return '<div class="tpres-field" data-drill></div>';
  const status = animationStatus(item.id);
  if (status === 'a-desenhar') {
    return '<div class="tpres-field tpres-field--empty"><p class="tia-anim tia-anim--busy">A desenhar a animação…</p></div>';
  }
  if (!canAI) return '';
  const label = status === 'falhou' ? 'Animação indisponível · Tentar de novo' : 'Desenhar animação';
  return `<div class="tpres-field tpres-field--empty">
    <button class="btn btn--ghost btn--sm" type="button" data-animate>${label}</button>
  </div>`;
}

function itemHTML(item, index, total, canAI) {
  const sections = parseDescription(item.description);
  const facts = [
    item.organization ? ['Organização', item.organization] : null,
    item.reps ? ['Repetições', item.reps] : null,
    item.material ? ['Material', item.material] : null,
  ].filter(Boolean);
  const field = fieldHTML(item, canAI);
  return `
    <div class="tpres-item${field ? '' : ' tpres-item--text'}">
      ${field}
      <div class="tpres-text">
        <p class="tpres-kicker">Exercício ${index + 1} de ${total}</p>
        <h2 class="tpres-item__title">${esc(item.name)}</h2>
        <div class="tpres-cover__meta">
          <span class="badge badge--muted">${esc(PLAN_CATEGORY_LABEL[item.category] || item.category || '')}</span>
          ${item.duration_min ? `<span class="badge badge--muted">${item.duration_min} min</span>` : ''}
          ${intensityBadge(item.intensity)}
        </div>
        ${item.objective ? `<p class="tpres-objective">${esc(item.objective)}</p>` : ''}
        ${facts.length ? `<dl class="tpres-facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}
        ${DESCRIPTION_SECTIONS.filter((t) => sections[t]).map((t) => `
          <section class="tpres-section">
            <h3>${esc(t)}</h3>
            <p>${esc(sections[t])}</p>
          </section>`).join('')}
        ${canAI ? '<button class="btn btn--ghost btn--sm" type="button" data-swap>Trocar este exercício</button>' : ''}
      </div>
    </div>`;
}

// --- Diálogo -----------------------------------------------------------------

export function openTrainingPresentation(eventId) {
  const event = state.events.find((e) => e.id === eventId);
  if (!event) return;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay tpres-overlay';
  overlay.innerHTML = `
    <div class="tpres" role="dialog" aria-modal="true" aria-label="Apresentação do treino">
      <div class="tpres__head">
        <span class="tpres__count" data-count aria-live="polite"></span>
        <button class="modal__close" type="button" aria-label="Fechar">&times;</button>
      </div>
      <div class="tpres__stage" data-stage></div>
      <div class="tpres__nav">
        <button class="tpres__arrow" type="button" data-prev aria-label="Anterior">‹</button>
        <div class="tpres__dots" data-dots></div>
        <button class="tpres__arrow" type="button" data-next aria-label="Seguinte">›</button>
      </div>
    </div>`;

  const stage = overlay.querySelector('[data-stage]');
  let index = 0;
  let drill = null;
  let signature = '';

  const slides = () => 1 + planOf(eventId).items.length;
  const canAI = () => canEdit('training_plans') && aiTrainingAvailable(event);

  // O que torna o diapositivo atual diferente: mudou o exercício, chegou a
  // animação, mudou o estado dela. Re-desenhar sem mudança recomeçava a
  // animação do campo a cada gravação de outro bloco.
  function slideSignature() {
    const { plan, items } = planOf(eventId);
    if (index === 0) {
      return JSON.stringify([plan?.intensity, plan?.focus, items.map((i) => [i.id, i.name, i.duration_min, i.intensity])]);
    }
    const it = items[index - 1];
    return it ? JSON.stringify([it.id, it.name, it.description, !!it.animation, animationStatus(it.id), items.length]) : 'none';
  }

  function paint() {
    const { plan, items } = planOf(eventId);
    const n = 1 + items.length;
    if (index > n - 1) index = n - 1;
    drill?.destroy();
    drill = null;
    const ai = canAI();
    stage.innerHTML = index === 0
      ? coverHTML(event, plan, items)
      : itemHTML(items[index - 1], index - 1, items.length, ai);
    stage.scrollTop = 0;
    signature = slideSignature();

    const item = index > 0 ? items[index - 1] : null;
    const host = stage.querySelector('[data-drill]');
    if (host && item?.animation) drill = mountDrill(host, item.animation);
    stage.querySelector('[data-animate]')?.addEventListener('click', () => animateMissing(eventId, [item.id]));
    stage.querySelector('[data-swap]')?.addEventListener('click', () => openSwapDialog(eventId, item));

    overlay.querySelector('[data-count]').textContent = `${index + 1}/${n}`;
    overlay.querySelector('[data-prev]').disabled = index === 0;
    overlay.querySelector('[data-next]').disabled = index >= n - 1;
    overlay.querySelector('[data-dots]').innerHTML = Array.from({ length: n }, (_, i) =>
      `<span class="tpres__dot${i === index ? ' tpres__dot--on' : ''}"></span>`).join('');
  }

  const go = (i) => {
    const n = slides();
    const next = Math.max(0, Math.min(n - 1, i));
    if (next === index) return;
    index = next;
    paint();
  };

  const repaintIfChanged = () => {
    if (overlay.isConnected && slideSignature() !== signature) paint();
  };
  const unsubStore = subscribe(repaintIfChanged);
  const unsubAnim = subscribeAnimations(repaintIfChanged);

  function onKey(e) {
    const top = [...document.querySelectorAll('.modal-overlay')].pop();
    if (top !== overlay || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); go(index + 1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(index - 1); }
  }
  document.addEventListener('keydown', onKey);

  wireDialog(overlay, {
    initialFocus: '[data-next]',
    onClose() {
      drill?.destroy();
      unsubStore();
      unsubAnim();
      document.removeEventListener('keydown', onKey);
    },
  });

  overlay.querySelector('[data-prev]').addEventListener('click', () => go(index - 1));
  overlay.querySelector('[data-next]').addEventListener('click', () => go(index + 1));

  // Deslizar para o lado: pointer events (funciona ao dedo e ao rato). Só
  // conta um gesto mais horizontal do que vertical — deslizar o texto para
  // baixo não pode mudar de exercício.
  let start = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a, input')) return;
    start = { x: e.clientX, y: e.clientY };
  });
  stage.addEventListener('pointerup', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    start = null;
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy)) go(index + (dx < 0 ? 1 : -1));
  });
  stage.addEventListener('pointercancel', () => { start = null; });

  paint();
}
