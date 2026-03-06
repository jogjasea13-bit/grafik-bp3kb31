console.log("APP.JS ✅ (chart variatif + target 2026 + bar warna) 2026-03-05-FULL");

const elTabs = document.getElementById("tabs");
const elTitle = document.getElementById("reportTitle");
const elIndicator = document.getElementById("indicator");

// ✅ tambahan
const elChartType = document.getElementById("chartType");
const elShowTarget = document.getElementById("showTarget");

const elTotalLabel = document.getElementById("totalLabel");
const elTotalValue = document.getElementById("totalValue");
const elAvgValue = document.getElementById("avgValue");
const elMaxValue = document.getElementById("maxValue");
const elMinValue = document.getElementById("minValue");
const elRowsValue = document.getElementById("rowsValue");

const elExtraNotes = document.getElementById("extraNotes");
const elTable = document.getElementById("dataTable");
const elDownload = document.getElementById("downloadCsv");

let currentSheetName = null;
let currentMeta = null;
let currentTable = null;
let aborter = null;

function fmtInt(x){
  if (x === null || x === undefined || Number.isNaN(x)) return "-";
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(x);
}
function fmtFloat(x){
  if (x === null || x === undefined || Number.isNaN(x)) return "-";
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(x);
}

// ✅ warna variatif per batang
function genColors(n){
  const out = [];
  for (let i = 0; i < (n || 0); i++){
    const hue = Math.round((i * 360) / Math.max(1, n));
    out.push(`hsl(${hue}, 70%, 55%)`);
  }
  return out;
}

/** =========================
 *  Notes (optional)
 *  ========================= */
function buildKeteranganInstusi(){
  return `
    <h3 style="margin-top:14px;">📝 Keterangan</h3>
    <div class="note-box">
      <b>Ket:</b><br/>
      • <b>BKB</b>: Bina Keluarga Balita<br/>
      • <b>BKR</b>: Bina Keluarga Remaja<br/>
      • <b>BKL</b>: Bina Keluarga Lansia<br/>
      • <b>UPPKA</b>: Usaha Peningkatan Pendapatan Keluarga Akseptor<br/>
      • <b>PIK-R/M</b>: Pusat Informasi dan Konseling Remaja/Mahasiswa
    </div>
  `;
}
function buildKetMetodeKontrasepsi(){
  return `
    <h3 style="margin-top:14px;">🧾 Keterangan</h3>
    <div class="note-box">
      <b>Ket:</b><br/>
      - <b>MKJP</b> = IUD, MOW, MOP, implan<br/>
      - <b>Non MKJP</b> = pil, suntik, dan kondom<br/>
      - <b>KB Pria</b> = MOP dan kondom<br/>
      - <b>KB Wanita</b> = IUD, MOW, implan, suntik, pil
    </div>
  `;
}
function buildKeteranganKBAktif(){
  return `
    <h3 style="margin-top:14px;">🧾 Ringkasan & Keterangan</h3>
    <div class="note-box">
      <b>Ringkasan:</b><br/>
      • <b>Peserta MKJP</b> : 13.361 atau 32,03%<br/>
      • <b>Peserta non MKJP</b> : 28.353 atau 67,97%<br/>
      • <b>KB Pria</b> : 10.965 atau 26,29%<br/>
      • <b>KB Wanita</b> : 30.749 atau 73,71%<br/><br/>
      <b>Ket:</b><br/>
      - <b>MKJP</b> = IUD, MOW, MOP, implan<br/>
      - <b>Non MKJP</b> = pil, suntik, kondom<br/>
      - <b>KB Pria</b> = MOP dan kondom<br/>
      - <b>KB Wanita</b> = IUD, IOW, implan, suntik, pil
    </div>
  `;
}

function applyNotes(sheetName, meta){
  elExtraNotes.innerHTML = "";
  const n = String(sheetName || "").trim().toLowerCase();

  if (n === "instusi akb di masyarakat"){
    elExtraNotes.innerHTML = buildKeteranganInstusi();
    return;
  }
  if (n === "peserta kb aktif"){
    elExtraNotes.innerHTML = buildKeteranganKBAktif();
    return;
  }

  const cat = (meta?.cat_col || "").toUpperCase();
  const cols = (meta?.columns || []).map(c => String(c).toUpperCase());
  const isKontrasepsi =
    cat.includes("METODE") || cat.includes("KONTRASEP") ||
    cols.some(c => c.includes("PEROLEHAN") || c.includes("PERSENTASE") || c.includes("PRESENTASE") || c.includes("%"));

  if (isKontrasepsi){
    elExtraNotes.innerHTML = buildKetMetodeKontrasepsi();
  }
}

/** =========================
 *  Fetch helper
 *  ========================= */
async function fetchJSON(url, signal){
  const sep = url.includes("?") ? "&" : "?";
  const full = url + sep + "_ts=" + Date.now();

  const res = await fetch(full, { cache: "no-store", signal });

  if (!res.ok){
    const t = await res.text().catch(()=> "");
    throw new Error(`HTTP ${res.status} ${res.statusText} :: ${t.slice(0, 300)}`);
  }

  return await res.json();
}

async function fetchSheets(signal){
  const json = await fetchJSON("/api/sheets", signal);
  return json.sheets || [];
}
async function fetchMeta(sheetName, signal){
  return await fetchJSON(`/api/meta/${encodeURIComponent(sheetName)}`, signal);
}
async function fetchChart(sheetName, y, signal){
  return await fetchJSON(`/api/chart/${encodeURIComponent(sheetName)}?y=${encodeURIComponent(y)}`, signal);
}
async function fetchTable(sheetName, signal){
  return await fetchJSON(`/api/table/${encodeURIComponent(sheetName)}`, signal);
}

/** =========================
 *  UI render
 *  ========================= */
function renderTabs(sheetNames){
  elTabs.innerHTML = "";
  sheetNames.forEach((name, idx) => {
    const btn = document.createElement("div");
    btn.className = "tab" + (idx === 0 ? " active" : "");
    btn.textContent = name;
    btn.dataset.sheet = name;
    btn.onclick = () => selectSheet(btn.dataset.sheet);
    elTabs.appendChild(btn);
  });
}
function setActiveTab(sheetName){
  [...elTabs.children].forEach((t) => {
    t.classList.toggle("active", t.dataset.sheet === sheetName);
  });
}

function setIndicatorOptions(numCols, indicatorLabels){
  elIndicator.innerHTML = "";

  if (!numCols || !numCols.length){
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "Tidak ada indikator";
    opt.selected = true;
    elIndicator.appendChild(opt);
    return;
  }

  numCols.forEach((colName, idx) => {
    const opt = document.createElement("option");
    opt.value = colName;
    opt.textContent = (indicatorLabels && indicatorLabels[colName]) ? indicatorLabels[colName] : colName;
    if (idx === 0) opt.selected = true;
    elIndicator.appendChild(opt);
  });
}

function renderChart(x, vals, yLabel, target2026){
  const chartType = (elChartType?.value || "bar").toLowerCase();
  const showTarget = !!(elShowTarget?.checked);

  const labels = x || [];
  const values = vals || [];
  const colors = genColors(labels.length);

  let trace;

  if (chartType === "pie"){
    trace = {
      type: "pie",
      labels,
      values,
      textinfo: "label+percent",
      hovertemplate: "%{label}<br>%{value}<extra></extra>",
      marker: { colors }
    };
  } else if (chartType === "barh"){
    trace = {
      type: "bar",
      orientation: "h",
      y: labels,
      x: values,
      text: values.map(v => fmtInt(v)),
      textposition: "outside",
      cliponaxis: false,
      marker: { color: colors }
    };
  } else if (chartType === "line"){
    trace = {
      type: "scatter",
      mode: "lines+markers",
      x: labels,
      y: values,
      hovertemplate: "%{x}<br>%{y}<extra></extra>"
    };
  } else if (chartType === "area"){
    trace = {
      type: "scatter",
      mode: "lines",
      fill: "tozeroy",
      x: labels,
      y: values,
      hovertemplate: "%{x}<br>%{y}<extra></extra>"
    };
  } else if (chartType === "scatter"){
    trace = {
      type: "scatter",
      mode: "markers",
      x: labels,
      y: values,
      hovertemplate: "%{x}<br>%{y}<extra></extra>"
    };
  } else {
    trace = {
      type: "bar",
      x: labels,
      y: values,
      text: values.map(v => fmtInt(v)),
      textposition: "outside",
      cliponaxis: false,
      marker: { color: colors }
    };
  }

  const layout = {
    margin: {l: 10, r: 10, t: 10, b: 90},
    xaxis: { title: "" },
    yaxis: { title: yLabel || "" },
    showlegend: false
  };

  const canHaveTargetLine = ["bar", "barh", "line", "area", "scatter"].includes(chartType);
  if (showTarget && canHaveTargetLine && target2026 !== null && target2026 !== undefined && !Number.isNaN(target2026)){
    if (chartType === "barh"){
      layout.shapes = [{
        type: "line",
        xref: "x",
        yref: "paper",
        x0: target2026,
        x1: target2026,
        y0: 0,
        y1: 1,
        line: { width: 2, dash: "dash" }
      }];
      layout.annotations = [{
        xref: "x",
        yref: "paper",
        x: target2026,
        y: 1.02,
        showarrow: false,
        text: `Target 2026: ${fmtFloat(target2026)}`
      }];
    } else {
      layout.shapes = [{
        type: "line",
        xref: "paper",
        yref: "y",
        x0: 0,
        x1: 1,
        y0: target2026,
        y1: target2026,
        line: { width: 2, dash: "dash" }
      }];
      layout.annotations = [{
        xref: "paper",
        yref: "y",
        x: 1,
        y: target2026,
        xanchor: "right",
        yanchor: "bottom",
        showarrow: false,
        text: `Target 2026: ${fmtFloat(target2026)}`
      }];
    }
  }

  Plotly.newPlot("chart", [trace], layout, {displayModeBar: true, responsive: true});
}

function renderMetrics(m, yLabel){
  elTotalLabel.textContent = `Total ${yLabel || ""}`.trim();
  elTotalValue.textContent = fmtInt(m?.total);
  elAvgValue.textContent = fmtFloat(m?.avg);
  elMaxValue.textContent = fmtInt(m?.max);
  elMinValue.textContent = fmtInt(m?.min);
  elRowsValue.textContent = new Intl.NumberFormat("id-ID").format(m?.n ?? 0);
}

function renderTable(rows, columns){
  if (!rows || !rows.length){
    elTable.innerHTML = "<tr><td>Tidak ada data</td></tr>";
    return;
  }
  const cols = (columns && columns.length) ? columns : Object.keys(rows[0]);

  const thead = `<thead><tr>${cols.map(c=>`<th>${c}</th>`).join("")}</tr></thead>`;
  const tbody = `<tbody>${
    rows.map(r => `<tr>${cols.map(c=>`<td>${(r[c] ?? "")}</td>`).join("")}</tr>`).join("")
  }</tbody>`;

  elTable.innerHTML = thead + tbody;
}

function downloadCSV(rows, columns, filename){
  if (!rows || !rows.length) return;

  const cols = (columns && columns.length) ? columns : Object.keys(rows[0]);
  const esc = (v) => `"${String(v ?? "").replaceAll('"','""')}"`;
  const csv = [
    cols.map(esc).join(","),
    ...rows.map(r => cols.map(c => esc(r[c])).join(","))
  ].join("\n");

  const blob = new Blob([csv], {type:"text/csv;charset=utf-8;"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename || "data.csv";
  a.click();
  URL.revokeObjectURL(url);
}

/** =========================
 *  Chart update (API)
 *  ========================= */
async function updateChartAndMetrics(signal){
  if (!currentSheetName || !currentMeta) return;

  const y = elIndicator.value;
  if (!y){
    renderMetrics({total:null,avg:null,max:null,min:null,n:0}, "");
    Plotly.newPlot("chart", [], {margin:{l:10,r:10,t:10,b:10}}, {displayModeBar:false, responsive:true});
    return;
  }

  const payload = await fetchChart(currentSheetName, y, signal);
  if (payload?.error){
    alert(payload.error);
    return;
  }

  renderMetrics(payload.metrics, payload.y_label);
  renderChart(payload.x, payload.vals, payload.y_label, payload.target_2026);
}

/** =========================
 *  SELECT SHEET
 *  ========================= */
async function selectSheet(sheetName){
  try{
    if (aborter) aborter.abort();
    aborter = new AbortController();
    const { signal } = aborter;

    currentSheetName = sheetName;

    console.log("SELECT SHEET =>", currentSheetName);

    setActiveTab(currentSheetName);
    elTitle.textContent = `Laporan ${currentSheetName}`;

    elTable.innerHTML = "<tr><td>Memuat data tabel...</td></tr>";
    elDownload.onclick = null;

    currentMeta = await fetchMeta(currentSheetName, signal);
    if (currentMeta?.error){
      elTable.innerHTML = "<tr><td>Gagal ambil meta</td></tr>";
      alert(currentMeta.error);
      return;
    }

    setIndicatorOptions(currentMeta.num_cols || [], currentMeta.indicator_labels || {});
    applyNotes(currentSheetName, currentMeta);

    await updateChartAndMetrics(signal);

    currentTable = await fetchTable(currentSheetName, signal);
    if (currentTable?.error){
      console.error("API table error:", currentTable.error);
      elTable.innerHTML = "<tr><td>Gagal ambil data tabel</td></tr>";
      return;
    }

    renderTable(currentTable.rows || [], currentTable.columns || []);
    elDownload.onclick = () => downloadCSV(
      currentTable.rows || [],
      currentTable.columns || [],
      `${currentSheetName}.csv`
    );

  } catch (e){
    if (e?.name === "AbortError") return;
    console.error("JS ERROR:", e);
    elTable.innerHTML = "<tr><td>Error JS (lihat Console)</td></tr>";
  }
}

elIndicator.addEventListener("change", async () => {
  if (!aborter) return;
  await updateChartAndMetrics(aborter.signal);
});

// ✅ chart type change
if (elChartType){
  elChartType.addEventListener("change", async () => {
    if (!aborter) return;
    await updateChartAndMetrics(aborter.signal);
  });
}

// ✅ show target toggle
if (elShowTarget){
  elShowTarget.addEventListener("change", async () => {
    if (!aborter) return;
    await updateChartAndMetrics(aborter.signal);
  });
}

(async function init(){
  try{
    const sheets = await fetchSheets();
    console.log("SHEETS:", sheets);

    if (!sheets.length){
      elTabs.innerHTML = "<div class='tab active'>Tidak ada sheet</div>";
      return;
    }

    renderTabs(sheets);
    await selectSheet(sheets[0]);

  } catch(e){
    console.error("INIT ERROR:", e);
    elTabs.innerHTML = "<div class='tab active'>Gagal load (lihat Console)</div>";
  }
})();