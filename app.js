// ── 設定 ──────────────────────────────────────────────────────────

const PROXY = 'https://corsproxy.io/?';

const INDICES = [
  { symbol: '^GSPC', id: 'GSPC', name: 'S&P 500',   color: '#5c9eff' },
  { symbol: '^IXIC', id: 'IXIC', name: 'NASDAQ',    color: '#7c83fd' },
  { symbol: '^DJI',  id: 'DJI',  name: 'Dow Jones', color: '#26a69a' },
  { symbol: '^VIX',  id: 'VIX',  name: 'VIX',       color: '#ef9a5c' },
];

let chart = null;
let allData = {};
let activeSymbol = '^GSPC';

// ── Yahoo Finance API ─────────────────────────────────────────────

async function fetchYahoo(symbol, range = '3mo', interval = '1d') {
  const yfUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`;
  const url = PROXY + encodeURIComponent(yfUrl);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  return json.chart.result[0];
}

// ── カード更新 ────────────────────────────────────────────────────

function updateCard(idx, result) {
  const meta   = result.meta;
  const quotes = result.indicators.quote[0];
  const closes = quotes.close.filter(Boolean);

  const current  = meta.regularMarketPrice ?? closes.at(-1);
  const prevClose= meta.chartPreviousClose ?? closes.at(-2);
  const change   = current - prevClose;
  const changePct= (change / prevClose) * 100;
  const isUp     = change >= 0;

  const card = document.getElementById(`card-${idx.id}`);
  card.querySelector('.card-value').textContent  = fmt(current, idx.id);
  card.querySelector('.card-change').textContent =
    `${isUp ? '▲' : '▼'} ${Math.abs(change).toFixed(2)} (${Math.abs(changePct).toFixed(2)}%)`;
  card.querySelector('.card-sub').textContent =
    `前日終値: ${fmt(prevClose, idx.id)}`;
  card.querySelector('.card-change').className = `card-change ${isUp ? 'up' : 'down'}`;
  card.className = `card ${isUp ? 'up' : 'down'}`;
}

function fmt(val, id) {
  if (!val && val !== 0) return '--';
  return id === 'VIX'
    ? val.toFixed(2)
    : val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ── サマリーテキスト生成 ──────────────────────────────────────────

function buildSummary() {
  const lines = [];
  for (const idx of INDICES) {
    const result = allData[idx.symbol];
    if (!result) continue;
    const meta = result.meta;
    const quotes= result.indicators.quote[0];
    const closes= quotes.close.filter(Boolean);
    const current   = meta.regularMarketPrice ?? closes.at(-1);
    const prevClose = meta.chartPreviousClose  ?? closes.at(-2);
    const change    = current - prevClose;
    const pct       = (change / prevClose) * 100;
    const dir       = change >= 0 ? '上昇' : '下落';
    lines.push(
      `<span class="${change>=0?'up':'down'}">${idx.name}</span>は前日比 ${Math.abs(pct).toFixed(2)}% ${dir}し ${fmt(current, idx.id)} で推移。`
    );
  }

  // VIX 解釈
  const vixResult = allData['^VIX'];
  if (vixResult) {
    const vix = vixResult.meta.regularMarketPrice ?? vixResult.indicators.quote[0].close.filter(Boolean).at(-1);
    let sentiment;
    if      (vix < 15) sentiment = '市場は<span class="up">落ち着いた</span>状態（低ボラティリティ）です。';
    else if (vix < 25) sentiment = '市場は<span style="color:#f0c040">やや警戒</span>状態にあります。';
    else if (vix < 35) sentiment = '市場は<span class="down">不安定</span>な状態（高ボラティリティ）です。';
    else               sentiment = '市場は<span class="down">極度の恐怖</span>状態にあります（VIX 35超）。';
    lines.push(`VIX ${vix.toFixed(2)} ─ ${sentiment}`);
  }

  document.getElementById('summary-text').innerHTML = lines.join('<br>');
}

// ── チャート描画 ──────────────────────────────────────────────────

function drawChart(symbol) {
  const result = allData[symbol];
  if (!result) return;

  const timestamps = result.timestamp.map(t =>
    new Date(t * 1000).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })
  );
  const closes = result.indicators.quote[0].close.map((v, i) =>
    v ?? result.indicators.quote[0].close[i - 1] ?? null
  );

  const idx   = INDICES.find(i => i.symbol === symbol);
  const color = idx?.color ?? '#5c9eff';

  if (chart) chart.destroy();

  const ctx = document.getElementById('priceChart').getContext('2d');
  chart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: timestamps,
      datasets: [{
        label: idx?.name ?? symbol,
        data: closes,
        borderColor: color,
        backgroundColor: color + '18',
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 5,
        fill: true,
        tension: 0.3,
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { intersect: false, mode: 'index' },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#1a1d27',
          borderColor: '#2a2d3a',
          borderWidth: 1,
          titleColor: '#8890a4',
          bodyColor: '#e8eaf0',
          callbacks: {
            label: ctx => ` ${idx?.name}: ${fmt(ctx.parsed.y, idx?.id)}`,
          }
        }
      },
      scales: {
        x: {
          ticks: { color: '#8890a4', maxTicksLimit: 8, font: { size: 11 } },
          grid:  { color: '#2a2d3a' },
        },
        y: {
          ticks: {
            color: '#8890a4',
            font:  { size: 11 },
            callback: v => fmt(v, idx?.id),
          },
          grid: { color: '#2a2d3a' },
        }
      }
    }
  });
}

// ── タブ切り替え ──────────────────────────────────────────────────

document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    activeSymbol = btn.dataset.symbol;
    drawChart(activeSymbol);
  });
});

// ── メイン処理 ────────────────────────────────────────────────────

async function loadAll() {
  document.getElementById('last-updated').textContent = '取得中...';
  document.getElementById('last-updated').classList.add('loading');

  const results = await Promise.allSettled(
    INDICES.map(idx => fetchYahoo(idx.symbol))
  );

  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value) {
      allData[INDICES[i].symbol] = r.value;
      updateCard(INDICES[i], r.value);
    } else {
      console.warn(`${INDICES[i].name} の取得失敗:`, r.reason);
    }
  });

  buildSummary();
  drawChart(activeSymbol);

  const now = new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
  document.getElementById('last-updated').textContent = `最終更新: ${now} JST`;
  document.getElementById('last-updated').classList.remove('loading');
}

// 初回読み込み + 60秒ごとに自動更新
loadAll();
setInterval(loadAll, 60_000);
