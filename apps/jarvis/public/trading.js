const root = document.getElementById("root");
const state = { data: null, error: "", notice: "", speaking: false };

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
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString(undefined, { style: "currency", currency: "USD" });
}

function pct(value) {
  const n = Number(value);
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

function render() {
  const data = state.data;
  const portfolio = data?.portfolio || {};
  const symbol = Object.keys(data?.candles || {})[0] || "BTCUSDT";
  const bars = data?.candles?.[symbol] || [];
  const candleCanvas = el("canvas", { class: "chart", id: "candles" });
  const equityCanvas = el("canvas", { class: "chart", id: "equity" });

  root.replaceChildren(el("div", { class: "shell" }, [
    el("aside", { class: "panel nav" }, [
      el("p", { class: "kicker" }, ["Jarvis"]),
      el("h1", {}, ["Trading"]),
      el("a", { href: "/jarvis", class: "primary" }, ["Command"]),
      el("a", { href: "/jarvis/trading", "aria-current": "page" }, ["Trading Intelligence"]),
      el("p", { class: "muted" }, ["Paper only. Isolated from Buxme funds."]),
      el("div", { class: "row" }, [
        el("button", { class: "primary", onclick: () => run("tick") }, ["Run paper tick"]),
        el("button", { onclick: () => run("research") }, ["Backtest"]),
        el("button", { onclick: () => run("ingest") }, ["Ingest"]),
      ]),
      el("div", { class: "row" }, [
        el("button", { onclick: () => run("pause", { paused: !(portfolio.paused) }) }, [portfolio.paused ? "Resume" : "Pause"]),
        el("button", { class: "danger", onclick: () => run("stop", { emergencyStop: true }) }, ["Emergency stop"]),
      ]),
      el("button", { onclick: () => speak(voiceBrief(data)) }, ["Voice report"]),
    ]),
    el("main", { class: "grid" }, [
      el("div", { class: "banner" }, [
        "Two virtual accounts start at $1,000 each: crypto and US stocks/ETFs. Max 0.5% risk/trade, 3% daily loss, 10% drawdown, no leverage, no real-money execution. Stocks trade only in the regular US session.",
      ]),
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
      state.error ? el("p", { class: "danger" }, [state.error]) : null,
      state.notice ? el("p", { class: "ok" }, [state.notice]) : null,
      el("section", { class: "stats" }, [
        stat("Equity", money(portfolio.equity)),
        stat("Cash", money(portfolio.cash)),
        stat("Realized", money(portfolio.realizedPnl)),
        stat("Unrealized", money(portfolio.unrealizedPnl)),
        stat("Win rate", pct(data?.winRate)),
        stat("Profit factor", data?.profitFactor == null ? "—" : Number(data.profitFactor).toFixed(2)),
        stat("Open", String(portfolio.openCount ?? 0)),
        stat("Closed", String(portfolio.closedCount ?? 0)),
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
    drawCandles(document.getElementById("candles"), bars);
    drawEquity(document.getElementById("equity"), data?.equityCurve || []);
  });
}

function simulationBlock(report) {
  if (!report?.books?.length) return null;
  const rows = [...report.books, report.autonomous].filter(Boolean).map(book => {
    const row = book.windows?.walk_forward;
    if (!row) return [book.label, "not run", book.error || "—", "—", "—"];
    const net = row.net >= 0 ? `+${money(row.net)}` : money(row.net);
    return [
      book.label,
      `${money(row.starting)} → ${money(row.ending)}`,
      net,
      String(row.trades),
      row.benchmarkPrimary?.ok ? `${row.benchmarkPrimary.symbol} ${pct(row.benchmarkPrimary.returnPct)}` : "—",
    ];
  });
  return el("section", { class: "panel" }, [
    el("h2", {}, ["Historical simulation"]),
    el("p", { class: "muted" }, ["Simulated walk-forward. Separate from the two $1,000 paper books. Green and red apply in the command center; amounts here are the tested results."]),
    table(["Book", "Start → end", "Net", "Trades", "Benchmark"], rows, "No simulation stored."),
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
  return el("table", {}, [
    el("thead", {}, [el("tr", {}, headers.map(h => el("th", {}, [h])))]),
    el("tbody", {}, rows.map(row => el("tr", {}, row.map(cell => el("td", {}, [cell]))))),
  ]);
}

function voiceBrief(data) {
  if (!data) return "Trading data is not loaded yet.";
  const books = data.books || [];
  const summary = books.length
    ? books.map(book => `${book.label} ${money(book.portfolio?.equity)}`).join(". ")
    : `Paper trading equity ${money(data.portfolio?.equity)}`;
  return `${summary}. Real money is disabled.`;
}

async function refresh() {
  state.error = "";
  try {
    state.data = await api("/state");
    state.notice = state.data?.portfolio?.emergencyStop ? "Emergency stop is engaged." : state.data?.portfolio?.paused ? "Paused." : "";
  } catch (error) {
    state.error = error.message;
  }
  render();
}

async function run(action, body = {}) {
  state.error = "";
  try {
    if (action === "tick") state.data = (await api("/tick", { method: "POST", body: {} })).dashboard || await api("/state");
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
setInterval(() => { refresh().catch(() => undefined); }, 60000);
