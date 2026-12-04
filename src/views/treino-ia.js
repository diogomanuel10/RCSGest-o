// Treino criado pelo Claude: o formulário, a troca de um exercício e o estado
// das animações. Ver docs/superpowers/specs/2026-12-04-treino-ia-design.md.
//
// O Claude PROPÕE; quem decide a intensidade e os aspetos é o treinador, e o
// que sai daqui fica no plano de sempre — editável, copiável, guardável na
// biblioteca. Nada é gravado se o pedido falhar.

import {
  state,
  callTrainingAI,
  replacePlanWithGenerated,
  replaceItemWithBlock,
  saveItemAnimation,
  dbErrorMessage,
} from '../store.js';
import { esc } from '../ui.js';
import { confirmDialog, wireDialog } from '../modal.js';
import { toastOk, toastError } from '../toast.js';
import {
  INTENSITIES,
  FOCUS_OPTIONS,
  SWAP_REASONS,
  intensityAdvice,
  defaultFormValues,
  itemToBlock,
  animationKey,
} from '../training-ai-core.js';

// --- Estado das animações ----------------------------------------------------
//
// As animações chegam depois do treino, uma por bloco e em paralelo. O que está
// a ser desenhado e o que falhou vive aqui (estado de UI, não da base de
// dados); quem mostra o plano subscreve para se re-desenhar.

const pendingAnimations = new Set();
const failedAnimations = new Set();
const listeners = new Set();

export function subscribeAnimations(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = () => listeners.forEach((fn) => { try { fn(); } catch (_) { /* um ecrã fechado */ } });

export function animationStatus(itemId) {
  const item = state.trainingPlanItems.find((i) => i.id === itemId);
  if (item?.animation) return 'pronta';
  if (pendingAnimations.has(itemId)) return 'a-desenhar';
  if (failedAnimations.has(itemId)) return 'falhou';
  return 'nenhuma';
}

function planItems(eventId) {
  const plan = state.trainingPlans.find((p) => p.event_id === eventId);
  if (!plan) return [];
  return state.trainingPlanItems
    .filter((i) => i.plan_id === plan.id)
    .sort((a, b) => a.position - b.position);
}

// Pede as animações que faltam. `onlyIds` limita a alguns blocos (o
// "Tentar de novo" de um só); sem ele, todos os que não têm animação.
export async function animateMissing(eventId, onlyIds = null) {
  const todo = planItems(eventId).filter((i) =>
    !i.animation && !pendingAnimations.has(i.id) && (!onlyIds || onlyIds.includes(i.id)));
  if (!todo.length) return;
  todo.forEach((i) => { pendingAnimations.add(i.id); failedAnimations.delete(i.id); });
  emit();
  const stale = [];
  await Promise.allSettled(todo.map(async (item) => {
    const key = animationKey(item);
    try {
      const { animation } = await callTrainingAI('animate', { event_id: eventId, block: itemToBlock(item) });
      // O bloco foi trocado (ou editado) enquanto se desenhava: esta animação
      // é do exercício antigo. Não se grava — pede-se a do novo a seguir.
      const now = state.trainingPlanItems.find((i) => i.id === item.id);
      if (!now) return;
      if (animationKey(now) !== key) { stale.push(item.id); return; }
      await saveItemAnimation(item.id, animation);
    } catch (_) {
      // Uma animação que falha não estraga o treino: o bloco fica com o texto
      // e um "Tentar de novo".
      failedAnimations.add(item.id);
    } finally {
      pendingAnimations.delete(item.id);
      emit();
    }
  }));
  if (stale.length) await animateMissing(eventId, stale);
}

// --- Contexto do formulário (lido de `state`) --------------------------------

function nextGameFor(event) {
  return state.events
    .filter((e) => e.type === 'jogo' && e.team_id === event.team_id && e.id !== event.id && e.date >= event.date)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))[0] || null;
}

function phaseFor(event) {
  return state.phases.find((p) => p.team_id === event.team_id
    && p.start_date && p.end_date && p.start_date <= event.date && p.end_date >= event.date) || null;
}

function rosterContext(event) {
  const roster = state.players.filter((p) => p.team_id === event.team_id);
  const ids = new Set(roster.map((p) => p.id));
  const notComing = state.eventResponses.filter((r) =>
    r.event_id === event.id && r.response === 'nao_vou' && ids.has(r.player_id)).length;
  return { rosterCount: roster.length, notComingCount: notComing };
}

const chip = (attrs, label, pressed = false) =>
  `<button type="button" class="tia-chip" aria-pressed="${pressed}" ${attrs}>${esc(label)}</button>`;

// --- Criar com o Claude ------------------------------------------------------

export function openAiTrainingForm(eventId, { onDone } = {}) {
  const event = state.events.find((e) => e.id === eventId);
  if (!event) return;
  const plan = state.trainingPlans.find((p) => p.event_id === eventId) || null;
  const ctx = rosterContext(event);
  const values = defaultFormValues(event, plan, ctx);
  const game = nextGameFor(event);
  const advice = intensityAdvice({
    date: event.date,
    nextGame: game ? { date: game.date, opponent: game.opponent || null } : null,
    phaseType: phaseFor(event)?.type || null,
  });

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal card tia-modal" role="dialog" aria-modal="true" aria-labelledby="tia-title">
      <div class="modal__head">
        <h2 class="section-title" id="tia-title">✨ Criar treino com o Claude</h2>
        <button class="modal__close" type="button" aria-label="Fechar">&times;</button>
      </div>
      <div class="tia-body">
        <fieldset class="tia-field">
          <legend class="tia-label">Intensidade</legend>
          <p class="tia-advice">💡 ${esc(advice.text)}</p>
          <div class="tia-chips" data-intensities>
            ${INTENSITIES.map((i) => chip(`data-intensity="${i.key}"`, i.label)).join('')}
          </div>
        </fieldset>
        <fieldset class="tia-field">
          <legend class="tia-label">O que queres treinar</legend>
          <div class="tia-chips" data-focus>
            ${FOCUS_OPTIONS.map((f) => chip(`data-focus-opt="${esc(f)}"`, f)).join('')}
          </div>
          <input class="input tia-free" type="text" data-focus-free maxlength="200"
                 placeholder="Outro aspeto (ex.: receção do serviço flutuante)" aria-label="Outro aspeto a treinar" />
        </fieldset>
        <div class="tia-row">
          <label class="tia-field">
            <span class="tia-label">Duração (min)</span>
            <input class="input" type="number" min="20" max="240" step="5" inputmode="numeric"
                   data-duration value="${values.duration_min ?? ''}" placeholder="Ex.: 90" />
          </label>
          <label class="tia-field">
            <span class="tia-label">Atletas</span>
            <input class="input" type="number" min="2" max="40" step="1" inputmode="numeric"
                   data-athletes value="${values.athletes || ''}" />
          </label>
        </div>
        ${ctx.notComingCount
          ? `<p class="muted tia-hint">${ctx.notComingCount} atleta${ctx.notComingCount === 1 ? '' : 's'} avis${ctx.notComingCount === 1 ? 'ou' : 'aram'} que não vem — já ${ctx.notComingCount === 1 ? 'está descontada' : 'estão descontadas'}.</p>`
          : ''}
        <label class="tia-field">
          <span class="tia-label">Material disponível</span>
          <input class="input" type="text" data-material maxlength="300"
                 value="${esc(values.material)}" placeholder="Ex.: 12 bolas, cones, 1 rede" />
        </label>
        <p class="tia-error" data-error role="alert" hidden></p>
      </div>
      <div class="modal__actions">
        <button class="btn btn--ghost" type="button" data-cancel>Cancelar</button>
        <button class="btn btn--primary" type="button" data-submit disabled>Criar treino</button>
      </div>
    </div>`;

  let busy = false;
  let closed = false;
  const close = wireDialog(overlay, { onClose: () => { closed = true; } });
  overlay.querySelector('[data-cancel]').addEventListener('click', close);

  const $ = (sel) => overlay.querySelector(sel);
  const submit = $('[data-submit]');
  const errorEl = $('[data-error]');
  let intensity = null;
  const focus = new Set();

  const freeFocus = () => String($('[data-focus-free]').value || '')
    .split(',').map((s) => s.trim().slice(0, 80)).filter(Boolean);
  const allFocus = () => [...focus, ...freeFocus()].slice(0, 10);
  const refresh = () => { submit.disabled = busy || !intensity || !allFocus().length; };
  const showError = (msg) => { errorEl.textContent = msg || ''; errorEl.hidden = !msg; };

  overlay.querySelectorAll('[data-intensity]').forEach((btn) => btn.addEventListener('click', () => {
    intensity = btn.dataset.intensity;
    overlay.querySelectorAll('[data-intensity]').forEach((b) =>
      b.setAttribute('aria-pressed', String(b === btn)));
    refresh();
  }));
  overlay.querySelectorAll('[data-focus-opt]').forEach((btn) => btn.addEventListener('click', () => {
    const key = btn.dataset.focusOpt;
    if (focus.has(key)) focus.delete(key); else focus.add(key);
    btn.setAttribute('aria-pressed', String(focus.has(key)));
    refresh();
  }));
  $('[data-focus-free]').addEventListener('input', refresh);

  submit.addEventListener('click', async () => {
    if (busy) return;
    showError('');
    const duration = Number($('[data-duration]').value);
    const athletes = Number($('[data-athletes]').value);
    if (!Number.isInteger(duration) || duration < 20 || duration > 240) {
      showError('Diz quanto tempo tem o treino (entre 20 e 240 minutos).');
      $('[data-duration]').focus();
      return;
    }
    if (!Number.isInteger(athletes) || athletes < 2 || athletes > 40) {
      showError('Diz quantas atletas vão estar no treino (entre 2 e 40).');
      $('[data-athletes]').focus();
      return;
    }
    const existing = planItems(eventId).length;
    if (existing && !(await confirmDialog(
      `O treino novo substitui os ${existing} exercício${existing === 1 ? '' : 's'} atuais. Continuar?`,
      { confirmLabel: 'Substituir', danger: true },
    ))) return;

    const input = {
      intensity,
      focus: allFocus(),
      duration_min: duration,
      athletes,
      material: String($('[data-material]').value || '').trim(),
    };
    busy = true;
    refresh();
    overlay.querySelectorAll('button:not(.modal__close):not([data-cancel]), input').forEach((el) => { el.disabled = true; });
    submit.textContent = 'A preparar o treino…';
    try {
      const result = await callTrainingAI('plan', { event_id: eventId, ...input });
      // Fechado a meio: quem fechou desistiu, e um treino gravado pelas costas
      // apagava os blocos que lá estavam.
      if (closed) return;
      await replacePlanWithGenerated(eventId, input, result.blocks || []);
      close();
      onDone?.();
      animateMissing(eventId);
    } catch (err) {
      const message = err?.message && !err.code ? err.message : dbErrorMessage(err);
      // Fechado a meio da gravação: o erro não pode desaparecer com o diálogo.
      if (closed) { toastError(message); return; }
      busy = false;
      overlay.querySelectorAll('button, input').forEach((el) => { el.disabled = false; });
      submit.textContent = 'Criar treino';
      refresh();
      showError(message);
    }
  });
}

// --- Trocar um exercício -----------------------------------------------------

export function openSwapDialog(eventId, item, { onDone } = {}) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal card tia-modal" role="dialog" aria-modal="true" aria-labelledby="tia-swap-title">
      <div class="modal__head">
        <h2 class="section-title" id="tia-swap-title">Trocar “${esc(item.name)}”</h2>
        <button class="modal__close" type="button" aria-label="Fechar">&times;</button>
      </div>
      <div class="tia-body">
        <fieldset class="tia-field">
          <legend class="tia-label">Porque queres trocar?</legend>
          <div class="tia-chips">
            ${SWAP_REASONS.map((r) => chip(`data-reason="${esc(r)}"`, r)).join('')}
          </div>
          <input class="input tia-free" type="text" data-reason-free maxlength="250"
                 placeholder="Ou escreve o motivo (ex.: só temos meio campo)" aria-label="Motivo da troca" />
        </fieldset>
        <p class="muted tia-hint">O Claude troca só este exercício e mantém o resto do treino.</p>
        <p class="tia-error" data-error role="alert" hidden></p>
      </div>
      <div class="modal__actions">
        <button class="btn btn--ghost" type="button" data-cancel>Cancelar</button>
        <button class="btn btn--primary" type="button" data-submit disabled>Trocar</button>
      </div>
    </div>`;

  let busy = false;
  let closed = false;
  const close = wireDialog(overlay, { onClose: () => { closed = true; } });
  overlay.querySelector('[data-cancel]').addEventListener('click', close);
  const submit = overlay.querySelector('[data-submit]');
  const errorEl = overlay.querySelector('[data-error]');
  const free = overlay.querySelector('[data-reason-free]');
  let picked = null;

  const reason = () => [picked, String(free.value || '').trim()].filter(Boolean).join(' — ').slice(0, 300);
  const refresh = () => { submit.disabled = busy || !reason(); };

  overlay.querySelectorAll('[data-reason]').forEach((btn) => btn.addEventListener('click', () => {
    picked = picked === btn.dataset.reason ? null : btn.dataset.reason;
    overlay.querySelectorAll('[data-reason]').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.reason === picked)));
    refresh();
  }));
  free.addEventListener('input', refresh);

  submit.addEventListener('click', async () => {
    if (busy || !reason()) return;
    busy = true;
    errorEl.hidden = true;
    overlay.querySelectorAll('button:not(.modal__close):not([data-cancel]), input').forEach((el) => { el.disabled = true; });
    submit.textContent = 'A trocar…';
    const items = planItems(eventId);
    const index = items.findIndex((i) => i.id === item.id);
    try {
      const { block } = await callTrainingAI('swap', {
        event_id: eventId, blocks: items.map(itemToBlock), index, reason: reason(),
      });
      if (closed) return;
      await replaceItemWithBlock(item, block);
      failedAnimations.delete(item.id);
      close();
      toastOk('Exercício trocado.');
      onDone?.();
      animateMissing(eventId, [item.id]);
    } catch (err) {
      const message = err?.message && !err.code ? err.message : dbErrorMessage(err);
      if (closed) { toastError(message); return; }
      busy = false;
      overlay.querySelectorAll('button, input').forEach((el) => { el.disabled = false; });
      submit.textContent = 'Trocar';
      refresh();
      errorEl.textContent = message;
      errorEl.hidden = false;
    }
  });
}
