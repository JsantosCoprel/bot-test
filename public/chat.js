(() => {
  'use strict';

  // ---------- configuração de ritmo (bot "humano", nunca instantâneo) ----------
  const PACE = {
    readDelay: [250, 500],    // tempo até o Coprelito "ler" a mensagem
    typingFactor: 1.0,        // multiplicador do typingMs vindo do servidor
    jitter: 0.12,             // variação aleatória ±12%
    betweenMsgs: [200, 400],  // pausa entre balões seguidos
  };
  const IDLE_MS = 75000;
  const REQUEST_TIMEOUT = 15000;
  const RETRIES = 2;

  const $ = (id) => document.getElementById(id);
  const chat = $('chat');
  const form = $('composer');
  const input = $('input');
  const sendBtn = $('send');
  const state = $('state');
  const offline = $('offline');
  const sheet = $('sheet');
  const sheetBackdrop = $('sheetBackdrop');
  const sheetTitle = $('sheetTitle');
  const sheetBody = $('sheetBody');
  const chips = [...document.querySelectorAll('.chip')];

  const STATE_IDLE = 'Coprel Telecom · online';

  let convState = null; // conversa criptografada devolvida pela API (o servidor não guarda nada)
  let busy = false;
  let idleTimer = null;
  let lastUserTicks = null;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = ([a, b]) => a + Math.random() * (b - a);
  const jitter = (ms) => ms * PACE.typingFactor * (1 + (Math.random() * 2 - 1) * PACE.jitter);

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Formatação estilo WhatsApp: *negrito* e _itálico_
  function format(text) {
    return escapeHtml(text)
      .replace(/\*([^*\n]+)\*/g, '<b>$1</b>')
      .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s.,)!?])/g, '$1<i>$2</i>');
  }

  const now = () => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  function scrollDown() {
    requestAnimationFrame(() => { chat.scrollTop = chat.scrollHeight; });
  }

  function bubble(html, who) {
    const el = document.createElement('div');
    el.className = `msg ${who}`;
    const ticks = who === 'user' ? '<span class="ticks">✓✓</span>' : '';
    el.innerHTML = `${html}<span class="time">${now()}${ticks}</span>`;
    chat.appendChild(el);
    scrollDown();
    return el;
  }

  function setState(text, typing = false) {
    state.textContent = text;
    state.classList.toggle('typing-on', typing);
  }

  function setBusy(b) {
    busy = b;
    input.disabled = b;
    sendBtn.disabled = b;
    chips.forEach((c) => { c.disabled = b; });
    if (!b && matchMedia('(pointer: fine)').matches) input.focus();
  }

  // Desabilita o que era interativo antes da nova resposta do usuário (setas do carrossel continuam ativas).
  function lockInteractive(chosenEl) {
    chat.querySelectorAll('button:not(:disabled):not(.nav), input[type=checkbox]:not(:disabled)').forEach((b) => {
      b.disabled = true;
    });
    if (chosenEl) chosenEl.classList.add('chosen');
  }

  async function showTyping(ms) {
    const el = document.createElement('div');
    el.className = 'typing';
    el.innerHTML = '<img src="assets/coprelito.svg" alt=""><div class="dots"><span></span><span></span><span></span></div>';
    chat.appendChild(el);
    setState('Coprelito está digitando…', true);
    scrollDown();
    await sleep(jitter(ms));
    el.remove();
    setState(STATE_IDLE);
  }

  // ---------- renderização ----------

  function addButtons(buttons) {
    const box = document.createElement('div');
    box.className = 'actions';
    buttons.forEach((b) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.textContent = b.label;
      btn.addEventListener('click', () => send({ payload: b.id, label: b.label }, btn));
      box.appendChild(btn);
    });
    chat.appendChild(box);
  }

  function renderList(msg) {
    bubble(format(msg.text), 'bot');
    const box = document.createElement('div');
    box.className = 'actions';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.textContent = `☰  ${msg.button}`;
    btn.addEventListener('click', () => openSheet(msg, btn));
    box.appendChild(btn);
    chat.appendChild(box);
  }

  function openSheet(msg, trigger) {
    sheetTitle.textContent = msg.button;
    sheetBody.innerHTML = '';
    msg.sections.forEach((sec) => {
      if (sec.title) {
        const h = document.createElement('div');
        h.className = 'sheet-section';
        h.textContent = sec.title;
        sheetBody.appendChild(h);
      }
      sec.rows.forEach((row) => {
        const r = document.createElement('button');
        r.type = 'button';
        r.className = 'sheet-row';
        r.innerHTML = `<div class="t">${escapeHtml(row.title)}</div>${row.description ? `<div class="d">${escapeHtml(row.description)}</div>` : ''}`;
        r.addEventListener('click', () => {
          closeSheet();
          send({ payload: row.id, label: row.title }, trigger);
        });
        sheetBody.appendChild(r);
      });
    });
    sheet.hidden = false;
    sheetBackdrop.hidden = false;
  }

  function closeSheet() {
    sheet.hidden = true;
    sheetBackdrop.hidden = true;
  }

  function renderMulti(msg) {
    bubble(format(msg.text), 'bot');
    const box = document.createElement('div');
    box.className = 'actions';
    const wrap = document.createElement('div');
    wrap.className = 'multi';
    msg.options.forEach((o) => {
      const lab = document.createElement('label');
      lab.innerHTML = `<input type="checkbox" value="${escapeHtml(o.id)}"><span>${escapeHtml(o.label)}</span>`;
      wrap.appendChild(lab);
    });
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'btn primary';
    ok.textContent = msg.confirmLabel || 'Confirmar';
    ok.addEventListener('click', () => {
      const checked = [...wrap.querySelectorAll('input:checked')];
      const ids = checked.map((c) => c.value);
      const labels = checked.map((c) => c.nextElementSibling.textContent);
      send({ payload: `multi:${ids.join(',')}`, label: labels.length ? labels.join('\n') : 'Nenhum' }, ok);
    });
    box.appendChild(wrap);
    box.appendChild(ok);
    chat.appendChild(box);
  }

  // Carrossel: setas, arrastar com o mouse, toque e indicador de posição.
  function renderCards(msg) {
    const carousel = document.createElement('div');
    carousel.className = 'carousel';
    const track = document.createElement('div');
    track.className = 'cards';

    msg.cards.forEach((c) => {
      const card = document.createElement('div');
      card.className = `card${c.badge ? ' featured' : ''}`;
      card.innerHTML = `
        ${c.badge ? `<span class="badge">${escapeHtml(c.badge)}</span>` : ''}
        <h4>${escapeHtml(c.title)}</h4>
        <div class="speed">${escapeHtml(c.subtitle)} ${c.subtitleNote ? `<small>${escapeHtml(c.subtitleNote)}</small>` : ''}</div>
        <ul>${c.features.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul>
        <div class="price">${escapeHtml(c.price)} <small>${escapeHtml(c.priceSuffix || '')}</small></div>`;
      if (c.button) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn primary';
        btn.textContent = c.button;
        btn.addEventListener('click', (e) => {
          if (track.dataset.moved === '1') { e.preventDefault(); return; }
          send({ payload: c.id, label: c.title }, btn);
        });
        card.appendChild(btn);
      }
      track.appendChild(card);
    });

    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'nav prev';
    prev.setAttribute('aria-label', 'Plano anterior');
    prev.textContent = '‹';
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'nav next';
    next.setAttribute('aria-label', 'Próximo plano');
    next.textContent = '›';

    const step = () => (track.querySelector('.card')?.offsetWidth || 240) + 12;
    prev.addEventListener('click', () => track.scrollBy({ left: -step(), behavior: 'smooth' }));
    next.addEventListener('click', () => track.scrollBy({ left: step(), behavior: 'smooth' }));

    const dots = document.createElement('div');
    dots.className = 'dots-row';
    msg.cards.forEach(() => dots.appendChild(document.createElement('i')));

    function update() {
      const max = track.scrollWidth - track.clientWidth - 2;
      prev.classList.toggle('off', track.scrollLeft <= 16);
      next.classList.toggle('off', track.scrollLeft >= max);
      const idx = Math.min(msg.cards.length - 1, Math.round(track.scrollLeft / step()));
      [...dots.children].forEach((d, i) => d.classList.toggle('on', i === idx));
    }
    track.addEventListener('scroll', update, { passive: true });

    // arrastar com o mouse
    let startX = 0;
    let startScroll = 0;
    let dragging = false;
    track.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      dragging = true;
      track.dataset.moved = '0';
      startX = e.clientX;
      startScroll = track.scrollLeft;
    });
    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      if (Math.abs(dx) > 5) {
        track.dataset.moved = '1';
        track.classList.add('dragging');
      }
      track.scrollLeft = startScroll - dx;
    });
    window.addEventListener('pointerup', () => {
      if (!dragging) return;
      dragging = false;
      track.classList.remove('dragging');
      setTimeout(() => { track.dataset.moved = '0'; }, 50);
    });
    // roda do mouse com Shift ou trackpad horizontal
    track.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
        track.scrollLeft += e.shiftKey ? e.deltaY : e.deltaX;
        e.preventDefault();
      }
    }, { passive: false });

    carousel.appendChild(track);
    carousel.appendChild(prev);
    carousel.appendChild(next);
    chat.appendChild(carousel);
    chat.appendChild(dots);
    requestAnimationFrame(update);
    scrollDown();
  }

  async function renderStatus(msg) {
    const el = bubble(`<span class="status"><span class="spinner"></span><span>${format(msg.text)}</span> <span class="check">✓</span></span>`, 'bot');
    setState('Coprelito está consultando…', true);
    await sleep(msg.holdMs || 2500);
    el.querySelector('.status').classList.add('done');
    setState(STATE_IDLE);
  }

  async function play(messages) {
    for (const msg of messages) {
      await showTyping(msg.typingMs || 1000);
      if (msg.type === 'text') bubble(format(msg.text), 'bot');
      else if (msg.type === 'buttons') { bubble(format(msg.text), 'bot'); addButtons(msg.buttons); }
      else if (msg.type === 'list') renderList(msg);
      else if (msg.type === 'multi') renderMulti(msg);
      else if (msg.type === 'cards') renderCards(msg);
      else if (msg.type === 'status') await renderStatus(msg);
      scrollDown();
      await sleep(rand(PACE.betweenMsgs));
    }
  }

  function applyInputHint(hint) {
    input.placeholder = (hint && hint.placeholder) || 'Digite uma mensagem';
    input.inputMode = (hint && hint.inputMode) || 'text';
  }

  // ---------- rede (timeout + novas tentativas) ----------

  async function api(url, body) {
    let lastErr;
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      if (!navigator.onLine) await waitOnline();
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT);
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body || {}),
          signal: ctrl.signal,
        });
        if (res.status === 404) throw Object.assign(new Error('expirada'), { expired: true });
        if (res.status === 429) throw Object.assign(new Error('muitas'), { slow: true });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j = await res.json();
        if (j.state) convState = j.state;
        return j;
      } catch (e) {
        lastErr = e;
        if (e.expired || e.slow) throw e;
        await sleep(800 * (attempt + 1));
      } finally {
        clearTimeout(t);
      }
    }
    throw lastErr;
  }

  function waitOnline() {
    return new Promise((resolve) => {
      if (navigator.onLine) return resolve();
      window.addEventListener('online', () => resolve(), { once: true });
    });
  }

  function updateOnline() {
    offline.hidden = navigator.onLine;
  }
  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);

  function armIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(async () => {
      if (busy || !convState) return;
      try {
        const r = await api('/api/message', { state: convState, event: 'idle' });
        if (r.messages.length) {
          setBusy(true);
          await play(r.messages);
          setBusy(false);
        }
      } catch { /* silencioso */ }
    }, IDLE_MS);
  }

  // ---------- envio ----------

  async function send({ text, payload, label }, chosenEl) {
    if (busy) return;
    clearTimeout(idleTimer);
    lockInteractive(chosenEl);
    const el = bubble(escapeHtml(label || text).replace(/\n/g, '<br>'), 'user');
    lastUserTicks = el.querySelector('.ticks');
    setBusy(true);
    try {
      const req = api('/api/message', { state: convState, text, payload });
      await sleep(rand(PACE.readDelay));
      if (lastUserTicks) lastUserTicks.classList.add('read');
      const r = await req;
      await play(r.messages);
      applyInputHint(r.input);
    } catch (e) {
      if (e.expired) {
        await play([{ type: 'text', text: 'Sua sessão expirou por inatividade. Vamos começar de novo! 😊', typingMs: 1600 }]);
        setBusy(false);
        return start();
      }
      if (e.slow) {
        await play([{ type: 'text', text: 'Calma, estou anotando tudo! 😅 Me dá um segundinho e tenta de novo.', typingMs: 1500 }]);
      } else {
        await play([{ type: 'text', text: 'Ops, tive um probleminha de conexão. 🙏 Pode repetir, por favor?', typingMs: 1500 }]);
        const box = document.createElement('div');
        box.className = 'actions';
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'btn';
        retryBtn.textContent = '🔄 Tentar novamente';
        retryBtn.addEventListener('click', () => {
          if (busy) return;
          retryBtn.disabled = true;
          resend({ text, payload });
        });
        box.appendChild(retryBtn);
        chat.appendChild(box);
      }
    } finally {
      setBusy(false);
      armIdle();
    }
  }

  // reenvia sem duplicar o balão do usuário
  async function resend(msg) {
    setBusy(true);
    try {
      const r = await api('/api/message', { state: convState, text: msg.text, payload: msg.payload });
      await play(r.messages);
      applyInputHint(r.input);
    } catch {
      await play([{ type: 'text', text: 'Ainda sem conexão com o servidor. Tente novamente em instantes ou ligue 0800 039 0039.', typingMs: 1500 }]);
    } finally {
      setBusy(false);
      armIdle();
    }
  }

  function welcome() {
    const w = document.createElement('div');
    w.className = 'welcome';
    w.innerHTML = '<img src="assets/logo-coprel-telecom.svg" alt="Coprel Telecom"><small>Atendimento digital · as mensagens são protegidas</small>';
    chat.appendChild(w);
    const d = document.createElement('div');
    d.className = 'day';
    d.textContent = 'Hoje';
    chat.appendChild(d);
  }

  async function start() {
    clearTimeout(idleTimer);
    closeSheet();
    chat.innerHTML = '';
    welcome();
    setBusy(true);
    try {
      convState = null;
      const r = await api('/api/session');
      await sleep(700);
      await play(r.messages);
      applyInputHint(r.input);
    } catch {
      bubble('Não consegui conectar ao servidor do Coprelito. Tente recarregar a página em instantes ou ligue <b>0800 039 0039</b>.', 'bot');
    } finally {
      setBusy(false);
      armIdle();
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || busy) return;
    input.value = '';
    send({ text });
  });

  chips.forEach((c) => c.addEventListener('click', () => {
    if (!busy) send({ text: c.dataset.cmd, label: c.textContent });
  }));

  $('restart').addEventListener('click', () => {
    if (!busy) start();
  });
  $('sheetClose').addEventListener('click', closeSheet);
  sheetBackdrop.addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeSheet();
  });

  updateOnline();
  start();
})();
