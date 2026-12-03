/* BEHAVIOR // ALPHA - front-end logic (vanilla JS, no build step). */
'use strict';

const $ = (id) => document.getElementById(id);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
const pct = (x, digits = 1) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(digits)}%`;

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    ...options,
  });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (typeof body.detail === 'string') detail = body.detail;
      else if (Array.isArray(body.detail)) detail = body.detail.map((d) => d.msg).join('; ');
    } catch (_) { /* non-JSON error body */ }
    throw new Error(detail);
  }
  return res.json();
}

const C = { amber: '#fbbf24', cyber: '#22d3ee', up: '#34d399', down: '#f87171', violet: '#a78bfa', grid: '#18181b', text: '#71717a' };
if (window.Chart) {
  Chart.defaults.font.family = '"JetBrains Mono", ui-monospace, Consolas, monospace';
  Chart.defaults.font.size = 10;
  Chart.defaults.color = C.text;
}

/* ====================================================================== */
/*  TABS + HEADER                                                         */
/* ====================================================================== */
const VIEWS = ['sim', 'audit', 'cases', 'academy'];
let activeView = 'sim';

function showView(name) {
  activeView = name;
  VIEWS.forEach((v) => $(`view-${v}`).classList.toggle('hidden-view', v !== name));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === name));
  if (name === 'cases' && radarChart) radarChart.resize();
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showView(t.dataset.view)));

function tickClock() {
  $('clock').textContent = new Date().toLocaleTimeString('en-GB', { hour12: false });
}
setInterval(tickClock, 1000);
tickClock();

async function loadHealth() {
  const el = $('apiStatus');
  try {
    const h = await api('/api/health');
    el.textContent = h.api_key_configured ? `CLAUDE: ONLINE · ${h.model}` : 'CLAUDE: NO API KEY';
    el.style.borderColor = h.api_key_configured ? C.up : C.down;
    el.style.color = h.api_key_configured ? C.up : C.down;
  } catch (_) {
    el.textContent = 'SERVER OFFLINE';
    el.style.borderColor = C.down;
    el.style.color = C.down;
  }
}

/* ====================================================================== */
/*  1. MARKET + CROWD PSYCHOLOGY SIMULATOR                                */
/* ====================================================================== */
const SLIDERS = [
  { key: 'fomo', label: 'FOMO', color: C.up, hint: 'Buyers chase whatever has been rising.' },
  { key: 'loss_aversion', label: 'Loss aversion', color: C.amber, hint: 'Holders refuse small losses, then capitulate together.' },
  { key: 'herd_panic', label: 'Herd panic', color: C.down, hint: 'Selling spreads from trader to trader.' },
  { key: 'overconfidence', label: 'Overconfidence', color: C.cyber, hint: 'Valuation is ignored; "this time is different".' },
];

const BUILTIN_PRESETS = [
  { name: 'Efficient calm', fomo: 15, loss_aversion: 30, herd_panic: 15, overconfidence: 15 },
  { name: 'Balanced crowd', fomo: 45, loss_aversion: 50, herd_panic: 40, overconfidence: 40 },
  { name: 'Dot-com mania', fomo: 90, loss_aversion: 35, herd_panic: 55, overconfidence: 95 },
  { name: '2008 cascade', fomo: 45, loss_aversion: 85, herd_panic: 95, overconfidence: 65 },
  { name: 'Crypto frenzy', fomo: 100, loss_aversion: 25, herd_panic: 85, overconfidence: 95 },
];

const params = { fomo: 45, loss_aversion: 50, herd_panic: 40, overconfidence: 40 };
let customPresets = [];

const WINDOW = 260;       // ticks visible on the charts
const PEAK_LOOKBACK = 70; // ticks used for the "recent high" that drawdown is measured from
const TICK_MS = 80;

const sim = {};
function resetSim() {
  Object.assign(sim, {
    t: 0, price: 100, value: 100, trend: 0, fuel: 1, shock: 0, shockName: '',
    running: sim.running ?? true, speed: sim.speed ?? 1,
    regime: 'CALM', flashHold: 0, panicHold: 0, crashes: 0, lastCrashT: -1000, lastRet: 0,
    prices: [], values: [], buys: [], sells: [], rets: [], tape: [],
  });
  $('eventLog').innerHTML = '';
  logEvent('CALM', 'Simulation started at fair value.');
  for (let i = 0; i < 40; i += 1) stepSim(true); // warm up so the chart is not empty
}

/* Random source for the market model. The Academy swaps in a seeded generator so every
   attempt at a level sees exactly the same market. */
let rng = Math.random;
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function withSeed(seed, fn) {
  const saved = rng;
  rng = mulberry32(seed);
  try { return fn(); } finally { rng = saved; }
}
function newMarketState() {
  return {
    t: 0, price: 100, value: 100, trend: 0, fuel: 1, shock: 0, shockName: '',
    regime: 'CALM', flashHold: 0, panicHold: 0, crashes: 0, lastCrashT: -1000, lastRet: 0,
    prices: [], values: [], buys: [], sells: [], rets: [], tape: [],
  };
}

function gauss() {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const REGIMES = {
  'CALM': { color: C.text, note: 'Price is tracking fundamental value.' },
  'BUBBLE FORMING': { color: C.amber, note: 'Trend-chasers are pushing price above value.' },
  'MANIA': { color: C.up, note: 'Price is far above value and still accelerating.' },
  'PANIC': { color: C.down, note: 'Drawdown crossed the crowd’s pain threshold; selling is feeding on itself.' },
  'FLASH CRASH': { color: '#ff3b3b', note: 'A single violent drop.' },
  'DESPAIR': { color: C.violet, note: 'Price is well below value; sellers are exhausted.' },
  'RECOVERY': { color: C.cyber, note: 'Value buyers are lifting price back toward fair value.' },
};

/**
 * One tick of the behavioural market model. Each term is one crowd behaviour:
 *   fomoBuy  - trend-chasing demand, saturating, amplified by overconfidence
 *   pull     - value investors pushing price back to fundamentals (muted by overconfidence above value)
 *   panic    - capitulation once drawdown exceeds a pain threshold set by loss aversion, scaled by herding
 *   herdMom  - herd piling on to any down-trend
 *   minsky   - random "the music stops" shock, likelier the further price is above value
 */
function stepSim(silent = false) { return stepModel(sim, params, silent); }

/* The parameters named sim and params shadow the globals, so the same model can drive
   the live simulator and the Academy's pre-computed level paths. */
function stepModel(sim, params, silent = false) {
  const f = params.fomo / 100;
  const la = params.loss_aversion / 100;
  const h = params.herd_panic / 100;
  const oc = params.overconfidence / 100;

  sim.value *= Math.exp(0.0002 + 0.0015 * gauss());
  const logPrem = Math.log(sim.price / sim.value);
  const premium = sim.price / sim.value - 1;

  const fomoBuy = f * 0.009 * Math.tanh(Math.max(0, sim.trend) / 0.006) * (1 + 0.6 * oc);
  const pull = logPrem > 0 ? -0.012 * (1 - 0.8 * oc) * logPrem : -0.03 * logPrem;

  const recent = sim.prices.slice(-PEAK_LOOKBACK);
  const peak = Math.max(sim.price, ...recent);
  const dd = sim.price / peak - 1;
  const painThreshold = 0.10 - 0.07 * la;

  let intensity = 0;
  let panic = 0;
  if (-dd > painThreshold) {
    intensity = Math.tanh((-dd - painThreshold) / 0.08) * sim.fuel;
    panic = -h * 0.022 * intensity * (1 + 0.8 * la);
    sim.fuel = Math.max(0, sim.fuel - 0.035 * intensity * (0.5 + h));
  } else {
    sim.fuel = Math.min(1, sim.fuel + 0.006);
  }
  const herdMom = h * 0.007 * Math.tanh(Math.min(0, sim.trend) / 0.006);

  let noise = (0.006 + 0.004 * oc + 0.01 * intensity) * gauss();
  // Disposition effect: under small paper losses, loss-averse holders sit tight instead of selling.
  if (dd < 0 && -dd <= painThreshold && noise < 0) noise *= 1 - 0.45 * la;

  let minsky = 0;
  if (premium > 0.35 && rng() < 0.0015 + 0.012 * Math.pow(premium - 0.35, 1.2) * (0.4 + h)) {
    minsky = -(0.035 + 0.05 * rng()) * (0.6 + h);
  }

  const shock = sim.shock;
  const shockName = sim.shockName;
  sim.shock = 0;
  sim.shockName = '';

  const ret = clamp(fomoBuy + pull + panic + herdMom + noise + minsky + shock, -0.22, 0.18);
  sim.price *= Math.exp(ret);
  sim.trend = 0.85 * sim.trend + 0.15 * ret;
  sim.lastRet = ret;
  sim.t += 1;

  // ---- order flow: split each behavioural term into the side of the book it hits
  const base = 900 * (0.6 + 0.8 * rng());
  const buyForce = fomoBuy + Math.max(0, pull) + Math.max(0, noise) + Math.max(0, shock);
  const sellForce = -panic - herdMom - Math.min(0, pull) - Math.min(0, noise) - minsky - Math.min(0, shock);
  const buyVol = Math.round(base * (1 + 70 * buyForce));
  const sellVol = Math.round(base * (1 + 70 * sellForce));

  sim.prices.push(sim.price);
  sim.values.push(sim.value);
  sim.buys.push(buyVol);
  sim.sells.push(-sellVol);
  sim.rets.push(ret);
  for (const key of ['prices', 'values', 'buys', 'sells', 'rets']) {
    if (sim[key].length > WINDOW) sim[key].shift();
  }

  // ---- tape: attribute the dominant print to the behaviour that caused it
  const actors = [
    ['BUY', fomoBuy, 'RETAIL · FOMO'],
    ['BUY', Math.max(0, pull), 'VALUE FUND · BARGAIN'],
    ['BUY', Math.max(0, noise), 'MARKET MAKER'],
    ['BUY', Math.max(0, shock), 'NEWS · HYPE'],
    ['SELL', -panic, 'CAPITULATION'],
    ['SELL', -herdMom, 'HERD · EXIT'],
    ['SELL', -Math.min(0, pull), 'VALUE FUND · TRIM'],
    ['SELL', -Math.min(0, noise), 'MARKET MAKER'],
    ['SELL', -minsky, 'SMART MONEY · EXIT'],
    ['SELL', -Math.min(0, shock), 'NEWS · FORCED SELL'],
  ].sort((a, b) => b[1] - a[1]);
  const [side, force, who] = actors[0];
  sim.tape.unshift({ side, who, price: sim.price, size: Math.round(base * (0.3 + 60 * force)) });
  if (sim.tape.length > 11) sim.tape.pop();

  // ---- regime
  let regime;
  if (ret < -0.06) { regime = 'FLASH CRASH'; sim.flashHold = 14; }
  else if (sim.flashHold > 0) { sim.flashHold -= 1; regime = 'FLASH CRASH'; }
  else if (intensity > 0.35 && ret < 0.01) { regime = 'PANIC'; sim.panicHold = 6; }
  else if (sim.panicHold > 0 && intensity > 0.15) { sim.panicHold -= 1; regime = 'PANIC'; }
  else if (premium > 0.5 && sim.trend > 0.001) regime = 'MANIA';
  else if (premium > 0.18 && sim.trend > 0) regime = 'BUBBLE FORMING';
  else if (premium < -0.2) regime = sim.trend > 0.002 ? 'RECOVERY' : 'DESPAIR';
  else if (premium < 0.18 && premium > -0.2) regime = 'CALM';
  else regime = sim.regime;

  if (regime !== sim.regime) {
    // Count one crash per episode, not one per flicker between PANIC and FLASH CRASH.
    if ((regime === 'FLASH CRASH' || regime === 'PANIC') && sim.t - sim.lastCrashT > 80) sim.crashes += 1;
    if (regime === 'FLASH CRASH' || regime === 'PANIC') sim.lastCrashT = sim.t;
    sim.regime = regime;
    if (!silent) {
      const detail = regime === 'FLASH CRASH'
        ? `${pct(ret)} in one tick${shockName ? ` · ${shockName}` : minsky ? ' · the music stopped' : ''}`
        : REGIMES[regime].note;
      logEvent(regime, detail);
    }
  } else if (!silent && shockName) {
    logEvent(regime, `${shockName} (${pct(shock, 0)})`);
  }

  sim.metrics = { premium, dd, intensity, painThreshold };
}

function logEvent(regime, text) {
  const row = document.createElement('div');
  row.innerHTML = `<span class="text-zinc-600">t${String(sim.t || 0).padStart(4, '0')}</span> `
    + `<span style="color:${REGIMES[regime].color}" class="font-bold">${esc(regime)}</span> `
    + `<span class="text-zinc-400">${esc(text)}</span>`;
  const log = $('eventLog');
  log.prepend(row);
  while (log.children.length > 40) log.lastChild.remove();
}

let priceChart;
let flowChart;

function buildSimCharts() {
  const labels = () => sim.prices.map((_, i) => i);
  const common = {
    animation: false, responsive: true, maintainAspectRatio: false,
    plugins: { legend: { display: false }, tooltip: { enabled: false } },
    interaction: { mode: 'index', intersect: false },
  };
  const pctx = $('priceChart').getContext('2d');
  const fill = pctx.createLinearGradient(0, 0, 0, 300);
  fill.addColorStop(0, 'rgba(251,191,36,.22)');
  fill.addColorStop(1, 'rgba(251,191,36,0)');
  priceChart = new Chart(pctx, {
    type: 'line',
    data: {
      labels: labels(),
      datasets: [
        { data: sim.prices, borderColor: C.amber, backgroundColor: fill, fill: true, borderWidth: 1.6, pointRadius: 0, tension: 0.15 },
        { data: sim.values, borderColor: C.cyber, borderDash: [5, 4], borderWidth: 1.2, pointRadius: 0, tension: 0.15 },
      ],
    },
    options: {
      ...common,
      scales: {
        x: { display: false },
        y: { position: 'right', grid: { color: C.grid }, border: { display: false }, ticks: { maxTicksLimit: 6 } },
      },
    },
  });
  flowChart = new Chart($('flowChart').getContext('2d'), {
    type: 'bar',
    data: {
      labels: labels(),
      datasets: [
        { data: sim.buys, backgroundColor: 'rgba(52,211,153,.75)', barPercentage: 1, categoryPercentage: 1 },
        { data: sim.sells, backgroundColor: 'rgba(248,113,113,.75)', barPercentage: 1, categoryPercentage: 1 },
      ],
    },
    options: {
      ...common,
      scales: {
        x: { display: false, stacked: true },
        y: { stacked: true, position: 'right', grid: { color: C.grid }, border: { display: false }, ticks: { maxTicksLimit: 4, callback: (v) => `${Math.abs(v / 1000).toFixed(0)}k` } },
      },
    },
  });
}

function renderSim() {
  const { premium, dd, intensity } = sim.metrics;
  const labels = sim.prices.map((_, i) => i);
  priceChart.data.labels = labels;
  flowChart.data.labels = labels;
  priceChart.update('none');
  flowChart.update('none');

  $('px').textContent = sim.price.toFixed(2);
  const chg = $('pxChg');
  chg.textContent = pct(sim.lastRet, 2);
  chg.style.color = sim.lastRet >= 0 ? C.up : C.down;

  const r = REGIMES[sim.regime];
  const badge = $('regime');
  badge.textContent = sim.regime;
  badge.style.color = r.color;
  badge.style.borderColor = r.color;
  badge.style.boxShadow = `0 0 14px ${r.color}55`;
  badge.classList.toggle('pulse', sim.regime === 'PANIC' || sim.regime === 'FLASH CRASH' || sim.regime === 'MANIA');

  const fg = clamp(Math.round(50 + 38 * Math.tanh(sim.trend / 0.005) + 18 * Math.tanh(premium) - 55 * intensity), 0, 100);
  $('fgVal').textContent = `${fg} · ${fg > 75 ? 'EXTREME GREED' : fg > 58 ? 'GREED' : fg < 25 ? 'EXTREME FEAR' : fg < 42 ? 'FEAR' : 'NEUTRAL'}`;
  $('fgDot').style.left = `calc(${fg}% - 2px)`;

  const prem = $('mPrem');
  prem.textContent = pct(premium, 0);
  prem.style.color = premium > 0.35 ? C.amber : premium < -0.2 ? C.violet : '#e4e4e7';
  const mdd = $('mDD');
  mdd.textContent = pct(dd, 1);
  mdd.style.color = dd < -0.1 ? C.down : '#e4e4e7';
  const rets = sim.rets.slice(-30);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const vol = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length);
  $('mVol').textContent = `${(vol * 100).toFixed(2)}%`;
  $('mCrash').textContent = sim.crashes;

  const nb = sim.buys[sim.buys.length - 1];
  const ns = -sim.sells[sim.sells.length - 1];
  const net = (nb - ns) / (nb + ns);
  $('flowNet').innerHTML = `imbalance <span style="color:${net >= 0 ? C.up : C.down}">${pct(net, 0)}</span>`;

  $('tape').innerHTML = sim.tape.map((p) => (
    `<div class="tape-row"><span style="color:${p.side === 'BUY' ? C.up : C.down}" class="font-bold">${p.side}</span>`
    + `<span class="tabular-nums text-zinc-300">${p.price.toFixed(2)}</span>`
    + `<span class="text-zinc-500 overflow-hidden text-ellipsis">${p.who}</span>`
    + `<span class="tabular-nums text-zinc-400">${p.size.toLocaleString()}</span></div>`
  )).join('');
}

function explainMix() {
  const f = params.fomo;
  const la = params.loss_aversion;
  const h = params.herd_panic;
  const oc = params.overconfidence;
  const parts = [];
  parts.push(f >= 60
    ? '<b class="text-up">FOMO is past the tipping point:</b> any random up-move attracts buyers, which creates the next up-move. Expect a bubble to ignite on its own.'
    : f >= 35 ? '<b class="text-up">FOMO is moderate:</b> rallies get extended, but usually fade before detaching from value.'
      : '<b class="text-up">FOMO is low:</b> rising prices do not attract chasers, so trends die quickly.');
  parts.push(oc >= 60
    ? '<b class="text-cyber">Overconfidence is high:</b> value investors stop leaning against the rally, so price can run far above the dashed line.'
    : '<b class="text-cyber">Overconfidence is contained:</b> stretched prices are sold back toward fundamental value.');
  parts.push(`<b class="text-amber">Loss aversion</b> sets the pain threshold at a ${(10 - 7 * la / 100).toFixed(1)}% drawdown: below it holders sit tight`
    + `${la >= 60 ? ', which makes dips look safe, until everyone capitulates at the same moment.' : '; above it they sell.'}`);
  parts.push(h >= 60
    ? '<b class="text-down">Herd panic is high:</b> once selling starts it spreads. Crashes will be fast and overshoot below value.'
    : h >= 30 ? '<b class="text-down">Herd panic is moderate:</b> declines accelerate but burn out.'
      : '<b class="text-down">Herd panic is low:</b> dips get bought; even a popped bubble tends to re-inflate.');
  $('simExplain').innerHTML = `<div class="label mb-2">What this crowd will do</div>${parts.join(' ')}`;
}

function setParams(p) {
  SLIDERS.forEach(({ key }) => {
    params[key] = clamp(Math.round(Number(p[key]) || 0), 0, 100);
    $(`s-${key}`).value = params[key];
    $(`v-${key}`).textContent = params[key];
  });
  explainMix();
}

function buildSliders() {
  $('sliders').innerHTML = SLIDERS.map((s) => `
    <div>
      <div class="flex justify-between items-baseline">
        <span class="text-xs font-bold" style="color:${s.color}">${s.label}</span>
        <span id="v-${s.key}" class="text-xs tabular-nums text-zinc-300">${params[s.key]}</span>
      </div>
      <input id="s-${s.key}" type="range" min="0" max="100" value="${params[s.key]}" style="--c:${s.color}" class="mt-2" aria-label="${s.label}" />
      <div class="text-[10px] text-zinc-600 mt-1">${s.hint}</div>
    </div>`).join('');
  SLIDERS.forEach(({ key }) => {
    $(`s-${key}`).addEventListener('input', (e) => {
      params[key] = Number(e.target.value);
      $(`v-${key}`).textContent = params[key];
      $('presetSelect').value = '';
      explainMix();
    });
  });
}

function renderPresets() {
  const opt = (value, name) => `<option value="${esc(value)}">${esc(name)}</option>`;
  $('presetSelect').innerHTML = opt('', 'Load a preset…')
    + `<optgroup label="Built-in">${BUILTIN_PRESETS.map((p, i) => opt(`b:${i}`, p.name)).join('')}</optgroup>`
    + (customPresets.length ? `<optgroup label="Saved">${customPresets.map((p) => opt(`c:${p.id}`, p.name)).join('')}</optgroup>` : '');
  $('customPresets').innerHTML = customPresets.map((p) => (
    `<span class="chip flex items-center gap-2">${esc(p.name)}`
    + `<button data-del="${p.id}" class="text-zinc-500 hover:text-down" title="Delete preset" aria-label="Delete preset ${esc(p.name)}">×</button></span>`
  )).join('');
}

async function loadPresets() {
  try {
    customPresets = await api('/api/presets');
  } catch (err) {
    $('presetMsg').textContent = `Could not load saved presets: ${err.message}`;
  }
  renderPresets();
}

function bindSimControls() {
  $('presetSelect').addEventListener('change', (e) => {
    const [kind, id] = e.target.value.split(':');
    const preset = kind === 'b' ? BUILTIN_PRESETS[Number(id)] : customPresets.find((p) => String(p.id) === id);
    if (preset) {
      setParams(preset);
      e.target.value = `${kind}:${id}`;
      logEvent(sim.regime, `Crowd profile set to "${preset.name}"`);
    }
  });
  $('presetSave').addEventListener('click', async () => {
    const name = $('presetName').value.trim();
    const msg = $('presetMsg');
    if (!name) { msg.textContent = 'Give the preset a name first.'; return; }
    try {
      const saved = await api('/api/presets', { method: 'POST', body: JSON.stringify({ name, ...params }) });
      $('presetName').value = '';
      msg.textContent = `Saved "${saved.name}".`;
      await loadPresets();
      $('presetSelect').value = `c:${saved.id}`;
    } catch (err) {
      msg.textContent = `Save failed: ${err.message}`;
    }
  });
  $('customPresets').addEventListener('click', async (e) => {
    const id = e.target.dataset.del;
    if (!id) return;
    try {
      await api(`/api/presets/${id}`, { method: 'DELETE' });
      await loadPresets();
    } catch (err) {
      $('presetMsg').textContent = `Delete failed: ${err.message}`;
    }
  });
  $('simToggle').addEventListener('click', () => {
    sim.running = !sim.running;
    $('simToggle').textContent = sim.running ? 'PAUSE' : 'PLAY';
  });
  $('simReset').addEventListener('click', () => {
    resetSim();
    priceChart.data.datasets[0].data = sim.prices;
    priceChart.data.datasets[1].data = sim.values;
    flowChart.data.datasets[0].data = sim.buys;
    flowChart.data.datasets[1].data = sim.sells;
    renderSim();
  });
  const speedButtons = document.querySelectorAll('.speed');
  const markSpeed = () => speedButtons.forEach((b) => {
    const on = Number(b.dataset.speed) === sim.speed;
    b.style.borderColor = on ? C.amber : '';
    b.style.color = on ? C.amber : '';
  });
  speedButtons.forEach((b) => b.addEventListener('click', () => { sim.speed = Number(b.dataset.speed); markSpeed(); }));
  markSpeed();
  document.querySelectorAll('.shock').forEach((b) => b.addEventListener('click', () => {
    sim.shock += Number(b.dataset.shock);
    sim.shockName = b.dataset.name;
    if (!sim.running) { stepSim(); renderSim(); }
  }));
}

function simLoop() {
  if (sim.running && activeView === 'sim' && !document.hidden) {
    for (let i = 0; i < sim.speed; i += 1) stepSim();
    renderSim();
  }
}

/* ====================================================================== */
/*  2. DECISION AUDIT ENGINE                                              */
/* ====================================================================== */
const AGENTS = [
  { key: 'prospect', name: 'Prospect Theory Analyst', role: 'Reference point, gain vs loss framing' },
  { key: 'biases', name: 'Bias Detective', role: 'Sunk cost, confirmation, recency and more' },
  { key: 'arbiter', name: 'Risk Arbiter', role: 'Weighs both reports into a score' },
];
const STAGE_STYLE = {
  idle: { color: '#52525b', text: 'STANDBY' },
  running: { color: C.amber, text: 'ANALYSING' },
  done: { color: C.up, text: 'COMPLETE' },
  error: { color: C.down, text: 'STOPPED' },
};
const VERDICTS = {
  SOUND_PROCESS: { label: 'SOUND PROCESS', color: C.up },
  NEEDS_GUARDRAILS: { label: 'NEEDS GUARDRAILS', color: C.amber },
  EMOTION_DRIVEN: { label: 'EMOTION DRIVEN', color: '#fb923c' },
  RED_FLAG: { label: 'RED FLAG', color: C.down },
};
const SEVERITY = { low: C.cyber, medium: C.amber, high: C.down };
const EXAMPLE = {
  title: 'Averaging down on a falling tech stock',
  decision: 'I bought shares in a software company at $180 eighteen months ago after a friend who works in tech said it was the next big platform. It is now at $95. I have already put in $22,000 and I am thinking of putting in another $15,000 from my emergency fund to lower my average cost, because if it just gets back to $140 I will be at break-even. Every analyst video I watch says the sell-off is overdone, and the last two times it dropped it bounced within a few weeks. I cannot sell now and lock in a loss this big. My partner thinks I should stop, but she does not follow the market.',
  stake: '$15,000 from emergency fund',
  horizon: '6-12 months',
  confidence: 80,
};

let auditBusy = false;

function renderPipeline(states = {}) {
  $('pipeline').innerHTML = AGENTS.map((a, i) => {
    const s = STAGE_STYLE[states[a.key] || 'idle'];
    return `<div class="border rounded p-3" style="border-color:${s.color}55">
      <div class="flex justify-between items-center">
        <span class="label">Agent 0${i + 1}</span>
        <span class="text-[10px] font-bold tracking-widest ${states[a.key] === 'running' ? 'pulse' : ''}" style="color:${s.color}">${s.text}</span>
      </div>
      <div class="text-sm text-zinc-100 mt-1">${a.name}</div>
      <div class="text-[11px] text-zinc-500">${a.role}</div>
    </div>`;
  }).join('');
}

function scoreBar(label, value, color, hint) {
  return `<div>
    <div class="flex justify-between items-baseline"><span class="label">${label}</span>
      <span class="text-2xl font-bold tabular-nums" style="color:${color}">${value}<span class="text-xs text-zinc-600"> / 100</span></span></div>
    <div class="h-2 bg-zinc-800 rounded mt-2 overflow-hidden"><div class="h-full rounded" style="width:${value}%;background:${color};box-shadow:0 0 12px ${color}"></div></div>
    <div class="text-[11px] text-zinc-500 mt-1">${hint}</div>
  </div>`;
}

const list = (items, marker, color) => (items && items.length
  ? `<ul class="space-y-2">${items.map((x) => `<li class="flex gap-2 text-sm text-zinc-300 leading-relaxed"><span style="color:${color}" class="shrink-0">${marker}</span><span>${esc(x)}</span></li>`).join('')}</ul>`
  : '<div class="text-sm text-zinc-600">None identified.</div>');

function renderAudit(audit) {
  const { prospect, biases, verdict } = audit.result;
  const v = VERDICTS[verdict.verdict_label] || VERDICTS.NEEDS_GUARDRAILS;
  const gap = verdict.rationality_score - verdict.emotion_score;
  const gapText = gap >= 20 ? 'Reason is leading emotion.' : gap <= -20 ? 'Emotion is leading reason.' : 'Reason and emotion are evenly matched.';
  const framing = { gain: 'GAIN FRAME', loss: 'LOSS FRAME', mixed: 'MIXED FRAME' }[prospect.framing] || 'MIXED FRAME';
  const posture = { risk_seeking: 'RISK-SEEKING', risk_averse: 'RISK-AVERSE', balanced: 'BALANCED' }[prospect.risk_posture] || 'BALANCED';
  const ctx = audit.context || {};
  const meta = [ctx.stake && `At stake: ${ctx.stake}`, ctx.horizon && `Horizon: ${ctx.horizon}`,
    ctx.confidence != null && `Self-rated confidence: ${ctx.confidence}%`].filter(Boolean).join(' · ');

  $('auditResult').innerHTML = `
    <div class="panel p-5" style="border-color:${v.color}66">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="label">Audit #${audit.id} · ${esc(new Date(audit.created_at).toLocaleString())}</div>
          <h2 class="text-lg text-zinc-50 font-bold mt-1 break-words">${esc(audit.title)}</h2>
          ${meta ? `<div class="text-[11px] text-zinc-500 mt-1">${esc(meta)}</div>` : ''}
        </div>
        <span class="px-3 py-1 rounded border text-xs font-bold tracking-widest" style="color:${v.color};border-color:${v.color};box-shadow:0 0 14px ${v.color}44">${v.label}</span>
      </div>
      <p class="text-base text-zinc-100 mt-4 leading-relaxed">${esc(verdict.headline)}</p>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-6 mt-5">
        ${scoreBar('Rationality', verdict.rationality_score, C.cyber, 'Evidence, probabilities, sized risk, a plan for being wrong.')}
        ${scoreBar('Emotion risk', verdict.emotion_score, C.down, 'Fear, greed, regret, ego, social pressure.')}
      </div>
      <div class="text-xs mt-4" style="color:${v.color}">${gapText}</div>
      <p class="text-sm text-zinc-400 mt-2 leading-relaxed">${esc(verdict.reasoning)}</p>
    </div>

    <div class="panel p-5">
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div class="label">Agent 01 · Prospect theory lens</div>
        <div class="flex gap-2 text-[10px] font-bold tracking-widest">
          <span class="px-2 py-1 rounded border border-amber text-amber">${framing}</span>
          <span class="px-2 py-1 rounded border border-cyber text-cyber">${posture}</span>
        </div>
      </div>
      <p class="text-sm text-zinc-200 leading-relaxed">${esc(prospect.summary)}</p>
      <div class="mt-4">
        <div class="flex justify-between"><span class="label">Loss-aversion pull on this decision</span><span class="text-xs tabular-nums text-amber">${prospect.loss_aversion_intensity} / 100</span></div>
        <div class="h-1.5 bg-zinc-800 rounded mt-2"><div class="h-full rounded bg-amber" style="width:${prospect.loss_aversion_intensity}%"></div></div>
      </div>
      <dl class="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4 text-sm">
        ${[['Reference point', prospect.reference_point], ['Loss aversion', prospect.loss_aversion_reading],
    ['Probability distortion', prospect.probability_distortion], ['Certainty effect', prospect.certainty_effect]]
    .map(([k, val]) => `<div><dt class="label mb-1">${k}</dt><dd class="text-zinc-300 leading-relaxed">${esc(val)}</dd></div>`).join('')}
      </dl>
    </div>

    <div class="panel p-5">
      <div class="label mb-3">Agent 02 · Cognitive traps detected (${biases.biases.length})</div>
      <div class="space-y-3">
        ${biases.biases.length ? biases.biases.map((b) => `
          <div class="border border-edge rounded p-3" style="border-left:3px solid ${SEVERITY[b.severity] || C.amber}">
            <div class="flex justify-between items-center gap-2">
              <span class="text-sm font-bold text-zinc-100">${esc(b.name)}</span>
              <span class="text-[10px] font-bold tracking-widest" style="color:${SEVERITY[b.severity] || C.amber}">${esc(String(b.severity).toUpperCase())}</span>
            </div>
            <div class="text-sm text-zinc-400 mt-2 leading-relaxed"><span class="label">Evidence</span><br />${esc(b.evidence)}</div>
            <div class="text-sm text-zinc-300 mt-2 leading-relaxed">${esc(b.why_it_matters)}</div>
            <div class="text-sm text-cyber mt-2 leading-relaxed">Ask yourself: ${esc(b.counter_question)}</div>
          </div>`).join('') : '<div class="text-sm text-zinc-500">No clear cognitive traps were visible in the description.</div>'}
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-5 mt-5">
        <div><div class="label mb-2">Blind spots</div>${list(biases.blind_spots, '?', C.amber)}</div>
        <div><div class="label mb-2">What you are doing well</div>${list(biases.sound_reasoning, '+', C.up)}</div>
      </div>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <div class="panel p-5"><div class="label mb-3">Pre-mortem · how this fails</div>${list(verdict.pre_mortem, '✕', C.down)}</div>
      <div class="panel p-5"><div class="label mb-3">Before you commit</div>${list(verdict.debiasing_actions, '→', C.cyber)}</div>
      <div class="panel p-5"><div class="label mb-3">Kill criteria · decide now</div>${list(verdict.kill_criteria, '■', C.amber)}</div>
    </div>

    <details class="panel p-4 text-sm"><summary class="label cursor-pointer">Your original description</summary>
      <p class="text-zinc-400 mt-3 whitespace-pre-wrap leading-relaxed">${esc(audit.decision)}</p></details>`;
}

function showAuditError(message) {
  const el = $('auditError');
  el.textContent = message || '';
  el.classList.toggle('hidden', !message);
}

async function loadAuditHistory() {
  const box = $('auditHistory');
  try {
    const audits = await api('/api/audits');
    box.innerHTML = audits.length ? audits.map((a) => {
      const v = VERDICTS[a.verdict_label] || VERDICTS.NEEDS_GUARDRAILS;
      return `<div class="border border-edge rounded p-2 hover:border-zinc-500 cursor-pointer flex gap-2 items-start" data-open="${a.id}">
        <div class="min-w-0 flex-1">
          <div class="text-xs text-zinc-200 truncate">${esc(a.title)}</div>
          <div class="text-[10px] mt-1"><span style="color:${v.color}">${v.label}</span>
            <span class="text-zinc-500"> · R ${a.rationality} / E ${a.emotion}</span></div>
        </div>
        <button data-del="${a.id}" class="text-zinc-600 hover:text-down px-1" title="Delete audit" aria-label="Delete audit">×</button>
      </div>`;
    }).join('') : '<div class="text-xs text-zinc-600">No audits yet. Completed audits are stored locally in SQLite.</div>';
  } catch (err) {
    box.innerHTML = `<div class="text-xs text-down">Could not load history: ${esc(err.message)}</div>`;
  }
}

async function runAudit(event) {
  event.preventDefault();
  if (auditBusy) return;
  const decision = $('aDecision').value.trim();
  if (decision.length < 20) { showAuditError('Describe the decision in at least a couple of sentences (20+ characters).'); return; }

  auditBusy = true;
  const button = $('aSubmit');
  button.disabled = true;
  button.textContent = 'AGENTS WORKING…';
  showAuditError('');
  const states = {};
  renderPipeline(states);

  const fail = (message) => {
    AGENTS.forEach((a) => { if (states[a.key] === 'running') states[a.key] = 'error'; });
    renderPipeline(states);
    showAuditError(message);
  };

  try {
    const res = await fetch('/api/audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision,
        title: $('aTitle').value.trim() || null,
        stake: $('aStake').value.trim() || null,
        horizon: $('aHorizon').value.trim() || null,
        confidence: Number($('aConf').value),
      }),
    });
    if (!res.ok || !res.body) {
      let detail = `Server returned ${res.status}`;
      try {
        const body = await res.json();
        if (Array.isArray(body.detail)) detail = body.detail.map((d) => d.msg).join('; ');
        else if (body.detail) detail = String(body.detail);
      } catch (_) { /* ignore */ }
      throw new Error(detail);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;
    const handle = (line) => {
      if (!line.trim()) return;
      const ev = JSON.parse(line);
      if (ev.type === 'stage') { states[ev.agent] = ev.status; renderPipeline(states); }
      else if (ev.type === 'result') { finished = true; renderAudit(ev.audit); loadAuditHistory(); }
      else if (ev.type === 'error') { finished = true; fail(ev.message); }
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      lines.forEach(handle);
    }
    handle(buffer);
    if (!finished) fail('The connection closed before the audit finished. Try again.');
  } catch (err) {
    fail(`Audit failed: ${err.message}`);
  } finally {
    auditBusy = false;
    button.disabled = false;
    button.textContent = 'RUN 3-AGENT AUDIT';
  }
}

function bindAudit() {
  renderPipeline();
  $('auditForm').addEventListener('submit', runAudit);
  const count = () => { $('aCount').textContent = `${$('aDecision').value.length} / 6000`; };
  $('aDecision').addEventListener('input', count);
  $('aConf').addEventListener('input', (e) => { $('aConfVal').textContent = `${e.target.value}%`; });
  $('aExample').addEventListener('click', () => {
    $('aTitle').value = EXAMPLE.title;
    $('aDecision').value = EXAMPLE.decision;
    $('aStake').value = EXAMPLE.stake;
    $('aHorizon').value = EXAMPLE.horizon;
    $('aConf').value = EXAMPLE.confidence;
    $('aConfVal').textContent = `${EXAMPLE.confidence}%`;
    count();
  });
  $('auditHistory').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    const open = e.target.closest('[data-open]');
    try {
      if (del) {
        await api(`/api/audits/${del.dataset.del}`, { method: 'DELETE' });
        await loadAuditHistory();
      } else if (open) {
        showAuditError('');
        renderAudit(await api(`/api/audits/${open.dataset.open}`));
        renderPipeline({ prospect: 'done', biases: 'done', arbiter: 'done' });
      }
    } catch (err) {
      showAuditError(`Could not ${del ? 'delete' : 'open'} that audit: ${err.message}`);
    }
  });
}

/* ====================================================================== */
/*  3. HISTORICAL CASE-STUDY EXPLORER                                     */
/* ====================================================================== */
let caseData = null;
let radarChart = null;
let selectedCases = new Set();
let focusCase = null;

const hexA = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

function renderCaseChips() {
  $('caseChips').innerHTML = caseData.cases.map((c) => {
    const on = selectedCases.has(c.id);
    return `<button class="chip ${on ? 'on' : ''}" data-case="${c.id}" aria-pressed="${on}"
      style="border-color:${c.color};${on ? `background:${c.color}` : `color:${c.color}`}">${esc(c.name)} <span class="opacity-70">${esc(c.years)}</span></button>`;
  }).join('');
}

function renderRadar() {
  const shown = caseData.cases.filter((c) => selectedCases.has(c.id));
  const datasets = shown.map((c) => ({
    label: c.name,
    data: caseData.triggers.map((t) => c.triggers[t.key]),
    borderColor: c.color,
    backgroundColor: hexA(c.color, c.id === focusCase ? 0.22 : 0.06),
    borderWidth: c.id === focusCase ? 2.5 : 1.2,
    pointRadius: 2,
    pointBackgroundColor: c.color,
  }));
  if (!radarChart) {
    radarChart = new Chart($('radarChart').getContext('2d'), {
      type: 'radar',
      data: { labels: caseData.triggers.map((t) => t.label), datasets },
      options: {
        responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, color: '#a1a1aa' } } },
        scales: { r: { min: 0, max: 100, ticks: { display: false, stepSize: 25 }, grid: { color: '#27272a' }, angleLines: { color: '#27272a' }, pointLabels: { color: '#d4d4d8', font: { size: 11 } } } },
      },
    });
  } else {
    radarChart.data.datasets = datasets;
    radarChart.update();
  }
}

function renderHeatmap() {
  const head = `<tr><th class="text-left label font-normal p-2">Episode</th>${caseData.triggers.map((t) => `<th class="label font-normal p-2" title="${esc(t.desc)}">${esc(t.label)}</th>`).join('')}<th class="label font-normal p-2">Peak to trough</th></tr>`;
  const rows = caseData.cases.map((c) => `
    <tr data-case-row="${c.id}" class="cursor-pointer" style="${c.id === focusCase ? `outline:1px solid ${c.color}` : ''}">
      <td class="p-2 whitespace-nowrap" style="color:${c.color}">${esc(c.name)}</td>
      ${caseData.triggers.map((t) => {
    const val = c.triggers[t.key];
    return `<td class="p-2 text-center tabular-nums rounded" style="background:${hexA('#fbbf24', 0.05 + 0.6 * (val / 100) ** 2)};color:${val >= 80 ? '#09090b' : '#e4e4e7'};font-weight:${val >= 80 ? 700 : 400}">${val}</td>`;
  }).join('')}
      <td class="p-2 text-center tabular-nums text-down font-bold">-${c.drawdown_pct}%</td>
    </tr>`).join('');
  $('heatmap').innerHTML = head + rows;
  $('triggerLegend').innerHTML = caseData.triggers.map((t) => `<span class="text-zinc-400">${esc(t.label)}:</span> ${esc(t.desc)}`).join(' &nbsp;·&nbsp; ')
    + '<br /><span class="text-zinc-600">Scores are editorial judgements for comparison, not measured data.</span>';
}

function renderPhases() {
  const shown = caseData.cases.filter((c) => selectedCases.has(c.id));
  const cols = `150px repeat(${caseData.phases.length}, minmax(0, 1fr))`;
  const header = `<div class="grid gap-2 mb-2" style="grid-template-columns:${cols}"><div></div>${caseData.phases.map((p, i) => (
    `<div><div class="text-[10px] text-zinc-600">ACT ${i + 1}</div><div class="text-xs font-bold text-zinc-100">${esc(p.label)}</div><div class="text-[10px] text-zinc-500 leading-snug">${esc(p.desc)}</div></div>`
  )).join('')}</div>`;
  const rows = shown.map((c) => `<div class="grid gap-2 mb-2" style="grid-template-columns:${cols}">
      <div class="text-xs font-bold pt-2 cursor-pointer" data-case-row="${c.id}" style="color:${c.color}">${esc(c.name)}<div class="text-[10px] font-normal text-zinc-500">${esc(c.years)}</div></div>
      ${caseData.phases.map((p) => `<div class="text-[11px] leading-snug text-zinc-300 p-2 rounded border border-edge" style="border-top:2px solid ${c.color};background:${hexA(c.color, 0.04)}">${esc(c.phases[p.key])}</div>`).join('')}
    </div>`).join('');
  $('phaseGrid').innerHTML = header + (rows || '<div class="text-sm text-zinc-600 p-4">Select at least one episode above.</div>');
}

function renderCaseDetail() {
  const c = caseData.cases.find((x) => x.id === focusCase);
  if (!c) { $('caseDetail').innerHTML = ''; return; }
  const top = caseData.triggers.slice().sort((a, b) => c.triggers[b.key] - c.triggers[a.key]).slice(0, 3);
  $('caseDetail').innerHTML = `
    <div class="panel p-5" style="border-color:${hexA(c.color, 0.5)}">
      <div class="flex flex-wrap justify-between gap-4">
        <div class="min-w-0">
          <div class="label">Case file · ${esc(c.years)}</div>
          <h2 class="text-xl font-bold mt-1" style="color:${c.color}">${esc(c.name)}</h2>
          <div class="text-sm text-zinc-400">${esc(c.asset)}</div>
          <div class="text-sm text-zinc-200 mt-2">${esc(c.tagline)}</div>
        </div>
        <div class="text-right">
          <div class="text-4xl font-bold text-down tabular-nums">-${c.drawdown_pct}%</div>
          <div class="label">Peak to trough</div>
        </div>
      </div>
      <div class="mt-4 p-3 rounded border border-edge bg-obsidian">
        <div class="label mb-1">The story everyone believed</div>
        <div class="text-base text-zinc-100">“${esc(c.story)}”</div>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4 text-sm">
        <div><div class="label mb-1">The fall</div><div class="text-zinc-300 leading-relaxed">${esc(c.drawdown_note)}</div></div>
        <div><div class="label mb-1">Time to bottom</div><div class="text-zinc-300 leading-relaxed">${esc(c.time_to_bottom)}</div></div>
        <div><div class="label mb-1">Recovery</div><div class="text-zinc-300 leading-relaxed">${esc(c.recovery)}</div></div>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4 text-sm">
        <div><div class="label mb-1">Signature bias · ${esc(c.signature_bias)}</div>
          <div class="space-y-2 mt-2">${top.map((t) => `<div><div class="flex justify-between text-xs"><span class="text-zinc-300">${esc(t.label)}</span><span class="tabular-nums text-zinc-500">${c.triggers[t.key]}</span></div>
            <div class="h-1.5 bg-zinc-800 rounded mt-1"><div class="h-full rounded" style="width:${c.triggers[t.key]}%;background:${c.color}"></div></div></div>`).join('')}</div></div>
        <div><div class="label mb-1">The behavioural lesson</div><div class="text-zinc-200 leading-relaxed">${esc(c.lesson)}</div>
          <div class="label mt-3 mb-1">Caveat</div><div class="text-zinc-500 leading-relaxed">${esc(c.caveat)}</div></div>
      </div>
      <button id="caseToSim" class="btn btn-primary mt-5">REPLAY THIS CROWD IN THE SIMULATOR →</button>
    </div>`;
  $('caseToSim').addEventListener('click', () => {
    setParams(c.sim_profile);
    $('presetSelect').value = '';
    $('simReset').click();
    logEvent('CALM', `Crowd profile loaded from case file: ${c.name}`);
    showView('sim');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

function renderCases() {
  renderCaseChips();
  renderRadar();
  renderHeatmap();
  renderPhases();
  renderCaseDetail();
}

async function initCases() {
  try {
    caseData = await api('/api/cases');
  } catch (err) {
    $('caseChips').innerHTML = `<span class="text-sm text-down">Could not load case files: ${esc(err.message)}</span>`;
    return;
  }
  selectedCases = new Set(caseData.cases.map((c) => c.id));
  focusCase = 'dotcom';
  renderCases();

  $('caseChips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-case]');
    if (!btn) return;
    const id = btn.dataset.case;
    if (selectedCases.has(id)) {
      selectedCases.delete(id);
      if (focusCase === id) focusCase = [...selectedCases][0] || null;
    } else {
      selectedCases.add(id);
      focusCase = id;
    }
    renderCases();
  });
  const focus = (e) => {
    const row = e.target.closest('[data-case-row]');
    if (!row) return;
    focusCase = row.dataset.caseRow;
    selectedCases.add(focusCase);
    renderCases();
  };
  $('heatmap').addEventListener('click', focus);
  $('phaseGrid').addEventListener('click', focus);
}

/* ====================================================================== */
/*  BOOT                                                                  */
/* ====================================================================== */
function boot() {
  if (!window.Chart) {
    document.body.insertAdjacentHTML('afterbegin',
      '<div style="padding:12px;background:#7f1d1d;color:#fff;font-size:13px">Chart.js failed to load from the CDN. Check your internet connection and reload.</div>');
    return;
  }
  buildSliders();
  explainMix();
  resetSim();
  buildSimCharts();
  renderSim();
  bindSimControls();
  bindAudit();
  setInterval(simLoop, TICK_MS);

  loadHealth();
  loadPresets();
  loadAuditHistory();
  initCases();
}

boot();
