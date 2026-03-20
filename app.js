// ── 設定 ──────────────────────────────────────────────────────────

const PROXY = 'https://corsproxy.io/?';

const INDICES = [
  { symbol: '^GSPC', id: 'GSPC', name: 'S&P 500',   color: '#2563eb' },
  { symbol: '^IXIC', id: 'IXIC', name: 'NASDAQ',    color: '#4f46e5' },
  { symbol: '^DJI',  id: 'DJI',  name: 'Dow Jones', color: '#0891b2' },
  { symbol: '^VIX',  id: 'VIX',  name: 'VIX',       color: '#d97706' },
];

const NEWS_FEEDS = [
  { name: 'Reuters Business', url: 'https://feeds.reuters.com/reuters/businessNews' },
  { name: 'CNBC Finance',     url: 'https://www.cnbc.com/id/10000664/device/rss/rss.html' },
  { name: 'MarketWatch',      url: 'https://feeds.marketwatch.com/marketwatch/topstories/' },
  { name: 'Yahoo Finance',    url: 'https://finance.yahoo.com/news/rssindex' },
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

// ── 翻訳（MyMemory 無料API） ──────────────────────────────────────

async function translate(text) {
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|ja`;
    const res  = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const json = await res.json();
    return json.responseData?.translatedText ?? text;
  } catch {
    return text;
  }
}

async function translateAll(items) {
  return Promise.all(
    items.map(async item => ({
      ...item,
      titleJa: await translate(item.title),
    }))
  );
}

// ── ニュース取得 ──────────────────────────────────────────────────

async function fetchNews() {
  const items = [];
  const results = await Promise.allSettled(
    NEWS_FEEDS.map(async feed => {
      const url = PROXY + encodeURIComponent(feed.url);
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      const text = await res.text();
      const parser = new DOMParser();
      const doc = parser.parseFromString(text, 'text/xml');
      return Array.from(doc.querySelectorAll('item')).slice(0, 4).map(item => ({
        source: feed.name,
        title: item.querySelector('title')?.textContent?.trim() ?? '',
        link:  item.querySelector('link')?.textContent?.trim() ?? '',
        date:  item.querySelector('pubDate')?.textContent?.trim() ?? '',
      }));
    })
  );
  results.forEach(r => { if (r.status === 'fulfilled') items.push(...r.value); });
  return items.filter(i => i.title).slice(0, 12);
}

// ── サマリーテキスト生成 ──────────────────────────────────────────

async function buildSummary(newsItems = []) {
  // 相場状況
  const marketLines = [];
  for (const idx of INDICES) {
    const result = allData[idx.symbol];
    if (!result) continue;
    const meta  = result.meta;
    const closes = result.indicators.quote[0].close.filter(Boolean);
    const current   = meta.regularMarketPrice ?? closes.at(-1);
    const prevClose = meta.chartPreviousClose  ?? closes.at(-2);
    const change    = current - prevClose;
    const pct       = (change / prevClose) * 100;
    const dir       = change >= 0 ? '上昇' : '下落';
    marketLines.push(
      `<span class="${change>=0?'up':'down'}">${idx.name}</span> ${fmt(current,idx.id)}（前日比 ${change>=0?'+':''}${pct.toFixed(2)}%）`
    );
  }

  // VIX 解釈
  const vixResult = allData['^VIX'];
  let vixLine = '';
  if (vixResult) {
    const vix = vixResult.meta.regularMarketPrice ?? vixResult.indicators.quote[0].close.filter(Boolean).at(-1);
    let sentiment, color;
    if      (vix < 15) { sentiment = '低ボラティリティ・安定';  color = 'var(--green)'; }
    else if (vix < 25) { sentiment = 'やや警戒';               color = '#d97706'; }
    else if (vix < 35) { sentiment = '不安定・高ボラティリティ'; color = 'var(--red)'; }
    else               { sentiment = '極度の恐怖（VIX 35超）';  color = 'var(--red)'; }
    vixLine = `<span style="font-weight:600">VIX ${vix.toFixed(2)}</span> ─ <span style="color:${color}">${sentiment}</span>`;
  }

  // 考察：相場の方向性からキーワードを推定してニュースを絞り込む
  const spxResult = allData['^GSPC'];
  let analysisHtml = '';
  if (spxResult && newsItems.length > 0) {
    const spxChange = (spxResult.meta.regularMarketPrice - spxResult.meta.chartPreviousClose) / spxResult.meta.chartPreviousClose * 100;
    const vix = vixResult?.meta.regularMarketPrice ?? 20;

    // 相場状況に応じたコンテキスト
    let context = '';
    if      (spxChange >  1.5) context = '株式市場は大幅上昇。リスクオン相場の様相。';
    else if (spxChange >  0.3) context = '株式市場はやや上昇。堅調な推移。';
    else if (spxChange > -0.3) context = '株式市場はほぼ横ばい。方向感に欠ける展開。';
    else if (spxChange > -1.5) context = '株式市場はやや下落。リスク回避の動き。';
    else                        context = '株式市場は大幅下落。リスクオフ相場。';
    if (vix > 25) context += ' VIXが高水準で投資家心理は不安定。';

    const keywordMap = {
      up:   ['fed','rate','earnings','jobs','gdp','inflation','growth','rally','gain','rise','record','strong','economy','ai','tech'],
      down: ['tariff','recession','war','crisis','selloff','decline','fall','concern','risk','inflation','deficit','debt','uncertainty'],
    };
    const dir = spxChange >= 0 ? 'up' : 'down';
    const keywords = keywordMap[dir];

    const relevant = newsItems.filter(n =>
      keywords.some(k => n.title.toLowerCase().includes(k))
    ).slice(0, 5);
    const display = relevant.length >= 2 ? relevant : newsItems.slice(0, 5);

    const translated = await translateAll(display);
    const newsHtml = translated.map(n =>
      `<li>
        <a href="${n.link}" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:none;font-weight:500">${n.titleJa}</a>
        <div style="color:var(--muted);font-size:0.75rem;margin-top:2px">${n.title} — ${n.source}</div>
      </li>`
    ).join('');

    analysisHtml = `
      <div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--border)">
        <div style="font-weight:600;margin-bottom:6px">💡 変化要因の考察</div>
        <div style="margin-bottom:10px;color:var(--muted);font-size:0.9rem">${context}</div>
        <ul style="list-style:none;display:flex;flex-direction:column;gap:6px">${newsHtml}</ul>
      </div>`;
  }

  document.getElementById('summary-text').innerHTML = `
    <div style="display:flex;flex-wrap:wrap;gap:12px;margin-bottom:10px">
      ${marketLines.map(l => `<span style="background:var(--bg);padding:4px 10px;border-radius:6px;font-size:0.85rem">${l}</span>`).join('')}
    </div>
    ${vixLine}
    ${analysisHtml}
  `;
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

  const newsItems = await fetchNews();
  await buildSummary(newsItems);
  drawChart(activeSymbol);

  const now = new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
  document.getElementById('last-updated').textContent = `最終更新: ${now} JST`;
  document.getElementById('last-updated').classList.remove('loading');
}

// 初回読み込み + 60秒ごとに自動更新
loadAll();
setInterval(loadAll, 60_000);
