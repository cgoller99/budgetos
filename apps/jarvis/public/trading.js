const root = document.getElementById("root");
const state = {
  data: null,
  error: "",
  notice: "",
  speaking: false,
  refreshing: false,
  view: { book: "combined", portfolio: "all", strategy: "all", asset: "", from: "", to: "", limit: 40 },
};

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === "html") node.innerHTML = value;
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of [].concat(children)) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

async function api(path, options = {}) {
  const response = await fetch(`/jarvis/api/trading${path}`, {
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
      "x-jarvis-client": "dashboard",
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function money(value) {
  const n = value == null ? NaN : Number(value);
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString(undefined, { style: "currency", currency: "USD" });
}

function pct(value) {
  const n = value == null ? NaN : Number(value);
  if (!Number.isFinite(n)) return "—";
  return `${(n * 100).toFixed(1)}%`;
}

function drawCandles(canvas, bars) {
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!bars?.length) {
    ctx.fillStyle = "#93a9ba";
    ctx.fillText("No candle data yet. Run ingest or tick.", 16, 24);
    return;
  }
  const highs = bars.map(bar => bar.h);
  const lows = bars.map(bar => bar.l);
  const max = Math.max(...highs);
  const min = Math.min(...lows);
  const span = Math.max(max - min, 1e-9);
  const w = width / bars.length;
  bars.forEach((bar, index) => {
    const x = index * w + w / 2;
    const yHigh = height - ((bar.h - min) / span) * (height - 20) - 10;
    const yLow = height - ((bar.l - min) / span) * (height - 20) - 10;
    const yOpen = height - ((bar.o - min) / span) * (height - 20) - 10;
    const yClose = height - ((bar.c - min) / span) * (height - 20) - 10;
    const up = bar.c >= bar.o;
    ctx.strokeStyle = up ? "#8ef0c2" : "#ff9b9b";
    ctx.fillStyle = up ? "#8ef0c2" : "#ff9b9b";
    ctx.beginPath();
    ctx.moveTo(x, yHigh);
    ctx.lineTo(x, yLow);
    ctx.stroke();
    const top = Math.min(yOpen, yClose);
    const body = Math.max(2, Math.abs(yClose - yOpen));
    ctx.fillRect(x - Math.max(1, w * 0.3), top, Math.max(2, w * 0.6), body);
  });
}

function drawEquity(canvas, curve) {
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!curve?.length) {
    ctx.fillStyle = "#93a9ba";
    ctx.fillText("Equity curve appears after closed paper trades.", 16, 24);
    return;
  }
  const values = curve.map(point => point.equity);
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = Math.max(max - min, 1);
  ctx.strokeStyle = "#7ee0ff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  curve.forEach((point, index) => {
    const x = (index / Math.max(curve.length - 1, 1)) * (width - 20) + 10;
    const y = height - ((point.equity - min) / span) * (height - 20) - 10;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

async function speak(text) {
  if (!window.speechSynthesis || state.speaking) return;
  state.speaking = true;
  try {
    const utter = new SpeechSynthesisUtterance(String(text).slice(0, 280));
    utter.rate = 1.05;
    await new Promise(resolve => {
      utter.onend = resolve;
      utter.onerror = resolve;
      speechSynthesis.speak(utter);
    });
  } finally {
    state.speaking = false;
  }
}

function exploratoryStatus() {
  return el("section", { class: "panel account-focus", id: "exploratory-account", "aria-labelledby": "exploratory-title" }, [
    el("p", { class: "kicker" }, ["Your JARVIS trading"]),
    el("h1", { id: "exploratory-title" }, ["$500 exploratory account"]),
    el("span", { class: "watch-badge" }, ["Watch-only"]),
    el("p", { class: "account-lead" }, ["This account watches markets. Its signal cannot place paper orders. Real-money trading is disabled."]),
    el("dl", { class: "account-metrics" }, ["Balance", "Net profit or loss", "Simulated trades"].map(label =>
      el("div", {}, [el("dt", {}, [label]), el("dd", {}, ["Not available in Buxme"])]))),
    el("p", { class: "muted account-source" }, ["Buxme does not have a verified connection to this account’s ledger. The test books below are separate."]),
    el("div", { class: "row" }, [el("a", { href: "/jarvis", class: "account-jump" }, ["Back to JARVIS"]), el("a", { href: "#hosted-paper", class: "account-jump" }, ["View separate hosted tests"])]),
  ]);
}

function render() {
  const scrollY = window.scrollY;
  const data = state.data;
  const portfolio = data?.portfolio || {};
  const symbol = Object.keys(data?.candles || {})[0] || "BTCUSDT";
  const bars = data?.candles?.[symbol] || [];
  const candleCanvas = el("canvas", { class: "chart", id: "candles" });
  const equityCanvas = el("canvas", { class: "chart", id: "equity" });

  root.replaceChildren(el("div", { class: "shell" }, [
    el("aside", { class: "panel nav" }, [
      el("p", { class: "kicker" }, ["Jarvis"]),
      el("div", { class: "nav-title" }, ["Trading controls"]),
      el("a", { href: "/jarvis", class: "primary" }, ["Back to JARVIS"]),
      el("p", { class: "muted" }, ["These controls apply only to the hosted test books."]),

      el("div", { class: "row" }, [
        el("button", { class: "primary", onclick: () => run("tick") }, ["Run paper tick"]),
        el("button", { onclick: () => run("research") }, ["Backtest"]),
        el("button", { onclick: () => run("ingest") }, ["Ingest"]),
      ]),
      el("div", { class: "row" }, [
        el("button", { onclick: () => run("pause", { paused: !(portfolio.paused) }) }, [portfolio.paused ? "Resume" : "Pause"]),
        el("button", { class: "danger", onclick: () => run("stop", { emergencyStop: true }) }, ["Emergency stop"]),
      ]),
      el("button", { onclick: refresh, disabled: state.refreshing }, ["Refresh hosted results"]),
      el("button", { onclick: () => speak(voiceBrief(data)) }, ["Voice report"]),
    ]),
    el("main", { class: "grid trading-main" }, [
      exploratoryStatus(),
      el("section", { id: "hosted-paper", class: "panel hosted-intro" }, [
        el("p", { class: "kicker" }, ["Separate simulations"]),
        el("h2", {}, ["Hosted paper test books"]),
        el("p", {}, ["These crypto and stock/ETF simulations started at $1,000 each. Historical and other forward tests have separate balances. None uses real money."]),
        state.error ? el("p", { class: "danger", role: "status" }, [state.error]) : null,
        state.notice ? el("p", { class: "ok", role: "status" }, [state.notice]) : null,
      ]),
      ...(data?.unavailableSections || []).map(({ section }) => el("p", { class: "banner", role: "status" }, [
        section === "forward" ? "Frozen forward-paper report unavailable." : "Historical research index unavailable.",
      ])),
      forwardBlock(data?.breadthForward, data?.worker),
      historyBlock(data?.history),
      el("section", { class: "panel" }, [
        el("h2", {}, ["Books versus passive benchmarks"]),
        el("p", { class: "muted" }, [data?.equityHistoryNote || ""]),
        ...(data?.books || []).map(book => el("p", {}, [
          `${book.label}: ${money(book.portfolio?.equity)} (${pct(book.strategyReturn)}). Benchmark ${book.benchmark?.symbol || "—"} ${book.benchmark?.return == null ? "unavailable" : pct(book.benchmark.return)}. Excess ${book.excessReturn == null ? "—" : pct(book.excessReturn)}.`,
        ])),
        el("p", { class: "muted" }, [
          Object.values(data?.equityStrategies || {}).some(item => item.enabled === false)
            ? `Auto-disabled: ${Object.values(data.equityStrategies).filter(item => item.enabled === false).map(item => item.id).join(", ")}`
            : "No equity strategy has been auto-disabled.",
        ]),
        simulationBlock(data?.simulation),
      ]),
      el("section", { class: "stats" }, [
        stat("Hosted test equity", money(portfolio.equity)),
        stat("Cash", money(portfolio.cash)),
        stat("Realized", money(portfolio.realizedPnl)),
        stat("Unrealized", money(portfolio.unrealizedPnl)),
        stat("Win rate", pct(data?.winRate)),
        stat("Profit factor", data?.profitFactor == null ? "—" : Number(data.profitFactor).toFixed(2)),
        stat("Open", String(portfolio.openCount ?? "—")),
        stat("Closed", String(portfolio.closedCount ?? "—")),
      ]),
      el("section", { class: "panel" }, [
        el("h2", {}, [`${symbol} candles`]),
        el("p", { class: "muted" }, ["Public Binance spot data. Not a brokerage connection."]),
        candleCanvas,
      ]),
      el("section", { class: "panel" }, [
        el("h2", {}, ["Equity curve"]),
        equityCanvas,
      ]),
      el("section", { class: "panel" }, [
        el("h2", {}, ["Open positions"]),
        table(["Symbol", "Strategy", "Entry", "Mark", "Stop"], (data?.positions || []).map(pos => [
          pos.symbol, pos.strategyId, money(pos.entryPrice), money(pos.mark), money(pos.stop),
        ]), "No open paper positions."),
      ]),
      el("section", { class: "panel" }, [
        el("h2", {}, ["Closed trades"]),
        table(["Symbol", "Strategy", "PnL", "Reason"], (data?.closed || []).slice(0, 12).map(trade => [
          trade.symbol, trade.strategyId, money(trade.pnl), trade.exitReason || "",
        ]), "No closed paper trades yet."),
      ]),
      el("section", { class: "panel" }, [
        el("h2", {}, ["Strategy rankings"]),
        table(["Strategy", "Trades", "Win%", "PF", "Net", "Status"], (data?.rankings || []).map(row => [
          row.strategyId,
          String(row.trades),
          pct(row.winRate),
          row.profitFactor == null ? "—" : Number(row.profitFactor).toFixed(2),
          money(row.netPnl),
          row.disabled || data?.strategies?.[row.strategyId]?.enabled === false ? "disabled" : "active",
        ]), "Run Backtest to rank strategies on public history."),
      ]),
      el("section", { class: "panel" }, [
        el("h2", {}, ["Research gate"]),
        el("p", {}, [data?.researchGate?.note || "Run Backtest for multi-timeframe research (15m / 1h / 4h)."]),
        el("p", { class: "muted" }, ["500 trades and PF>1.5 are preliminary targets, not proof of future profitability."]),
        table(["TF", "Bars", "WF trades", "Avg PF"], (data?.timeframeResearch || []).filter(row => !row.error).map(row => [
          row.interval,
          String(row.bars ?? "—"),
          String(row.walkForward?.combinedTrades ?? "—"),
          row.walkForward?.avgProfitFactor == null ? "—" : Number(row.walkForward.avgProfitFactor).toFixed(2),
        ]), "No timeframe research stored yet."),
      ]),
      el("section", { class: "panel" }, [
        el("h2", {}, ["Loser review"]),
        table(["Symbol", "Strategy", "PnL", "Lesson"], (data?.tradeReview?.losers || []).slice(0, 8).map(row => [
          row.symbol, row.strategyId, money(row.pnl), row.lesson || "",
        ]), data?.tradeReview?.note || "No unsuccessful paper trades reviewed yet."),
      ]),
    ]),
    el("aside", { class: "grid" }, [
      el("section", { class: "panel" }, [
        el("h2", {}, ["Agent network"]),
        el("div", { class: "agents" }, [
          agent("Market analysis", true, "Live public candles"),
          agent("Technical indicators", true, "RSI / EMA / ATR / regimes"),
          agent("Whale / wallets", false, "Not connected (no paid feed)"),
          agent("News / sentiment", false, "Not connected (no paid APIs)"),
          agent("Fraud / majors check", true, "BTC ETH SOL universe only"),
          agent("Risk / execution", true, "Paper broker + hard stops"),
        ]),
      ]),
      el("section", { class: "panel" }, [
        el("h2", {}, ["Activity"]),
        el("div", { class: "feed" }, (data?.activity || []).map(item => el("article", {}, [
          el("div", { class: "muted" }, [new Date(item.at).toLocaleString()]),
          el("div", {}, [item.message]),
        ]))),
      ]),
    ]),
  ]));

  requestAnimationFrame(() => {
    window.scrollTo(0, scrollY);
    drawCandles(document.getElementById("candles"), bars);
    drawEquity(document.getElementById("equity"), data?.equityCurve || []);
    const forward = document.getElementById("forward-chart");
    if (forward) drawForward(forward, data?.breadthForward, state.view.book);
    const simCurve = document.getElementById("sim-equity");
    const refinedCurve = document.getElementById("sim-equity-refined");
    if (simCurve) drawEquity(simCurve, data?.simulation?.autonomous?.windows?.walk_forward?.equityCurve || []);
    if (refinedCurve) drawEquity(refinedCurve, data?.simulation?.refined?.autonomous?.windows?.walk_forward?.equityCurve || []);
  });
}

function signedMoney(value) {
  if (!Number.isFinite(value)) return "—";
  return value >= 0 ? `+${money(value)}` : money(value);
}

function windowLine(row) {
  if (!row) return "not scored";
  const sharpe = row.sharpe == null ? "Sharpe withheld" : `Sharpe ${row.sharpe.toFixed(2)}`;
  return `${money(row.starting)} → ${money(row.ending)} (${signedMoney(row.net)}, ${pct(row.returnPct)}). ${row.trades} trades, win ${pct(row.winRate)}, profit factor ${row.profitFactor == null ? "—" : row.profitFactor.toFixed(2)}, max drawdown ${pct(row.maxDrawdown)}, ${sharpe}. Long ${signedMoney(row.longNet)}, short ${signedMoney(row.shortNet)}. Costs ${money(row.costs)}.`;
}

function compareBlock(compare) {
  if (!compare?.books?.length) return null;
  const reviews = Object.keys(compare.reviews || {});
  const rows = compare.books.map(book => [
    book.name,
    ...reviews.map(review => signedMoney(book.reviews?.[review]?.equal?.net)),
  ]);
  const adaptive = compare.books.map(book => [
    book.name,
    ...reviews.map(review => signedMoney(book.reviews?.[review]?.adaptive?.net)),
  ]);
  const intraday = (compare.intraday || []).map(row => [
    row.symbol,
    row.interval,
    row.strategy || "cash",
    String(row.trades ?? 0),
    signedMoney(row.net),
  ]);
  return el("section", { class: "panel" }, [
    el("h2", {}, ["Alternative rules on the same bars"]),
    el("p", { class: "muted" }, [compare.protocol || "Paper only."]),
    compare.ai?.note ? el("p", {}, [compare.ai.note]) : null,
    ...(compare.findings || []).map(line => el("p", {}, [line])),
    el("p", { class: "muted" }, [`Model called: ${compare.ai?.called ? "yes" : "no"}. AI cost ${money((compare.ai?.costCents || 0) / 100)}.`]),
    table(["Book", ...reviews], rows, "No alternative-rule results stored."),
    el("h3", {}, ["Adaptive weights from the training profit factor"]),
    table(["Book", ...reviews], adaptive, "No adaptive results stored."),
    el("h3", {}, ["15-minute holdout"]),
    table(["Symbol", "Interval", "Strategy", "Trades", "Net"], intraday, "No intraday holdout stored."),
    ...(compare.sources || []).map(source => el("p", { class: "muted" }, [`${source.name}: ${source.note}`])),
  ]);
}

function when(value) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return `${date.toLocaleString("en-US", { timeZone: "America/New_York" })} ET`;
}

function markedText(marked, value) {
  return marked ? pct(value) : "No session marked";
}

function tag(kind, text) {
  return el("span", { class: `tag ${kind}` }, [text]);
}

function bookCard(book, marked) {
  return el("article", { class: "book-card" }, [
    tag(marked ? "recorded" : "planned", marked ? "Recorded" : "Opening record"),
    el("h3", {}, [book.label]),
    el("p", {}, [`Start ${money(book.startingCash)} · Value ${money(book.equity)}`]),
    el("p", {}, [`Cash ${money(book.cash)} · Invested ${money(book.invested)}`]),
    el("p", {}, [`Day ${markedText(marked, book.dayReturn)} · Week ${markedText(marked, book.weekReturn)}`]),
    el("p", {}, [`Month ${markedText(marked, book.monthReturn)} · All time ${markedText(marked, book.allTimeReturn)}`]),
    el("p", {}, [`Realized ${signedMoney(book.realizedPnl)} · Unrealized ${signedMoney(book.unrealizedPnl)}`]),
    el("p", {}, [`Max drawdown ${pct(book.maxDrawdown)} · Exposure ${pct(book.exposure)} · Costs ${money(book.costs)}`]),
    book.rule ? el("p", { class: "muted" }, [book.rule]) : null,
  ]);
}

function drawForward(canvas, report, bookId) {
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const book = (report?.books || []).find(item => item.id === bookId);
  const points = bookId === "combined"
    ? (report?.curve || [])
    : bookId === "SPY"
      ? (report?.benchmark?.daily || [])
      : (book?.daily || []);
  if (!points.length) {
    ctx.fillStyle = "#93a9ba";
    ctx.fillText("No completed session is stored yet.", 16, 28);
    return;
  }
  drawEquity(canvas, points);
}

function liveTradeRow(book, trade) {
  return [
    "Not recorded",
    trade.symbol,
    trade.side === "short" ? "Sell / short" : "Buy / long",
    trade.entryPrice == null ? "Not recorded" : money(trade.entryPrice),
    trade.exit ? (trade.exitPrice == null ? "Not recorded" : money(trade.exitPrice)) : "Open",
    trade.size == null ? "Not recorded" : money(trade.size),
    `${trade.entry || "—"} → ${trade.exit || "open"}`,
    trade.fees == null ? "Not recorded" : money(trade.fees),
    trade.fees == null ? "Not recorded separately" : "Included in the fee",
    trade.pnl == null ? "Open" : signedMoney(trade.pnl),
    book.label,
    trade.reason || "Not recorded",
    trade.risk || "Not recorded",
  ];
}

function forwardBlock(report, worker) {
  if (!report?.books?.length) return null;
  const view = state.view;
  const marked = (report.curve || []).length > 0;
  const combined = { ...report.combined, label: "Combined" };
  const weeks = (report.weeks || []).map(row => [
    row.week,
    signedMoney(row["large-cap-momentum"]),
    signedMoney(row["luna-original"]),
    signedMoney(row["astra-original"]),
    signedMoney(row["etf-momentum"]),
    signedMoney(row.SPY),
  ]);
  const days = (report.books[0]?.daily || []).slice(-12).map(row => {
    const cells = [row.date];
    for (const book of report.books) {
      const match = (book.daily || []).find(item => item.date === row.date);
      cells.push(match ? signedMoney(match.pnl) : "—");
    }
    const spy = (report.benchmark?.daily || []).find(item => item.date === row.date);
    cells.push(spy ? signedMoney(spy.pnl) : "—");
    return cells;
  });
  const positions = report.books.flatMap(book => (book.positions || []).map(position => [
    position.symbol,
    "Buy / long",
    position.entry || "—",
    position.entryPrice == null ? "Not recorded" : money(position.entryPrice),
    money(position.size),
    signedMoney(position.unrealizedPnl),
    book.label,
  ]));
  const pending = report.books.flatMap(book => (book.pendingTargets || []).map(target => [
    target.symbol,
    book.label,
    target.targetWeight == null ? "—" : pct(target.targetWeight),
    "Planned, not filled",
  ]));
  const trades = report.books.flatMap(book => (book.trades || []).map(trade => liveTradeRow(book, trade)));
  const decisions = report.books.flatMap(book => (book.decisions || []).map(decision => [
    book.label,
    decision.session || "—",
    decision.symbol || "Cross-section",
    decision.action || "—",
    decision.kept ? `${decision.kept.length} names kept` : decision.reason || "—",
  ]));
  const chartChoices = [
    ["combined", "Combined"],
    ...report.books.map(book => [book.id, book.label]),
    ["SPY", "SPY"],
  ];
  const spend = worker?.spend;
  const held = report.books.flatMap(book => (book.positions || []).map(position => position.symbol));
  const watched = report.books.flatMap(book => (book.pendingTargets || []).map(target => target.symbol));
  return el("section", { class: "panel", id: "forward-books" }, [
    el("h2", {}, ["Forward paper books"]),
    el("p", { class: "banner" }, ["Paper simulation of four $10,000 accounts. These figures are not real-money performance and are separate from the $1,000 crypto and stock books."]),
    el("p", { class: "muted" }, [
      `${report.worker} Last recorded check ${when(report.lastCheckAt)}. Last marked session ${report.lastSession || "none"}. Signal session ${report.scoredThrough}. Horizon ${report.horizonThrough}.`,
    ]),
    el("p", {}, [report.note || ""]),
    el("div", { class: "book-grid" }, [
      bookCard(combined, marked),
      ...report.books.map(book => bookCard(book, (book.daily || []).length > 0)),
    ]),
    el("h3", {}, ["Performance"]),
    el("div", { class: "row" }, chartChoices.map(([id, label]) => el("button", {
      "aria-pressed": view.book === id ? "true" : "false",
      onclick: () => { view.book = id; render(); },
    }, [label]))),
    el("canvas", { class: "chart", id: "forward-chart" }),
    el("p", { class: "muted" }, [marked
      ? "Recorded session closes. The selected line is the stored equity."
      : "The chart stays empty until a hosted tick records a completed session. Opening balances above are the stored starting cash, not a filled result."]),
    el("h3", {}, ["Open positions"]),
    el("div", { class: "table-wrap" }, [
      table(["Ticker", "Side", "Session", "Entry", "Size", "Unrealized", "Strategy"], positions, "No open position is stored."),
    ]),
    el("h3", {}, ["Pending simulated orders"]),
    tag("planned", "Planned"),
    el("div", { class: "table-wrap" }, [
      table(["Ticker", "Strategy", "Target weight", "Status"], pending, "No planned order is waiting. A book with an empty target list is a stored decision to stay in cash once the next session is marked."),
    ]),
    el("h3", {}, ["Recorded forward trades"]),
    el("div", { class: "table-wrap" }, [
      table(["Name", "Ticker", "Side", "Entry", "Exit", "Size", "Session", "Fees", "Slippage", "P/L", "Strategy", "Reason", "Risk"], trades, "No simulated fill is stored."),
    ]),
    el("h3", {}, ["Evaluated and not traded"]),
    el("div", { class: "table-wrap" }, [
      table(["Book", "Session", "Ticker", "Action", "Reason"], decisions, "No rejection is stored yet. The pending list is the frozen selection, and it is not a fill."),
    ]),
    el("h3", {}, ["Daily results"]),
    el("div", { class: "table-wrap" }, [
      table(["Session", ...report.books.map(book => book.label), "SPY"], days, "No completed session after the historical test."),
    ]),
    el("h3", {}, ["Weekly comparison"]),
    el("div", { class: "table-wrap" }, [
      table(["Week", "Large-cap", "Luna", "Astra", "ETF", "SPY"], weeks, "No forward week has a recorded result beyond the stored opening week."),
    ]),
    el("p", { class: "muted" }, [`SPY paper book ${money(report.benchmark?.equity)}. ${report.benchmark?.recorded ? "Recorded marks exist." : "No SPY forward mark is stored."}`]),
    workerBlock(report, worker, spend, held, watched),
  ]);
}

function workerBlock(report, worker, spend, held, watched) {
  const tasks = worker?.tasks;
  const recent = (tasks?.recent || []).map(task => [
    task.title,
    task.status,
    when(task.at),
    task.error || "—",
    task.attempts ? String(task.attempts) : "0",
    task.model || "—",
  ]);
  const models = (spend?.byModel || []).map(model => [
    model.name,
    model.costCents == null ? "Not split by model" : money(model.costCents / 100),
    String(model.requests || 0),
    String(model.errors || 0),
  ]);
  const roster = report.roster || {};
  const assets = Object.entries(roster.byAsset || {}).map(([name, count]) => `${name} ${count}`).join(", ");
  return el("div", {}, [
    el("h3", {}, ["Autonomous activity"]),
    el("p", { class: "muted" }, ["Recorded lines come from the store. The schedule line is a plan and is not proof that a run happened."]),
    el("p", {}, [tag(worker?.recorded ? "recorded" : "planned", worker?.recorded ? "Recorded" : "Not recorded"), ` Current: ${worker?.current || "Not recorded"}`]),
    worker?.note ? el("p", {}, [worker.note]) : null,
    el("p", {}, [`Last successful hosted execution: ${when(worker?.lastHostedTick?.at)}`]),
    el("p", {}, [`Last hosted path: ${worker?.lastHostedTick?.via || "Not recorded"}`]),
    el("p", {}, [tag("planned", "Planned"), ` Next scheduled execution: ${when(worker?.nextTickAt)}. ${worker?.nextTickLabel || ""}`]),
    el("p", { class: "muted" }, [worker?.schedule || "No schedule note is stored."]),
    el("p", {}, [`Assets monitored: ${roster.count || 0} frozen names${assets ? ` (${assets})` : ""}. ${roster.note || ""}`]),
    el("p", {}, [`Held now: ${held.length ? held.join(", ") : "none recorded"}. Planned orders: ${watched.length ? watched.join(", ") : "none recorded"}.`]),
    el("p", {}, ["Strategies evaluated:"]),
    ...report.books.map(book => el("p", {}, [`${book.label}: ${book.rule}. ${book.rebalanceDeferred ? `Deferred: ${book.rebalanceDeferred.reason}` : "No deferred rebalance is stored."}`])),
    el("p", {}, [`Tasks completed ${tasks?.completed ?? "not recorded"}, failed ${tasks?.failed ?? "not recorded"}, blocked ${tasks?.blocked ?? "not recorded"}.`]),
    el("div", { class: "table-wrap" }, [
      table(["Task", "Status", "When", "Error", "Attempts", "Model"], recent, "No task is recorded in this store."),
    ]),
    el("p", {}, [`Errors: ${(worker?.errors || []).length ? worker.errors.join(" · ") : "No error is recorded."}`]),
    el("p", {}, [`Market data: ${report.lastProbe ? `${report.lastProbe.source} at ${when(report.lastProbe.at)}, newest completed session ${report.lastProbe.newestCompleted || "none"}.` : "No market probe is recorded."}`]),
    el("p", {}, [`AI on the forward books: ${money((report.aiSpendCents || 0) / 100)} recorded. Day ${money((spend?.dayCents || 0) / 100)} of ${money((spend?.dayCeilingCents || 300) / 100)}. Month ${money((spend?.monthCents || 0) / 100)} of ${money((spend?.monthCeilingCents || 3000) / 100)}.`]),
    el("div", { class: "table-wrap" }, [
      table(["Model", "Recorded cost", "Requests", "Errors"], models, "No model use is recorded for this day."),
    ]),
  ]);
}

function historyBlock(history) {
  if (!history?.portfolios) return null;
  const view = state.view;
  const portfolios = [...new Set(history.portfolios.map(row => row.portfolio))];
  const strategies = [...new Set(history.portfolios
    .filter(row => view.portfolio === "all" || row.portfolio === view.portfolio)
    .map(row => row.strategy)
    .filter(Boolean))];
  const setView = (key, value) => { view[key] = value; view.limit = 40; render(); };
  const books = history.portfolios.filter(row => (
    (view.portfolio === "all" || row.portfolio === view.portfolio)
    && (view.strategy === "all" || row.strategy === view.strategy)
  ));
  const matched = (history.trades || []).filter(trade => {
    if (view.portfolio !== "all" && trade.portfolio !== view.portfolio) return false;
    if (view.strategy !== "all" && trade.strategy !== view.strategy) return false;
    if (view.asset && !String(trade.asset || "").toLowerCase().includes(view.asset.trim().toLowerCase())) return false;
    const day = String(trade.exit || trade.entry || "").slice(0, 10);
    if (view.from && day && day < view.from) return false;
    if (view.to && day && day > view.to) return false;
    return true;
  });
  const shown = matched.slice(0, view.limit);
  return el("section", { class: "panel", id: "history" }, [
    el("h2", {}, ["Historical research"]),
    tag("recorded", "Historical simulation"),
    el("p", { class: "muted" }, [history.note || "Prior simulations."]),
    el("div", { class: "filters" }, [
      el("select", { "aria-label": "Portfolio", onchange: event => setView("portfolio", event.target.value) }, [
        el("option", { value: "all", selected: view.portfolio === "all" }, ["All portfolios"]),
        ...portfolios.map(id => el("option", { value: id, selected: view.portfolio === id }, [id])),
      ]),
      el("select", { "aria-label": "Strategy", onchange: event => setView("strategy", event.target.value) }, [
        el("option", { value: "all", selected: view.strategy === "all" }, ["All strategies"]),
        ...strategies.map(id => el("option", { value: id, selected: view.strategy === id }, [id])),
      ]),
      el("input", { "aria-label": "Asset", value: view.asset, placeholder: "Ticker", onchange: event => setView("asset", event.target.value) }),
      el("input", { "aria-label": "From", type: "date", value: view.from, onchange: event => setView("from", event.target.value) }),
      el("input", { "aria-label": "To", type: "date", value: view.to, onchange: event => setView("to", event.target.value) }),
    ]),
    el("h3", {}, ["Studies, including unsuccessful ones"]),
    el("div", { class: "table-wrap scroll-box" }, [
      table(["Portfolio", "Strategy", "Start", "End", "Net", "Max DD", "Costs", "Trades", "Source"], books.map(row => [
        row.portfolio,
        row.strategy || "—",
        row.starting == null ? "—" : money(row.starting),
        row.ending == null ? "—" : money(row.ending),
        row.net == null ? "—" : signedMoney(row.net),
        row.maxDrawdown == null ? "—" : pct(row.maxDrawdown),
        row.costs == null ? "—" : money(row.costs),
        row.trades == null ? "—" : String(row.trades),
        row.source,
      ]), "No stored study matches these filters."),
    ]),
    el("h3", {}, ["Historical trades and benchmark rows"]),
    el("p", { class: "muted" }, [`${matched.length} stored rows match. Showing ${shown.length}. Entry and exit prices were not stored, so those cells stay blank rather than estimated.`]),
    el("div", { class: "table-wrap scroll-box" }, [
      table(["Portfolio", "Strategy", "Ticker", "Side", "Entry date", "Exit date", "P/L", "Reason", "Source"], shown.map(trade => [
        trade.portfolio,
        trade.strategy,
        trade.asset || "—",
        trade.side || "—",
        trade.entry ? String(trade.entry).slice(0, 10) : "—",
        trade.exit ? String(trade.exit).slice(0, 10) : "—",
        trade.pnl == null ? "—" : signedMoney(trade.pnl),
        trade.reason || "—",
        trade.source,
      ]), "No stored trade matches these filters."),
    ]),
    shown.length < matched.length ? el("button", { onclick: () => { view.limit += 40; render(); } }, [`Show more (${shown.length} of ${matched.length})`]) : null,
    el("h3", {}, ["Models"]),
    ...(history.models || []).map(model => el("p", {}, [`${model.name}: called ${model.called ? "yes" : "no"}. Cost ${money((model.costCents || 0) / 100)}. ${model.note}`])),
  ]);
}

function simulationBlock(report) {
  if (!report?.books?.length && !report?.preserved) return null;
  const rows = [...(report.books || []), report.autonomous].filter(Boolean).map(book => {
    const row = book.windows?.walk_forward;
    if (!row) return [book.label, "not run", book.error || "—", "—", "—", "—"];
    return [
      book.label,
      `${money(row.starting)} → ${money(row.ending)}`,
      signedMoney(row.net),
      String(row.trades),
      row.winRate == null ? "—" : pct(row.winRate),
      row.benchmarkPrimary?.ok ? `${row.benchmarkPrimary.symbol} ${pct(row.benchmarkPrimary.returnPct)}` : "—",
    ];
  });
  const detail = [...(report.books || []), report.autonomous].filter(book => book?.windows?.walk_forward).map(book => {
    const row = book.windows.walk_forward;
    const best = row.bestTrade ? `${row.bestTrade.symbol} ${row.bestTrade.side} ${signedMoney(row.bestTrade.pnl)}` : signedMoney(row.best);
    const worst = row.worstTrade ? `${row.worstTrade.symbol} ${row.worstTrade.side} ${signedMoney(row.worstTrade.pnl)}` : signedMoney(row.worst);
    const strategies = `Best strategy ${row.bestStrategy ? `${row.bestStrategy.id} ${signedMoney(row.bestStrategy.pnl)}` : "—"}. Worst strategy ${row.worstStrategy ? `${row.worstStrategy.id} ${signedMoney(row.worstStrategy.pnl)}` : "—"}.`;
    return el("p", {}, [`${book.label}. ${windowLine(row)} Best trade ${best}. Worst trade ${worst}. ${strategies}`]);
  });
  const decisions = (report.books || []).flatMap(book => (book.symbols || []).slice(0, 4).map(symbol => {
    const kind = symbol.lastKind || "cash";
    const why = kind === "cash"
      ? "the training window did not clear profit factor, net, and trade-count gates, so the test window stayed in cash"
      : `the training window selected ${symbol.lastStrategy} (${kind}) before the test window opened`;
    return el("li", {}, [`${book.label} / ${symbol.symbol}: ${why}.`]);
  }));
  const trades = (report.books || []).flatMap(book => (book.windows?.walk_forward?.recentTrades || []).slice(-3).map(trade => [
    book.label,
    trade.symbol,
    trade.side || "long",
    trade.strategyId || "—",
    signedMoney(trade.pnl),
    trade.reason || "—",
  ]));
  const comparison = report.comparison;
  const refinedRows = [...(report.refined?.books || []), report.refined?.autonomous].filter(Boolean).map(book => {
    const row = book.windows?.walk_forward;
    return [book.label, row ? signedMoney(row.net) : "—", row ? String(row.trades) : "—", row ? pct(row.returnPct) : "—"];
  });
  return el("section", { class: "panel" }, [
    el("h2", {}, ["Historical simulation"]),
    el("p", { class: "muted" }, ["Paper only. Separate from the two $1,000 books. The previous losses stay in the comparison. Fees, spread, slippage, and short borrow are already inside the net."]),
    comparison ? el("p", {}, [
      `Previous five books ${signedMoney(comparison.preservedFiveNet)}. Previous autonomous ${signedMoney(comparison.preservedAutonomousNet)}. This rerun, same rules: five books ${signedMoney(comparison.baselineFiveNet)}, autonomous ${signedMoney(comparison.baselineAutonomousNet)}. Confirmation review: five books ${signedMoney(comparison.refinedFiveNet)}, autonomous ${signedMoney(comparison.refinedAutonomousNet)}. AI cost ${money((comparison.aiCostCents || 0) / 100)}.`,
    ]) : null,
    report.ai?.note ? el("p", { class: "muted" }, [report.ai.note]) : null,
    table(["Book", "Start → end", "Net", "Trades", "Win rate", "Benchmark"], rows, "No simulation stored."),
    ...detail,
    el("h3", {}, ["Confirmation review"]),
    el("p", { class: "muted" }, [report.refined?.rule || "Not run."]),
    table(["Book", "Net", "Trades", "Return"], refinedRows, "Confirmation review was not stored."),
    el("h3", {}, ["Autonomous equity"]),
    el("canvas", { class: "chart", id: "sim-equity" }),
    el("h3", {}, ["Autonomous equity after confirmation review"]),
    el("canvas", { class: "chart", id: "sim-equity-refined" }),
    el("h3", {}, ["Why the last window traded or stayed in cash"]),
    decisions.length ? el("ul", {}, decisions) : el("p", { class: "muted" }, ["No symbol decisions stored."]),
    el("h3", {}, ["Recent simulated trades"]),
    table(["Book", "Symbol", "Side", "Strategy", "P/L", "Reason"], trades, "No closed trades in the latest window."),
    report.forward?.daily?.[0]?.note ? el("p", { class: "muted" }, [report.forward.daily[0].note]) : null,
    compareBlock(report.aiCompare),
  ]);
}

function stat(label, value) {
  return el("div", { class: "stat" }, [el("span", { class: "muted" }, [label]), el("strong", {}, [value])]);
}

function agent(title, on, note) {
  return el("div", { class: `agent ${on ? "on" : "warn"}` }, [
    el("div", { class: "dot", "aria-hidden": "true" }),
    el("div", {}, [el("strong", {}, [title]), el("p", { class: "muted" }, [note])]),
  ]);
}

function table(headers, rows, empty) {
  if (!rows.length) return el("p", { class: "muted" }, [empty]);
  return el("div", { class: "table-wrap" }, [el("table", {}, [
    el("thead", {}, [el("tr", {}, headers.map(h => el("th", {}, [h])))]),
    el("tbody", {}, rows.map(row => el("tr", {}, row.map(cell => el("td", {}, [cell]))))),
  ])]);
}

function voiceBrief(data) {
  if (!data) return "Trading data is not loaded yet.";
  const books = data.books || [];
  const summary = books.length
    ? books.map(book => `${book.label} ${money(book.portfolio?.equity)}`).join(". ")
    : `Paper trading equity ${money(data.portfolio?.equity)}`;
  const forward = (data.breadthForward?.books || []).map(book => `${book.label} ${money(book.equity)}`).join(". ");
  return `${summary}. Forward books ${forward || "not loaded"}. Real money is disabled.`;
}

async function refresh() {
  if (state.refreshing) return;
  state.refreshing = true;
  state.error = "";
  try {
    state.data = await api("/state");
    state.notice = state.data?.portfolio?.emergencyStop ? "Emergency stop is engaged." : state.data?.portfolio?.paused ? "Paused." : "";
  } catch (error) {
    state.error = state.data ? error.message + " Showing the last loaded snapshot." : error.message;
  } finally {
    state.refreshing = false;
  }
  render();
}

async function run(action, body = {}) {
  state.error = "";
  try {
    if (action === "tick") {
      await api("/tick", { method: "POST", body: {} });
      state.data = await api("/state");
    }
    else if (action === "research") {
      await api("/research", { method: "POST", body: {} });
      state.data = await api("/state");
      state.notice = "Backtest/walk-forward refreshed from public history.";
    } else if (action === "ingest") {
      await api("/ingest", { method: "POST", body: {} });
      state.data = await api("/state");
    } else if (action === "pause") {
      await api("/control", { method: "POST", body });
      state.data = await api("/state");
    } else if (action === "stop") {
      await api("/control", { method: "POST", body });
      state.data = await api("/state");
    }
  } catch (error) {
    state.error = error.message;
  }
  render();
}

refresh();
