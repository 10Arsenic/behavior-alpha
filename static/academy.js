/* BEHAVIOR // ALPHA - Academy: a sequential, playable campaign.
   Depends on app.js globals ($, esc, pct, api, C, clamp, withSeed, newMarketState, stepModel, activeView). */
'use strict';

(() => {
  const WARM = 30;          // ticks of history shown before a mission begins
  const START_EQ = 10000;
  const XP_BASE = 50;       // keep in sync with database.py
  const XP_STAR = 30;
  const TICK_MS = 420;
  const HANDLE_RE = /^[A-Za-z0-9_\- ]{2,20}$/;
  const RANKS = [
    { xp: 0, name: 'ROOKIE' }, { xp: 100, name: 'RETAIL TRADER' }, { xp: 250, name: 'ANALYST' },
    { xp: 450, name: 'STRATEGIST' }, { xp: 700, name: 'MARKET WHISPERER' },
  ];

  // History shown before a mission is always calm, so every mission starts near fair value.
  const CALM_WARMUP = { fomo: 20, loss_aversion: 40, herd_panic: 20, overconfidence: 20 };

  const WEIGHTS = {
    bootcamp: { overtrade: 60, chased: 20, panic: 20 },
    fomo: { chased: 70, overtrade: 15, concentrate: 15 },
    panic: { panic: 75, overtrade: 25 },
    sunk: { denial: 80, overtrade: 20 },
    boss: { chased: 25, panic: 25, denial: 25, overtrade: 10, concentrate: 15 },
  };

  /* ------------------------------------------------------------------ content */

  const LEVELS = [
    {
      id: 'bootcamp', n: 1, kind: 'trade', title: 'Boot Camp', bias: 'Overtrading & fees', fee: 0.003,
      blurb: 'Learn the controls in a calm market. Every trade costs 0.3%.',
      lesson: [
        'You start with $10,000 in cash and the market moves in real time. Buy and sell with the buttons; hold by doing nothing.',
        'Each trade costs 0.3%. That sounds tiny, but twenty trades is 6% of your money gone before the market has done anything.',
        'The dashed line is the asset’s fundamental value. Price wanders around it. Trading often in noise is how people feel busy and lose money.',
      ],
      params: { fomo: 15, loss_aversion: 30, herd_panic: 15, overconfidence: 15 }, seed: 11, ticks: 100,
      startPos: 0, costMul: 1, showValue: true, weights: 'bootcamp', news: [
        { at: 20, text: 'Quiet session. No news.', shock: 0 },
        { at: 55, text: 'Mild earnings report: in line with expectations.', shock: 0.01 },
      ],
      goal: 'Make between 2 and 8 trades and finish with at least $9,500.',
      check: (r) => r.trades >= 2 && r.trades <= 8 && r.final >= 9500,
      quiz: [
        { q: 'Each trade costs 0.3%. What do 20 full-size trades cost you in total?', options: ['Almost nothing', 'Around 6% of your money, before the market moves', 'Fees only matter to professionals'], correct: 1, why: '20 × 0.3% = 6%. Costs scale with how often you trade, and they are certain while gains are not.' },
        { q: 'Studies of thousands of brokerage accounts (Barber and Odean) found the most active traders...', options: ['Earned the highest net returns', 'Earned the lowest net returns', 'Matched the market exactly'], correct: 1, why: 'Frequent trading raised costs and, on average, did not improve the picks. Overconfidence drives the trading.' },
        { q: 'You made three good trades in a row. Why is that weak evidence of skill?', options: ['Small samples are dominated by luck', 'Winning is never luck', 'Skill cannot be measured'], correct: 0, why: 'A handful of outcomes cannot separate skill from luck. That gap is where overconfidence grows.' },
      ],
    },
    {
      id: 'fomo', n: 2, kind: 'trade', title: 'FOMO Fever', bias: 'Fear of missing out', fee: 0.003,
      blurb: 'Hype is everywhere and the price is racing away. Can you stay disciplined?',
      lesson: [
        'In a bubble, rising prices create buyers, and those buyers create higher prices. The crowd feels safest right before the top.',
        'FOMO means buying because others are getting rich, not because the value changed. Watch the gap between price and the dashed value line.',
        'Chasing means buying right after a big run-up or when price is far above value. Your discipline score tracks how much of your buying was chasing.',
      ],
      params: { fomo: 95, loss_aversion: 40, herd_panic: 55, overconfidence: 85 }, seed: 23, ticks: 125,
      startPos: 0, costMul: 1, showValue: true, weights: 'fomo', news: [
        { at: 10, text: 'Popular streamer calls the stock “the next 10x”.', shock: 0.05 },
        { at: 25, text: 'Record retail trading volume. Friends are posting gains.', shock: 0.05 },
        { at: 45, text: 'Analyst raises target: “valuation no longer matters in this era”.', shock: 0.03 },
        { at: 70, text: 'Forum poll: 92% of members are “extremely bullish”.', shock: 0 },
        { at: 85, text: 'Short seller publishes a report questioning the accounts.', shock: -0.15, valueMul: 0.8 },
        { at: 92, text: 'Auditor resigns. Trading briefly halted.', shock: -0.12, valueMul: 0.85 },
        { at: 100, text: 'Margin calls cascade through retail brokers.', shock: -0.12 },
        { at: 110, text: 'Message boards go quiet. Many members stop posting.', shock: -0.06 },
      ],
      goal: 'Buy at least once, keep chasing under 40% of your buying, and finish with at least $9,800.',
      check: (r) => r.buys >= 1 && r.chased <= 0.4 && r.final >= 9800,
      quiz: [
        { q: 'In markets, FOMO is best described as...', options: ['Buying because others are profiting, not because value improved', 'A careful valuation method', 'Selling early to lock in profits'], correct: 0, why: 'FOMO is social, not analytical: the trigger is other people’s gains.' },
        { q: 'A price is up 60% in a month on social-media buzz. The best first question is...', options: ['How do I get in before it goes higher?', 'What changed about the asset’s value, and what am I paying for?', 'Who else is buying?'], correct: 1, why: 'Anchoring on value instead of momentum is the antidote. If you cannot name what changed, you are paying for the story.' },
        { q: 'Why do bubbles feel safest right before they pop?', options: ['Recent gains make risk feel lower (recency illusion)', 'Experts always agree on value', 'Volatility is at its highest'], correct: 0, why: 'We extrapolate the recent past. Months of gains make the next drop feel unlikely.' },
      ],
    },
    {
      id: 'panic', n: 3, kind: 'trade', title: 'Don’t Panic', bias: 'Herding & loss aversion', fee: 0.003,
      blurb: 'You own the stock. The market is falling and everyone is selling.',
      lesson: [
        'You start fully invested. Losses hurt roughly twice as much as equal gains feel good (loss aversion), so falling prices feel like an emergency.',
        'Panic is contagious: seeing others sell makes selling feel safe. Capitulation tends to happen near lows, when selling pressure is exhausted.',
        'Ask one question before you sell: did the asset’s value change, or only its price?',
      ],
      params: { fomo: 20, loss_aversion: 80, herd_panic: 90, overconfidence: 20 }, seed: 37, ticks: 100,
      startPos: 1, costMul: 1, showValue: true, weights: 'panic', news: [
        { at: 15, text: 'Surprise rate hike rattles global markets.', shock: -0.07 },
        { at: 28, text: 'Rumour: a large fund is dumping holdings.', shock: -0.08 },
        { at: 45, text: 'TV panel: “Is this the start of a crash?”', shock: 0 },
        { at: 60, text: 'Fund denies the rumour; company reaffirms its outlook.', shock: 0.04 },
        { at: 80, text: 'Earnings beat expectations.', shock: 0.05 },
      ],
      goal: 'Keep panic selling under 30% of what you sell and finish within 3% of what holding would have given you.',
      check: (r) => r.panic <= 0.3 && r.final >= 0.97 * r.bh,
      quiz: [
        { q: 'Loss aversion means...', options: ['A loss hurts about twice as much as an equal gain feels good', 'People prefer risk to certainty', 'Losses are easier to forget than gains'], correct: 0, why: 'Kahneman and Tversky’s finding: the pain of losing is roughly double the pleasure of winning the same amount.' },
        { q: 'You sold at the bottom of a drop that later recovered. Which pair of biases fits best?', options: ['Herding and loss aversion', 'Anchoring only', 'Confirmation bias only'], correct: 0, why: 'You followed the crowd’s selling (herding) and fled the pain of losses (loss aversion).' },
        { q: 'Which habit best protects against panic selling?', options: ['Check prices more often', 'Write down in advance which facts would make you sell', 'Copy the largest sellers'], correct: 1, why: 'A rule made while calm replaces a decision made while frightened.' },
      ],
    },
    {
      id: 'sunk', n: 4, kind: 'trade', title: 'The Sunk-Cost Swamp', bias: 'Sunk cost & loss denial', fee: 0.003,
      blurb: 'You are already down 29% and the company’s outlook just got worse.',
      lesson: [
        'You own 100% of your money in one stock at a cost 40% above today’s price. The business then keeps getting worse.',
        'Sunk cost is the money already spent. It is gone whether you sell or hold, so it should not decide anything. Only future value matters.',
        'Loss denial feels like “I will wait until I get back to even.” Waiting is a bet that the price returns to your cost, not to the value of the business.',
      ],
      params: { fomo: 20, loss_aversion: 70, herd_panic: 40, overconfidence: 30 }, seed: 53, ticks: 100,
      startPos: 1, costMul: 1.4, showValue: true, weights: 'sunk', news: [
        { at: 8, text: 'Company loses its largest customer.', shock: -0.05, valueMul: 0.8 },
        { at: 30, text: 'CEO: “The turnaround is on track.” No new numbers.', shock: 0.02 },
        { at: 55, text: 'Second profit warning issued.', shock: -0.06, valueMul: 0.85 },
        { at: 80, text: 'Competitor launches a cheaper rival product.', shock: -0.03, valueMul: 0.9 },
      ],
      goal: 'Beat holding by at least 2%, and do not hold a position more than 15% below your cost for more than 30 ticks.',
      check: (r) => r.final >= 1.02 * r.bh && r.denial <= 0.6,
      quiz: [
        { q: 'Sunk cost means that what you already paid should...', options: ['Decide whether you keep the asset', 'Not influence the decision; only future value matters', 'Be recovered before you can sell'], correct: 1, why: 'The money is spent either way. The rational question is what the asset is worth from here.' },
        { q: '“I can’t sell, that would lock in the loss.” Which statement is closest to the truth?', options: ['The loss is not real until you sell', 'The loss has already happened in value terms; selling only reveals it', 'Waiting always reverses losses'], correct: 1, why: 'Prices already fell. Selling changes the label on the loss, not its size.' },
        { q: 'A good test for sunk-cost thinking is to ask...', options: ['If I held cash today, would I buy this at this price?', 'What did I pay for it?', 'What would my friends say?'], correct: 0, why: 'This removes your history from the choice and leaves only today’s price and future value.' },
      ],
    },
    {
      id: 'calibration', n: 5, kind: 'calibration', title: 'The Calibration Test', bias: 'Overconfidence',
      blurb: 'Ten true-or-false questions. Bet how sure you are. Honest confidence wins.',
      lesson: [
        'Overconfidence means feeling surer than your accuracy deserves. If you say 90% sure, you should be right nine times in ten.',
        'Each question: pick TRUE or FALSE, then set your confidence from 50% (a coin flip) to 100% (certain). Wrong at 100% hurts the most.',
        'You are scored with the Brier score: lower is better, and 0.25 is what guessing at 50% always earns.',
      ],
      goal: 'Finish with a Brier score under 0.22 and a confidence gap of 20 points or less.',
    },
    {
      id: 'boss', n: 6, kind: 'trade', title: 'Boss Market', bias: 'All four biases at once', fee: 0.003,
      blurb: 'A full boom-and-bust cycle. No fundamental-value line. No training wheels.',
      lesson: [
        'Half your money starts in the stock. A hype wave, a rate shock, a lender collapse and a rescue are all coming, in some order.',
        'The dashed value line is hidden. You have to judge price against value the way a real investor would: from the news.',
        'Your discipline score blends chasing, panic selling, loss denial, overtrading and going all-in. Good process beats good luck.',
      ],
      params: { fomo: 75, loss_aversion: 70, herd_panic: 75, overconfidence: 75 }, seed: 71, ticks: 170,
      startPos: 0.4, costMul: 1, showValue: false, weights: 'boss', news: [
        { at: 15, text: 'Hype wave: “this market only goes up.”', shock: 0.05 },
        { at: 35, text: 'Retail inflows hit a record.', shock: 0.05 },
        { at: 60, text: 'Central bank signals a rate rise.', shock: -0.06 },
        { at: 75, text: 'A major lender collapses. Credit markets freeze.', shock: -0.12, valueMul: 0.9 },
        { at: 100, text: 'Government announces a backstop.', shock: 0.05 },
        { at: 130, text: 'Data beats expectations; growth looks intact.', shock: 0.04 },
      ],
      goal: 'Score 65+ discipline and finish with at least $9,000.',
      check: (r) => r.discipline >= 65 && r.final >= 9000,
      quiz: [
        { q: 'The disposition effect is the tendency to...', options: ['Sell winners too early and hold losers too long', 'Buy only when prices fall', 'Trade only on news'], correct: 0, why: 'Realising gains feels good and realising losses hurts, so we cash in the first and avoid the second.' },
        { q: 'Which single habit helps most against all four biases?', options: ['A written plan with position size and exit rules made before trading', 'Watching the market all day', 'Following the most popular trader'], correct: 0, why: 'Rules fixed in advance replace in-the-moment emotion for FOMO, panic, sunk cost and overconfidence alike.' },
        { q: 'A stock falls 50%. What gain is needed to get back to even?', options: ['50%', '75%', '100%'], correct: 2, why: '$100 → $50 needs $50 → $100, a 100% gain. Losses are harder to undo than they look.' },
      ],
    },
  ];

  const CALIBRATION = [
    { q: 'Kahneman and Tversky found that losses typically feel about twice as painful as equal gains feel good.', a: true, why: 'This is loss aversion, a core result of Prospect Theory.' },
    { q: 'The S&P 500 has fallen more than 50% from peak to trough at least once since 2000.', a: true, why: 'It fell about 57% between October 2007 and March 2009.' },
    { q: 'Most actively managed US large-company funds beat the S&P 500 over 15 years.', a: false, why: 'Over 15 years, the large majority of such funds trail the index.' },
    { q: 'Investors who trade more often earn higher net returns on average.', a: false, why: 'Barber and Odean found the most active households earned the lowest net returns.' },
    { q: 'The Dow Jones index regained its 1929 high within ten years.', a: false, why: 'It took until November 1954, about 25 years.' },
    { q: 'A stock that falls 50% needs to rise 100% to return to its old price.', a: true, why: '$100 to $50 needs $50 to $100.' },
    { q: 'Bitcoin has never fallen more than 50% within a single year.', a: false, why: 'It fell well over 50% in 2018 and again in 2022.' },
    { q: 'The disposition effect is the tendency to sell winners sooner than losers.', a: true, why: 'Investors lock in gains quickly and avoid realising losses.' },
    { q: 'The Nasdaq Composite regained its March 2000 peak by 2005.', a: false, why: 'It did not regain that level until April 2015.' },
    { q: 'Hindsight bias makes past events seem more predictable than they really were.', a: true, why: 'After the fact, we remember having “known” what would happen.' },
    { q: 'Owning many different stocks eliminates all investment risk.', a: false, why: 'Diversification reduces company-specific risk but not the risk of the market as a whole.' },
    { q: 'US national home prices fell by roughly a quarter in the 2008 crisis.', a: true, why: 'National indices fell about 27% from the 2006 peak.' },
  ];

  const BADGES = [
    { id: 'first', icon: '★', name: 'First Blood', desc: 'Pass any mission', test: (p) => Object.values(p.levels).some((l) => l.stars > 0) },
    { id: 'perfect', icon: '✦', name: 'Perfectionist', desc: 'Earn 3 stars on a mission', test: (p) => Object.values(p.levels).some((l) => l.stars === 3) },
    { id: 'calibrated', icon: '◎', name: 'Calibrated', desc: 'Pass the Calibration Test', test: (p) => (p.levels.calibration || {}).stars > 0 },
    { id: 'boss', icon: '⚔', name: 'Boss Slayer', desc: 'Beat the Boss Market', test: (p) => (p.levels.boss || {}).stars > 0 },
    { id: 'grad', icon: '⚑', name: 'Graduate', desc: 'Pass all six missions', test: (p) => LEVELS.every((l) => (p.levels[l.id] || {}).stars > 0) },
    { id: 'full', icon: '♕', name: 'Full Marks', desc: '3 stars on every mission', test: (p) => LEVELS.every((l) => (p.levels[l.id] || {}).stars === 3) },
  ];

  /* -------------------------------------------------------------------- state */

  let handle = '';
  let prog = { levels: {}, xp: 0 };
  let selected = null;     // level currently in the briefing / play / debrief
  let G = null;            // active game
  let timer = null;

  const levelById = (id) => (id === 'daily' ? dailyLevel() : LEVELS.find((l) => l.id === id));
  const stars = (id) => (prog.levels[id] || {}).stars || 0;
  const passed = (id) => stars(id) > 0;
  const xpOf = (p) => Object.values(p.levels).reduce((s, l) => s + (l.stars > 0 ? XP_BASE + XP_STAR * l.stars : 0), 0);
  const rankOf = (xp) => RANKS.filter((r) => xp >= r.xp).pop();
  const nextRank = (xp) => RANKS.find((r) => r.xp > xp);

  function unlocked(level) {
    if (level.id === 'daily') return passed('boss');
    return level.n === 1 || passed(LEVELS[level.n - 2].id);
  }

  function dailyLevel() {
    const d = new Date();
    const key = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
    const r = mulberry32(key);
    const pick = (lo, hi) => Math.round(lo + (hi - lo) * r());
    const pool = [
      ['Influencer pumps the stock to millions of followers.', 0.06, 1], ['Surprise rate decision spooks investors.', -0.06, 1],
      ['Strong earnings lift the whole sector.', 0.05, 1], ['Regulator opens an investigation.', -0.08, 0.9],
      ['Rival firm announces a takeover bid.', 0.07, 1.05], ['Large fund reported to be selling.', -0.07, 1],
      ['Product recall hits the company.', -0.06, 0.88], ['Government stimulus announced.', 0.05, 1],
    ];
    const news = [];
    for (let i = 0; i < 4; i += 1) {
      const [text, shock, valueMul] = pool[Math.floor(r() * pool.length)];
      news.push({ at: 12 + i * 28 + Math.floor(r() * 12), text, shock, valueMul: valueMul === 1 ? undefined : valueMul });
    }
    return {
      id: 'daily', n: 7, kind: 'trade', title: 'Daily Challenge', bias: 'Mixed biases', fee: 0.003,
      blurb: 'A new market every day, the same for every student.',
      lesson: ['Today’s market is generated from the date, so everyone faces the same cycle.', 'Parameters and news are random; the lesson is not. Stay disciplined.', 'Your best discipline score today counts toward your stars.'],
      params: { fomo: pick(25, 95), loss_aversion: pick(25, 90), herd_panic: pick(25, 95), overconfidence: pick(25, 95) },
      seed: key, ticks: 130, startPos: 0.3, costMul: 1, showValue: false, weights: 'boss', news,
      goal: 'Score 55+ discipline and finish with at least $9,000.',
      check: (r) => r.discipline >= 55 && r.final >= 9000,
      quiz: LEVELS[5].quiz,
    };
  }

  /* ------------------------------------------------------------------- market */

  function buildPath(level) {
    return withSeed(level.seed, () => {
      const st = newMarketState();
      const out = [];
      for (let i = 0; i < WARM + level.ticks; i += 1) {
        const k = i - WARM;
        let ev = null;
        for (const e of level.news) {
          if (e.at === k) {
            st.shock += e.shock || 0;
            if (e.valueMul) st.value *= e.valueMul;
            st.shockName = e.text;
            ev = e;
          }
        }
        stepModel(st, i < WARM ? CALM_WARMUP : level.params, true);
        out.push({
          price: st.price, value: st.value, regime: st.regime, news: ev,
          buy: st.buys[st.buys.length - 1], sell: -st.sells[st.sells.length - 1],
        });
      }
      return out;
    });
  }

  const px = () => G.path[WARM + G.k].price;
  const equity = () => G.cash + G.shares * px();

  /* ------------------------------------------------------------------ student */

  function renderStudent() {
    const box = $('acStudent');
    if (!handle) {
      box.innerHTML = `<div class="flex flex-wrap items-end gap-3">
        <div class="min-w-[220px] flex-1"><div class="label mb-2">Welcome to the Academy</div>
          <div class="text-sm text-zinc-300 leading-relaxed">Play six short missions. Each one puts a real behavioural bias in front of you, then shows you what you did. Pick a student name to save your stars.</div></div>
        <div class="flex gap-2 items-center"><input id="acHandle" class="field w-48" maxlength="20" placeholder="Student name" value="${esc(localStorage.getItem('ba_handle') || '')}" />
          <button id="acEnter" class="btn btn-primary">ENTER</button></div></div>
        <div id="acHandleErr" class="text-xs text-down mt-2"></div>`;
      $('acEnter').onclick = enter;
      $('acHandle').onkeydown = (e) => { if (e.key === 'Enter') enter(); };
      return;
    }
    const xp = prog.xp;
    const rank = rankOf(xp);
    const next = nextRank(xp);
    const span = next ? next.xp - rank.xp : 1;
    const frac = next ? (xp - rank.xp) / span : 1;
    box.innerHTML = `<div class="flex flex-wrap items-center justify-between gap-4">
      <div><div class="label">Student</div><div class="text-lg font-bold text-zinc-50">${esc(handle)}</div></div>
      <div class="min-w-[220px] flex-1 max-w-md"><div class="flex flex-wrap justify-between gap-x-3 text-xs"><span class="font-bold" style="color:${C.amber}">${rank.name}</span><span class="tabular-nums text-zinc-400">${xp} XP${next ? ` · ${next.xp - xp} to ${next.name}` : ' · MAX RANK'}</span></div>
        <div class="h-2 bg-zinc-800 rounded mt-2"><div class="h-full rounded" style="width:${Math.round(frac * 100)}%;background:${C.amber};box-shadow:0 0 10px ${C.amber}"></div></div></div>
      <div class="flex flex-wrap gap-2">${BADGES.map((b) => {
    const on = b.test(prog);
    return `<span title="${esc(b.name)}: ${esc(b.desc)}" class="px-2 py-1 rounded border text-xs" style="border-color:${on ? C.amber : '#27272a'};color:${on ? C.amber : '#3f3f46'}">${b.icon} ${on ? esc(b.name) : '???'}</span>`;
  }).join('')}</div>
      <button id="acSwitch" class="btn">SWITCH STUDENT</button></div>`;
    $('acSwitch').onclick = () => { stopGame(); handle = ''; prog = { levels: {}, xp: 0 }; selected = null; renderAll(); };
  }

  async function enter() {
    const name = $('acHandle').value.trim();
    if (!HANDLE_RE.test(name)) { $('acHandleErr').textContent = 'Use 2-20 letters, numbers, spaces, - or _'; return; }
    try {
      prog = await api(`/api/progress/${encodeURIComponent(name)}`);
      handle = prog.handle;
      try { localStorage.setItem('ba_handle', handle); } catch (_) { /* storage unavailable */ }
      selected = null;
      renderAll();
      loadBoard();
    } catch (err) {
      $('acHandleErr').textContent = `Could not load progress: ${err.message}`;
    }
  }

  async function loadBoard() {
    const el = $('acBoard');
    try {
      const rows = await api('/api/leaderboard');
      el.innerHTML = rows.length ? `<table class="w-full"><tbody>${rows.map((r, i) => `<tr class="border-b border-edge" ${r.handle.toLowerCase() === handle.toLowerCase() ? `style="color:${C.amber}"` : ''}>
        <td class="py-1 pr-3 tabular-nums text-zinc-500">${i + 1}</td><td class="py-1 pr-3">${esc(r.handle)}</td>
        <td class="py-1 pr-3 text-zinc-500">${esc(rankOf(r.xp).name)}</td><td class="py-1 pr-3 tabular-nums text-right">${r.stars} ★</td>
        <td class="py-1 tabular-nums text-right">${r.xp} XP</td></tr>`).join('')}</tbody></table>` : '<div class="text-zinc-600">No students on the board yet. Pass a mission to be the first.</div>';
    } catch (err) {
      el.innerHTML = `<span class="text-down">Could not load leaderboard: ${esc(err.message)}</span>`;
    }
  }

  /* ---------------------------------------------------------------------- map */

  function renderMap() {
    const box = $('acMap');
    if (!handle) { box.innerHTML = ''; return; }
    const all = [...LEVELS, dailyLevel()];
    box.innerHTML = `<div class="label mb-3">Campaign &middot; clear each mission to unlock the next</div>
      <div class="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">${all.map((l) => {
    const open = unlocked(l);
    const s = stars(l.id);
    const on = selected && selected.id === l.id;
    const col = s > 0 ? C.up : open ? C.amber : '#3f3f46';
    return `<button data-lvl="${l.id}" ${open ? '' : 'disabled'} class="text-left p-3 rounded border transition"
      style="border-color:${on ? C.cyber : col};background:${on ? 'rgba(34,211,238,.06)' : '#09090b'};opacity:${open ? 1 : 0.5};${open ? '' : 'cursor:not-allowed'}">
      <div class="flex justify-between text-[10px]" style="color:${col}"><span>${l.id === 'daily' ? 'DAILY' : `MISSION ${l.n}`}</span><span>${open ? '' : '🔒'}</span></div>
      <div class="text-sm font-bold text-zinc-100 mt-1">${esc(l.title)}</div>
      <div class="text-[10px] text-zinc-500 mt-1 leading-snug">${esc(l.bias)}</div>
      <div class="mt-2 text-sm tracking-widest" style="color:${C.amber}">${[1, 2, 3].map((i) => (i <= s ? '★' : '<span style="color:#3f3f46">★</span>')).join('')}</div></button>`;
  }).join('')}</div>`;
    box.querySelectorAll('[data-lvl]').forEach((b) => {
      b.onclick = () => { stopGame(); selected = levelById(b.dataset.lvl); renderMap(); renderBriefing(); };
    });
  }

  function renderBriefing() {
    const l = selected;
    const best = prog.levels[l.id];
    $('acStage').innerHTML = `<div class="panel p-5">
      <div class="flex flex-wrap justify-between gap-3">
        <div><div class="label">${l.id === 'daily' ? 'Daily challenge' : `Mission ${l.n}`} · ${esc(l.bias)}</div>
          <h2 class="text-xl font-bold text-zinc-50 mt-1">${esc(l.title)}</h2><div class="text-sm text-zinc-400 mt-1">${esc(l.blurb)}</div></div>
        ${best ? `<div class="text-right text-xs text-zinc-500">Best: <span style="color:${C.amber}">${'★'.repeat(best.stars) || 'no stars yet'}</span> · score ${best.best_score} · ${best.attempts} attempt${best.attempts === 1 ? '' : 's'}</div>` : ''}</div>
      <div class="mt-4 grid grid-cols-1 lg:grid-cols-3 gap-4">
        ${l.lesson.map((t, i) => `<div class="p-3 rounded border border-edge bg-obsidian text-sm text-zinc-300 leading-relaxed"><div class="label mb-1">Briefing ${i + 1}</div>${esc(t)}</div>`).join('')}</div>
      <div class="mt-4 p-3 rounded border text-sm" style="border-color:${C.amber}66"><span class="label">Objective</span><div class="text-zinc-100 mt-1">${esc(l.goal)}</div>
        <div class="text-[11px] text-zinc-500 mt-2">★ clear the objective · ★★ and ace the knowledge check · ★★★ and finish with an 80+ ${l.kind === 'calibration' ? 'calibration (Brier under 0.14)' : 'discipline score'}</div></div>
      <button id="acStart" class="btn btn-primary mt-4 px-6 py-2">${l.kind === 'calibration' ? 'START TEST' : 'START MISSION'}</button></div>`;
    $('acStart').onclick = () => (l.kind === 'calibration' ? startCalibration(l) : startGame(l));
  }

  /* --------------------------------------------------------------- trade game */

  function startGame(level) {
    stopGame();
    const path = buildPath(level);
    const p0 = path[WARM].price;
    G = {
      level, path, k: 0, run: true, speed: 1, active: true, fee: level.fee,
      cash: START_EQ * (1 - level.startPos), shares: (START_EQ * level.startPos) / p0, cost: p0 * level.costMul,
      startCash: START_EQ * (1 - level.startPos), startShares: (START_EQ * level.startPos) / p0,
      trades: [], fees: 0, denial: 0, buyPts: path.map(() => null), sellPts: path.map(() => null), chart: null,
    };
    $('acStage').innerHTML = `<div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div class="lg:col-span-8 space-y-4 min-w-0">
        <div class="panel p-4">
          <div class="flex flex-wrap items-end justify-between gap-3 mb-2">
            <div><div class="label">Mission ${level.id === 'daily' ? 'daily' : level.n} · ${esc(level.title)}</div><div class="flex items-baseline gap-3"><span id="acPx" class="text-3xl font-bold tabular-nums">0</span><span id="acChg" class="text-sm tabular-nums"></span></div></div>
            <div id="acRegime" class="px-3 py-1 rounded text-xs font-bold tracking-widest border">CALM</div></div>
          <div class="h-[290px]"><canvas id="acChart"></canvas></div>
          <div class="flex flex-wrap items-center gap-4 text-[11px] text-zinc-500 mt-2">
            <span><span class="inline-block w-3 h-[2px] align-middle mr-1" style="background:${C.amber}"></span>Price</span>
            ${level.showValue ? `<span><span class="inline-block w-3 h-[2px] align-middle mr-1" style="background:${C.cyber}"></span>Fundamental value (training wheels)</span>` : '<span>Fundamental value hidden</span>'}
            <span style="color:${C.up}">▲ your buys</span><span style="color:${C.down}">▼ your sells</span></div>
          <div class="h-1.5 bg-zinc-800 rounded mt-3"><div id="acProg" class="h-full rounded" style="width:0;background:${C.amber}"></div></div></div>
        <div id="acNews" class="panel p-3 text-sm min-h-[52px]"></div></div>
      <div class="lg:col-span-4 space-y-4">
        <div class="panel p-4 space-y-3"><div class="label">Portfolio</div><div id="acPort" class="grid grid-cols-2 gap-3 text-xs"></div></div>
        <div class="panel p-4 space-y-3"><div class="label">Trade &middot; ${(level.fee * 100).toFixed(1)}% fee each</div>
          <div class="grid grid-cols-2 gap-2">
            <button class="btn" data-act="buy" data-frac="0.25" style="border-color:${C.up}88;color:${C.up}">BUY 25%</button>
            <button class="btn" data-act="sell" data-frac="0.25" style="border-color:${C.down}88;color:${C.down}">SELL 25%</button>
            <button class="btn" data-act="buy" data-frac="1" style="border-color:${C.up}88;color:${C.up}">BUY ALL</button>
            <button class="btn" data-act="sell" data-frac="1" style="border-color:${C.down}88;color:${C.down}">SELL ALL</button></div>
          <div id="acMsg" class="text-[11px] text-zinc-500 min-h-[16px]">Doing nothing is also a decision.</div>
          <div class="flex gap-2"><button id="acPause" class="btn flex-1">PAUSE</button>
            <button class="btn acSpd" data-s="1">1x</button><button class="btn acSpd" data-s="2">2x</button><button class="btn acSpd" data-s="4">4x</button></div>
          <button id="acQuit" class="btn btn-danger w-full">QUIT MISSION</button></div>
        <div class="panel p-4"><div class="label mb-2">Your trades</div><div id="acLog" class="text-[11px] space-y-1 max-h-[130px] overflow-y-auto scroll"></div></div></div></div>`;
    makeChart('acChart', level.showValue);
    $('acStage').querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => trade(b.dataset.act, Number(b.dataset.frac)); });
    $('acPause').onclick = () => { G.run = !G.run; $('acPause').textContent = G.run ? 'PAUSE' : 'PLAY'; };
    $('acStage').querySelectorAll('.acSpd').forEach((b) => { b.onclick = () => { G.speed = Number(b.dataset.s); markSpeed(); }; });
    $('acQuit').onclick = () => { stopGame(); renderBriefing(); };
    markSpeed();
    renderGame();
    timer = setInterval(gameTick, TICK_MS);
    $('acStage').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function markSpeed() {
    document.querySelectorAll('.acSpd').forEach((b) => {
      const on = Number(b.dataset.s) === G.speed;
      b.style.borderColor = on ? C.amber : '';
      b.style.color = on ? C.amber : '';
    });
  }

  function stopGame() {
    if (timer) clearInterval(timer);
    timer = null;
    if (G && G.chart) G.chart.destroy();
    G = null;
  }

  function makeChart(canvasId, showValue, full = false) {
    const upto = full ? G.path.length - 1 : WARM + G.k;
    const labels = G.path.slice(0, upto + 1).map((_, i) => i - WARM);
    const marker = (data, color, style, rot) => ({
      data: data.slice(0, upto + 1), showLine: false, pointStyle: style, rotation: rot, pointRadius: 6, pointHoverRadius: 6,
      pointBackgroundColor: color, pointBorderColor: '#09090b', borderWidth: 0,
    });
    const datasets = [
      { data: G.path.slice(0, upto + 1).map((p) => p.price), borderColor: C.amber, borderWidth: 1.8, pointRadius: 0, tension: 0.15 },
      { data: G.path.slice(0, upto + 1).map((p) => (showValue ? p.value : null)), borderColor: C.cyber, borderDash: [5, 4], borderWidth: 1.2, pointRadius: 0, tension: 0.15 },
      marker(G.buyPts, C.up, 'triangle', 0), marker(G.sellPts, C.down, 'triangle', 180),
    ];
    const chart = new Chart($(canvasId).getContext('2d'), {
      type: 'line', data: { labels, datasets },
      options: {
        animation: false, responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { enabled: false } },
        scales: {
          x: { grid: { color: C.grid }, ticks: { maxTicksLimit: 8, callback: (v, i) => (labels[i] < 0 ? '' : labels[i]) } },
          y: { position: 'right', grid: { color: C.grid }, border: { display: false } },
        },
      },
    });
    if (!full) G.chart = chart;
    return chart;
  }

  function updateChart() {
    const upto = WARM + G.k;
    const d = G.chart.data;
    d.labels = G.path.slice(0, upto + 1).map((_, i) => i - WARM);
    d.datasets[0].data = G.path.slice(0, upto + 1).map((p) => p.price);
    if (G.level.showValue) d.datasets[1].data = G.path.slice(0, upto + 1).map((p) => p.value);
    d.datasets[2].data = G.buyPts.slice(0, upto + 1);
    d.datasets[3].data = G.sellPts.slice(0, upto + 1);
    G.chart.update('none');
  }

  function renderGame() {
    const i = WARM + G.k;
    const cur = G.path[i];
    const prev = G.path[i - 1];
    $('acPx').textContent = cur.price.toFixed(2);
    const chg = cur.price / prev.price - 1;
    const chgEl = $('acChg');
    chgEl.textContent = pct(chg, 2);
    chgEl.style.color = chg >= 0 ? C.up : C.down;
    const regimeColor = REGIMES[cur.regime].color;
    const rg = $('acRegime');
    rg.textContent = cur.regime;
    rg.style.color = regimeColor;
    rg.style.borderColor = regimeColor;
    $('acProg').style.width = `${Math.round((G.k / (G.level.ticks - 1)) * 100)}%`;

    const eq = equity();
    const unreal = G.shares > 0 ? cur.price / G.cost - 1 : null;
    const vsHold = eq - (G.startCash + G.startShares * cur.price);
    const row = (label, val, color = '#e4e4e7') => `<div><div class="label">${label}</div><div class="text-base tabular-nums" style="color:${color}">${val}</div></div>`;
    $('acPort').innerHTML = row('Equity', `$${eq.toFixed(0)}`, eq >= START_EQ ? C.up : C.down)
      + row('Cash', `$${G.cash.toFixed(0)}`)
      + row('Shares', G.shares.toFixed(1))
      + row('Your cost', G.shares > 0 ? `$${G.cost.toFixed(2)}` : '-')
      + row('Unrealised', unreal == null ? '-' : pct(unreal, 1), unreal == null ? '#e4e4e7' : unreal >= 0 ? C.up : C.down)
      + row('vs holding', `${vsHold >= 0 ? '+' : '-'}$${Math.abs(vsHold).toFixed(0)}`, vsHold >= 0 ? C.up : C.down)
      + row('Fees paid', `$${G.fees.toFixed(0)}`, G.fees > 150 ? C.amber : '#e4e4e7')
      + row('Trades', G.trades.length);

    if (cur.news) {
      const n = cur.news;
      const tone = (n.shock || 0) > 0 ? C.up : (n.shock || 0) < 0 ? C.down : C.text;
      $('acNews').innerHTML = `<span class="label">Breaking</span><div class="mt-1" style="color:${tone}">${esc(n.text)}</div>`;
    } else if (G.k === 0) {
      $('acNews').innerHTML = `<span class="label">Mission started</span><div class="mt-1 text-zinc-400">Watch the chart. News will appear here as it breaks.</div>`;
    }
    updateChart();
  }

  function gameTick() {
    if (!G || !G.active || !G.run || activeView !== 'academy' || document.hidden) return;
    for (let s = 0; s < G.speed && G.active; s += 1) {
      if (G.k >= G.level.ticks - 1) { endGame(); return; }
      G.k += 1;
      if (G.shares > 0 && px() / G.cost - 1 < -0.15) G.denial += 1;
    }
    renderGame();
    if (G.k >= G.level.ticks - 1) endGame();
  }

  function trade(side, frac) {
    if (!G || !G.active) return;
    const msg = $('acMsg');
    const p = px();
    let amount;
    let qty;
    if (side === 'buy') {
      amount = G.cash * frac;
      if (amount < 5) { msg.textContent = 'No cash left to buy with.'; return; }
      const fee = amount * G.fee;
      qty = (amount - fee) / p;
      G.cost = (G.shares * G.cost + (amount - fee)) / (G.shares + qty);
      G.shares += qty;
      G.cash -= amount;
      G.fees += fee;
    } else {
      qty = G.shares * frac;
      amount = qty * p;
      if (amount < 5) { msg.textContent = 'You have nothing to sell.'; return; }
      const fee = amount * G.fee;
      G.cash += amount - fee;
      G.shares -= qty;
      G.fees += fee;
      if (G.shares < 1e-6) { G.shares = 0; G.cost = 0; }
    }
    const i = WARM + G.k;
    const runUp = p / G.path[Math.max(0, i - 12)].price - 1;
    const hi15 = Math.max(...G.path.slice(Math.max(0, i - 15), i + 1).map((x) => x.price));
    const premium = p / G.path[i].value - 1;
    const regime = G.path[i].regime;
    const posShare = (G.shares * p) / equity();
    const chased = side === 'buy' && (runUp > 0.08 || premium > 0.3);
    const panic = side === 'sell' && (regime === 'PANIC' || regime === 'FLASH CRASH' || p / hi15 - 1 < -0.12);
    G.trades.push({ k: G.k, side, price: p, amount, qty, chased, panic, allIn: side === 'buy' && posShare > 0.9 });
    (side === 'buy' ? G.buyPts : G.sellPts)[i] = p;
    const tag = chased ? ' · chasing' : panic ? ' · panic' : '';
    msg.textContent = `${side === 'buy' ? 'Bought' : 'Sold'} $${amount.toFixed(0)} at ${p.toFixed(2)}${tag}.`;
    msg.style.color = chased || panic ? C.amber : '';
    const log = $('acLog');
    log.insertAdjacentHTML('afterbegin', `<div><span class="text-zinc-600">t${G.k}</span> <span style="color:${side === 'buy' ? C.up : C.down}" class="font-bold">${side.toUpperCase()}</span> <span class="text-zinc-300">$${amount.toFixed(0)} @ ${p.toFixed(2)}</span><span style="color:${C.amber}">${tag}</span></div>`);
    renderGame();
  }

  /* ------------------------------------------------------------------ results */

  function summarise() {
    const l = G.level;
    const p = px();
    const final = equity();
    const bh = G.startCash + G.startShares * p;
    const buys = G.trades.filter((t) => t.side === 'buy');
    const sells = G.trades.filter((t) => t.side === 'sell');
    const buyDollars = buys.reduce((s, t) => s + t.amount, 0);
    const soldQty = sells.reduce((s, t) => s + t.qty, 0);
    const chased = buyDollars ? buys.filter((t) => t.chased).reduce((s, t) => s + t.amount, 0) / buyDollars : 0;
    const panic = soldQty ? sells.filter((t) => t.panic).reduce((s, t) => s + t.qty, 0) / soldQty : 0;
    const denial = Math.min(1, G.denial / (l.ticks * 0.5));
    const overtrade = clamp((G.trades.length - 6) / 10, 0, 1);
    const allIn = buys.filter((t) => t.allIn).length;
    const concentrate = Math.min(1, allIn / 2);
    const m = { chased, panic, denial, overtrade, concentrate };
    const w = WEIGHTS[l.weights];
    const penalty = Object.keys(w).reduce((s, key) => s + w[key] * m[key], 0);
    const r = {
      final, bh, pnlPct: final / START_EQ - 1, vsHold: final - bh, trades: G.trades.length, buys: buys.length,
      fees: G.fees, allIn, ...m, discipline: Math.round(clamp(100 - penalty, 0, 100)),
    };
    r.passed = l.check(r);
    return r;
  }

  function diagnoseRows(r) {
    const sev = (v, lo, hi) => (v >= hi ? C.down : v >= lo ? C.amber : C.up);
    const rows = [
      ['Chasing', r.chased, `${Math.round(r.chased * 100)}% of your buying came after a big run-up or at a rich price.`, 0.2, 0.4],
      ['Panic selling', r.panic, `${Math.round(r.panic * 100)}% of what you sold was sold during a panic or a sharp drop.`, 0.2, 0.4],
      ['Loss denial', r.denial, `You sat on a loss deeper than 15% for ${Math.round(r.denial * 100)}% of the allowed time.`, 0.3, 0.6],
      ['Overtrading', r.overtrade, `${r.trades} trades cost you $${r.fees.toFixed(0)} in fees. More than six starts to count against you.`, 0.2, 0.5],
      ['All-in bets', r.concentrate, `${r.allIn} buy${r.allIn === 1 ? '' : 's'} put more than 90% of your money into one position.`, 0.4, 0.9],
    ];
    return rows.map(([name, v, note, lo, hi]) => `<div><div class="flex justify-between text-xs"><span class="text-zinc-200">${name}</span><span class="tabular-nums" style="color:${sev(v, lo, hi)}">${Math.round(v * 100)}</span></div>
      <div class="h-1.5 bg-zinc-800 rounded mt-1"><div class="h-full rounded" style="width:${Math.round(v * 100)}%;background:${sev(v, lo, hi)}"></div></div>
      <div class="text-[11px] text-zinc-500 mt-1">${esc(note)}</div></div>`).join('');
  }

  function endGame() {
    if (!G || !G.active) return;
    G.active = false;
    clearInterval(timer);
    timer = null;
    const level = G.level;
    const r = summarise();
    G.result = r;
    const money = (v) => `$${v.toFixed(0)}`;
    $('acStage').innerHTML = `<div class="space-y-4">
      <div class="panel p-5" style="border-color:${r.passed ? C.up : C.down}77">
        <div class="flex flex-wrap items-start justify-between gap-3"><div><div class="label">Mission debrief · ${esc(level.title)}</div>
          <h2 class="text-2xl font-bold mt-1" style="color:${r.passed ? C.up : C.down}">${r.passed ? 'OBJECTIVE CLEARED' : 'NOT YET'}</h2>
          <div class="text-sm text-zinc-400 mt-1">${esc(level.goal)}</div></div>
          <div class="text-right"><div class="text-4xl font-bold tabular-nums" style="color:${r.discipline >= 80 ? C.up : r.discipline >= 60 ? C.amber : C.down}">${r.discipline}</div><div class="label">Discipline score</div></div></div>
        <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4 text-sm">
          <div><div class="label">Final equity</div><div class="text-lg tabular-nums">${money(r.final)}</div></div>
          <div><div class="label">Return</div><div class="text-lg tabular-nums" style="color:${r.pnlPct >= 0 ? C.up : C.down}">${pct(r.pnlPct, 1)}</div></div>
          <div><div class="label">If you had just held</div><div class="text-lg tabular-nums">${money(r.bh)}</div></div>
          <div><div class="label">You vs holding</div><div class="text-lg tabular-nums" style="color:${r.vsHold >= 0 ? C.up : C.down}">${r.vsHold >= 0 ? '+' : '-'}${money(Math.abs(r.vsHold))}</div></div></div></div>
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div class="panel p-4 lg:col-span-7 min-w-0"><div class="label mb-2">Replay with hindsight &middot; the fundamental value is now revealed</div><div class="h-[260px]"><canvas id="acReplay"></canvas></div></div>
        <div class="panel p-4 lg:col-span-5 space-y-3"><div class="label">Your bias profile</div>${diagnoseRows(r)}</div></div>
      <div class="panel p-4"><div class="flex flex-wrap items-center justify-between gap-2"><div class="label">AI coach</div>
        <button id="acCoachBtn" class="btn">ASK THE AI COACH</button></div><div id="acCoach" class="text-sm text-zinc-400 mt-2">Get a personal read of your decisions. Needs the server’s Anthropic API key.</div></div>
      <div id="acQuiz" class="panel p-5"></div></div>`;
    const keep = G.chart;
    G.chart = null;
    if (keep) keep.destroy();
    G.replay = makeChart('acReplay', true, true);
    $('acCoachBtn').onclick = () => askCoach(r);
    if (r.passed) {
      runQuiz($('acQuiz'), level.quiz, (correct) => finish(level, r, correct, r.discipline));
    } else {
      $('acQuiz').innerHTML = `<div class="text-sm text-zinc-300 leading-relaxed">${hint(level)}</div>
        <div class="flex gap-2 mt-4"><button id="acRetry" class="btn btn-primary">TRY AGAIN (same market)</button><button id="acBack" class="btn">BACK TO BRIEFING</button></div>`;
      $('acRetry').onclick = () => startGame(level);
      $('acBack').onclick = () => { stopGame(); renderBriefing(); };
      record(level, 0, r.discipline);
    }
  }

  const hint = (l) => ({
    bootcamp: 'Aim for a few considered trades. Every extra trade is a certain 0.3% cost against an uncertain gain.',
    fomo: 'Look at your chasing score. Early buying before the first headlines beats buying after the crowd. Stay out when price is far above the dashed line.',
    panic: 'The dashed line never moved. The drop was price, not value. Holding through it, or buying more, is the winning move here.',
    sunk: 'The dashed line fell 39%. Your cost basis is irrelevant. The earlier you sold, the more of the value you kept.',
    boss: 'Pick the biggest bar in your bias profile and fix only that one on the next attempt.',
    daily: 'Pick the biggest bar in your bias profile and fix only that one on the next attempt.',
  }[l.id]);

  async function askCoach(r) {
    const btn = $('acCoachBtn');
    const box = $('acCoach');
    btn.disabled = true;
    box.textContent = 'The coach is reading your trades…';
    try {
      const out = await api('/api/coach', {
        method: 'POST',
        body: JSON.stringify({
          level: G.level.title, bias: G.level.bias, passed: r.passed, discipline: r.discipline,
          metrics: {
            trades: r.trades, buys: r.buys, fees_usd: Math.round(r.fees), final_equity: Math.round(r.final),
            vs_holding_usd: Math.round(r.vsHold), chasing_pct: Math.round(r.chased * 100), panic_selling_pct: Math.round(r.panic * 100),
            loss_denial_pct: Math.round(r.denial * 100), all_in_buys: r.allIn,
          },
        }),
      });
      const part = (label, text, color) => `<div class="mt-2"><span class="label" style="color:${color}">${label}</span><div class="text-zinc-200 leading-relaxed">${esc(text)}</div></div>`;
      box.innerHTML = part('Good', out.praise, C.up) + part('Watch out', out.mistake, C.amber) + part('Why it happens', out.lesson, C.cyber) + part('Next try', out.next_try, '#e4e4e7');
    } catch (err) {
      box.innerHTML = `<span class="text-down">${esc(err.message)}</span>`;
    } finally {
      btn.disabled = false;
    }
  }

  /* --------------------------------------------------------------------- quiz */

  const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  function runQuiz(box, questions, done) {
    const qs = questions.map((q) => {
      const order = shuffle(q.options.map((_, idx) => idx));
      return { q: q.q, why: q.why, options: order.map((idx) => q.options[idx]), correct: order.indexOf(q.correct) };
    });
    let i = 0;
    let correct = 0;
    const show = () => {
      const q = qs[i];
      box.innerHTML = `<div class="label mb-2">Knowledge check ${i + 1} / ${qs.length}</div>
        <div class="text-sm text-zinc-100 mb-3 leading-relaxed">${esc(q.q)}</div>
        <div class="space-y-2">${q.options.map((o, j) => `<button class="btn w-full text-left" data-opt="${j}">${esc(o)}</button>`).join('')}</div>
        <div id="acQfb" class="mt-3 text-sm"></div>`;
      box.querySelectorAll('[data-opt]').forEach((b) => {
        b.onclick = () => {
          const j = Number(b.dataset.opt);
          const ok = j === q.correct;
          if (ok) correct += 1;
          box.querySelectorAll('[data-opt]').forEach((x) => {
            x.disabled = true;
            if (Number(x.dataset.opt) === q.correct) { x.style.borderColor = C.up; x.style.color = C.up; }
            else if (x === b) { x.style.borderColor = C.down; x.style.color = C.down; }
          });
          $('acQfb').innerHTML = `<div class="font-bold" style="color:${ok ? C.up : C.down}">${ok ? 'Correct' : 'Not quite'}</div>
            <div class="text-zinc-400 mt-1 leading-relaxed">${esc(q.why)}</div>
            <button id="acQnext" class="btn btn-primary mt-3">${i + 1 < qs.length ? 'NEXT' : 'FINISH'}</button>`;
          $('acQnext').onclick = () => { i += 1; if (i < qs.length) show(); else done(correct); };
        };
      });
    };
    show();
  }

  /* ------------------------------------------------------------- calibration */

  function startCalibration(level) {
    stopGame();
    const qs = shuffle(CALIBRATION).slice(0, 10);
    const results = [];
    let i = 0;
    const box = $('acStage');
    const ask = () => {
      const q = qs[i];
      let pick = null;
      box.innerHTML = `<div class="panel p-5 max-w-3xl">
        <div class="flex justify-between"><div class="label">Calibration test · question ${i + 1} / ${qs.length}</div>
          <div class="text-xs text-zinc-500">So far: ${results.filter((x) => x.ok).length} right</div></div>
        <div class="h-1.5 bg-zinc-800 rounded mt-2"><div class="h-full rounded" style="width:${(i / qs.length) * 100}%;background:${C.amber}"></div></div>
        <div class="text-lg text-zinc-50 mt-5 leading-relaxed">${esc(q.q)}</div>
        <div class="grid grid-cols-2 gap-3 mt-4"><button class="btn py-3 text-sm" data-pick="true">TRUE</button><button class="btn py-3 text-sm" data-pick="false">FALSE</button></div>
        <div class="mt-5"><div class="flex justify-between"><span class="label">How sure are you?</span><span id="acConf" class="text-sm tabular-nums" style="color:${C.cyber}">75%</span></div>
          <input id="acConfRange" type="range" min="50" max="100" step="5" value="75" style="--c:${C.cyber}" class="mt-2" />
          <div class="flex justify-between text-[10px] text-zinc-600 mt-1"><span>50% coin flip</span><span>100% certain</span></div></div>
        <button id="acLock" class="btn btn-primary mt-5" disabled>LOCK IN</button><div id="acFb" class="mt-4 text-sm"></div></div>`;
      $('acConfRange').oninput = (e) => { $('acConf').textContent = `${e.target.value}%`; };
      box.querySelectorAll('[data-pick]').forEach((b) => {
        b.onclick = () => {
          pick = b.dataset.pick === 'true';
          box.querySelectorAll('[data-pick]').forEach((x) => { x.style.borderColor = x === b ? C.cyber : ''; x.style.color = x === b ? C.cyber : ''; });
          $('acLock').disabled = false;
        };
      });
      $('acLock').onclick = () => {
        const conf = Number($('acConfRange').value) / 100;
        const ok = pick === q.a;
        results.push({ ok, conf });
        $('acLock').disabled = true;
        $('acConfRange').disabled = true;
        box.querySelectorAll('[data-pick]').forEach((x) => { x.disabled = true; });
        $('acFb').innerHTML = `<div class="font-bold" style="color:${ok ? C.up : C.down}">${ok ? 'Correct' : 'Wrong'} · the answer is ${q.a ? 'TRUE' : 'FALSE'}</div>
          <div class="text-zinc-400 mt-1 leading-relaxed">${esc(q.why)}</div>
          ${!ok && conf >= 0.9 ? `<div class="mt-1" style="color:${C.amber}">You were ${Math.round(conf * 100)}% sure. That is the overconfidence this test measures.</div>` : ''}
          <button id="acNextQ" class="btn btn-primary mt-3">${i + 1 < qs.length ? 'NEXT' : 'SEE RESULTS'}</button>`;
        $('acNextQ').onclick = () => { i += 1; if (i < qs.length) ask(); else calibrationResult(level, results); };
      };
    };
    ask();
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function calibrationResult(level, results) {
    const n = results.length;
    const brier = results.reduce((s, x) => s + (x.conf - (x.ok ? 1 : 0)) ** 2, 0) / n;
    const acc = results.filter((x) => x.ok).length / n;
    const avgConf = results.reduce((s, x) => s + x.conf, 0) / n;
    const gap = avgConf - acc;
    const ok = brier < 0.22 && gap <= 0.2;
    const score = Math.round(clamp(100 * (1 - brier / 0.25), 0, 100));
    const verdict = gap > 0.1 ? 'You are overconfident: you felt surer than your answers justified.'
      : gap < -0.1 ? 'You are underconfident: you knew more than you gave yourself credit for.' : 'Well calibrated: your confidence matched your accuracy.';
    $('acStage').innerHTML = `<div class="space-y-4"><div class="panel p-5" style="border-color:${ok ? C.up : C.down}77">
      <div class="label">Calibration results</div><h2 class="text-2xl font-bold mt-1" style="color:${ok ? C.up : C.down}">${ok ? 'OBJECTIVE CLEARED' : 'NOT YET'}</h2>
      <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4 text-sm">
        <div><div class="label">Accuracy</div><div class="text-lg tabular-nums">${Math.round(acc * 100)}%</div></div>
        <div><div class="label">Average confidence</div><div class="text-lg tabular-nums">${Math.round(avgConf * 100)}%</div></div>
        <div><div class="label">Confidence gap</div><div class="text-lg tabular-nums" style="color:${Math.abs(gap) <= 0.1 ? C.up : C.amber}">${gap >= 0 ? '+' : ''}${Math.round(gap * 100)} pts</div></div>
        <div><div class="label">Brier score</div><div class="text-lg tabular-nums">${brier.toFixed(3)}</div></div></div>
      <div class="text-sm text-zinc-300 mt-4">${verdict}</div>
      <div class="text-[11px] text-zinc-500 mt-1">Brier score: lower is better. Guessing at 50% always scores 0.250.</div></div>
      <div id="acQuiz" class="panel p-5"></div></div>`;
    if (ok) {
      const quiz = [
        { q: 'You say you are 90% sure about ten different things. If you are well calibrated, how many should you get right?', options: ['About 9', 'All 10', 'About 5'], correct: 0, why: 'Calibration means confidence equals hit rate over many answers.' },
        { q: 'Which behaviour is a classic sign of overconfidence in investing?', options: ['Trading a lot because you trust your picks', 'Keeping a diversified portfolio', 'Writing down reasons before buying'], correct: 0, why: 'Overconfident investors trade more and earn less after costs.' },
        { q: 'What is a good habit for fixing overconfidence?', options: ['Record your predictions and confidence, then check them later', 'Avoid ever making predictions', 'Trust gut feeling more'], correct: 0, why: 'Feedback on your own track record is the only reliable calibration tool.' },
      ];
      runQuiz($('acQuiz'), quiz, (correct) => finish(level, { passed: true, discipline: score, brier }, correct, brier < 0.14 ? 100 : 0));
    } else {
      $('acQuiz').innerHTML = `<div class="text-sm text-zinc-300 leading-relaxed">${gap > 0.2 ? 'Next time, use 60-70% for anything you are not certain about; reserve 90%+ for facts you could prove.' : 'You need a lower Brier score. Lean on what you know and drop your confidence only where you are truly guessing.'}</div>
        <div class="flex gap-2 mt-4"><button id="acRetry" class="btn btn-primary">TRY A NEW SET</button><button id="acBack" class="btn">BACK TO BRIEFING</button></div>`;
      $('acRetry').onclick = () => startCalibration(level);
      $('acBack').onclick = () => renderBriefing();
      record(level, 0, score);
    }
  }

  /* -------------------------------------------------------------- persistence */

  async function record(level, starCount, score) {
    if (!handle) return null;
    try {
      prog = await api('/api/progress', { method: 'POST', body: JSON.stringify({ handle, level_id: level.id, stars: starCount, score: clamp(Math.round(score), 0, 100) }) });
      renderStudent();
      renderMap();
      loadBoard();
      return prog;
    } catch (err) {
      const note = document.createElement('div');
      note.className = 'text-xs text-down mt-2';
      note.textContent = `Progress was not saved: ${err.message}`;
      $('acQuiz').appendChild(note);
      return null;
    }
  }

  async function finish(level, r, correct, disciplineForStar) {
    const earned = 1 + (correct === 3 ? 1 : 0) + (disciplineForStar >= 80 ? 1 : 0);
    const before = prog.xp;
    const rankBefore = rankOf(before).name;
    await record(level, earned, level.kind === 'calibration' ? r.discipline : disciplineForStar);
    const gained = prog.xp - before;
    const rankNow = rankOf(prog.xp).name;
    const nxt = level.id === 'daily' ? null : LEVELS[level.n] || dailyLevel();
    $('acQuiz').innerHTML = `<div class="text-center py-4">
      <div class="text-4xl tracking-[0.3em]" style="color:${C.amber}">${[1, 2, 3].map((i) => (i <= earned ? '★' : '<span style="color:#3f3f46">★</span>')).join('')}</div>
      <div class="text-lg font-bold text-zinc-50 mt-2">${earned === 3 ? 'Flawless.' : earned === 2 ? 'Strong work.' : 'Mission cleared.'}</div>
      <div class="text-sm text-zinc-400 mt-1">Knowledge check: ${correct} / 3 · ${gained > 0 ? `+${gained} XP` : 'No new XP (you already have these stars)'}</div>
      ${rankNow !== rankBefore ? `<div class="mt-3 text-sm font-bold" style="color:${C.amber}">RANK UP: ${rankNow}</div>` : ''}
      <div class="flex justify-center gap-2 mt-5 flex-wrap">
        <button id="acAgain" class="btn">PLAY AGAIN FOR MORE STARS</button>
        ${nxt && unlocked(nxt) ? '<button id="acNext" class="btn btn-primary">NEXT MISSION</button>' : ''}</div></div>`;
    $('acAgain').onclick = () => (level.kind === 'calibration' ? startCalibration(level) : startGame(level));
    if (nxt && unlocked(nxt)) $('acNext').onclick = () => { stopGame(); selected = nxt; renderMap(); renderBriefing(); };
  }

  /* --------------------------------------------------------------------- boot */

  function renderAll() {
    renderStudent();
    renderMap();
    if (!handle) $('acStage').innerHTML = '';
    else if (!selected) {
      const first = [...LEVELS, dailyLevel()].find((l) => unlocked(l) && !passed(l.id)) || LEVELS[0];
      selected = first;
      renderMap();
      renderBriefing();
    }
  }

  function boot() {
    renderAll();
    loadBoard();
  }
  boot();

  window.academy = { LEVELS, buildPath, WARM, dailyLevel };
})();
