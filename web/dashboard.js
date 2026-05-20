// Utility functions for Llama Compare dashboard

function fmtNum(n) {
  return Number(n).toLocaleString();
}

function fmtDur(s) {
  var n = Number(s);
  if (n < 1) return (n * 1000).toFixed(1) + 'ms';
  return n.toFixed(1) + 's';
}

function fmtSize(b) {
  var n = Number(b);
  if (!n || isNaN(n)) return '-';
  if (n < 1024) return n + 'B';
  if (n < 1048576) return (n / 1024).toFixed(1) + 'KB';
  return (n / 1048576).toFixed(1) + 'MB';
}

function fmtRate(r) {
  var n = Number(r);
  if (!n || isNaN(n)) return 'N/A';
  return n.toFixed(1) + ' tok/s';
}

function statusClass(s) {
  s = (s || '').toLowerCase();
  if (s === 'success') return 'status-success';
  if (s === 'failure') return 'status-failure';
  return 'status-skipped';
}

function escHtml(s) {
  var d = document.createElement('div');
  d.appendChild(document.createTextNode(s));
  return d.innerHTML;
}
// ============================================================
// State
// ============================================================
let allRows = [];
let filteredRows = [];
let jobs = {};
let compareSelections = new Map();
let charts = {};

const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const el = (tag, cls, html) => {const e=document.createElement(tag);if(cls)e.className=cls;if(html!==undefined)e.innerHTML=html;return e};

// ============================================================
// Load & Parse CSV
// ============================================================
async function loadData(){
  const statusEl = $('#data-status');
  statusEl.textContent = 'Loading...';

  try{
    const res = await fetch('results/benchmark-results.csv?_t=' + Date.now());
    if(!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const parsed = Papa.parse(text, {header:true,skipEmptyLines:true,dynamicTyping:false});

    if(!parsed.data || parsed.data.length === 0){showEmpty();return}

    allRows = parsed.data.filter(r => r.run_id && r.model);
    if(allRows.length === 0){showEmpty();return}

    allRows.forEach((r,i) => {
      r._idx = i;
      r.duration = parseFloat(r.duration) || 0;
      r.eval_rate = parseFloat(r.eval_rate) || 0;
      r.eval_count = parseInt(r.eval_count) || 0;
      r.total_duration_ms = parseFloat(r.total_duration_ms) || 0;
      r.eval_duration_ms = parseFloat(r.eval_duration_ms) || 0;
      r.prompt_eval_count = parseInt(r.prompt_eval_count) || 0;
      r.prompt_eval_rate = parseFloat(r.prompt_eval_rate) || 0;
      r.prompt_eval_duration_ms = parseFloat(r.prompt_eval_duration_ms) || 0;
      r.load_duration_ms = parseFloat(r.load_duration_ms) || 0;
      r.output_size = parseInt(r.output_size) || 0;
    });

    // Sort by run descending
    allRows.sort((a,b) => (b.run_id||'').localeCompare(a.run_id||''));

    groupJobs();
    populateFilters();
    applyFilters();
    statusEl.textContent = `${allRows.length} results · ${Object.keys(jobs).length} runs`;
  }catch(e){
    console.error(e);
    statusEl.textContent = 'Error loading CSV';
    showEmpty();
  }
}

function showEmpty(){
  $('#summary-cards').innerHTML = '';
  renderSummary(); // renders empty state via cards
  $('#jobs-container').innerHTML = '';
  $('#empty-state').style.display = 'block';
  $('#data-status').textContent = 'No data';
  $('#run-count').textContent = '';
}

function groupJobs(){
  jobs = {};
  allRows.forEach(r => {
    const id = r.run_id || 'unknown';
    if(!jobs[id]) jobs[id] = {rows:[], date: r.date||'', time: r.time||''};
    jobs[id].rows.push(r);
  });
}

// ============================================================
// Filters
// ============================================================
function populateFilters(){
  const models = [...new Set(allRows.map(r=>r.model))].sort();
  const prompts = [...new Set(allRows.map(r=>r.prompt))].sort();
  const statuses = [...new Set(allRows.map(r=>r.status))].sort();
  const runs = Object.keys(jobs).sort().reverse();

  populateSelect('#filter-model', models);
  populateSelect('#filter-prompt', prompts);
  populateSelect('#filter-status', statuses);
  populateSelect('#filter-run', runs);
}

function populateSelect(selId, values){
  const sel = $(selId);
  const cur = sel.value;
  sel.innerHTML = '<option value="">All</option>';
  values.forEach(v => {
    const o = document.createElement('option');
    o.value = v; o.textContent = v;
    sel.appendChild(o);
  });
  if(cur) sel.value = cur;
}

function applyFilters(){
  const fModel = $('#filter-model').value;
  const fPrompt = $('#filter-prompt').value;
  const fStatus = $('#filter-status').value;
  const fRun = $('#filter-run').value;
  const fSearch = ($('#search-input').value || '').toLowerCase();

  filteredRows = allRows.filter(r => {
    if(fModel && r.model !== fModel) return false;
    if(fPrompt && r.prompt !== fPrompt) return false;
    if(fStatus && r.status !== fStatus) return false;
    if(fRun && r.run_id !== fRun) return false;
    if(fSearch && !matchSearch(r, fSearch)) return false;
    return true;
  });

  groupJobsFiltered();
  renderSummary();
  renderCharts();
  renderJobs();
  updateRunCount();
}

function matchSearch(r, term){
  return (r.model||'').toLowerCase().includes(term)
    || (r.prompt||'').toLowerCase().includes(term)
    || (r.status||'').toLowerCase().includes(term)
    || (r.run_id||'').toLowerCase().includes(term)
    || (r.date||'').includes(term);
}

function groupJobsFiltered(){
  jobs = {};
  filteredRows.forEach(r => {
    const id = r.run_id || 'unknown';
    if(!jobs[id]) jobs[id] = {rows:[], date: r.date||'', time: r.time||''};
    jobs[id].rows.push(r);
  });
}

// ============================================================
// Summary Cards
// ============================================================
function renderSummary(){
  const totalRuns = filteredRows.length;
  const successRuns = filteredRows.filter(r => r.status === 'success').length;
  const successRate = totalRuns ? (successRuns/totalRuns*100).toFixed(1) : 0;
  const avgDur = totalRuns ? filteredRows.reduce((s,r)=>s+r.duration,0)/totalRuns : 0;
  const models = [...new Set(filteredRows.map(r=>r.model))];
  const totalTokens = filteredRows.reduce((s,r)=>s+r.eval_count,0);
  const totalJobs = Object.keys(jobs).length;
  const lastRun = allRows.length ? allRows[0].run_id : null;

  const cards = [
    {label:'Total Runs', value:fmtNum(totalRuns)},
    {label:'Jobs', value:fmtNum(totalJobs)},
    {label:'Success Rate', value:successRate+'%', sub:successRuns+'/'+totalRuns},
    {label:'Avg Duration', value:fmtDur(avgDur)},
    {label:'Models', value:models.length, sub:models.join(', ')},
    {label:'Total Tokens', value:fmtNum(totalTokens)},
  ];

  if(lastRun && allRows.length > 0){
    const lastJob = jobs[lastRun];
    const n = lastJob ? lastJob.rows.length : 0;
    cards.unshift({label:'Last Run', value:lastRun, sub:n+' result'+(n!==1?'s':''), highlight:true});
  }

  $('#summary-cards').innerHTML = cards.map(c => `
    <div class="card${c.highlight?' highlight':''} fade-in">
      <div class="label">${c.label}</div>
      <div class="value">${c.value}</div>
      ${c.sub ? `<div class="sub">${escHtml(c.sub)}</div>` : ''}
    </div>
  `).join('');
}

function updateRunCount(){
  const n = Object.keys(jobs).length;
  $('#run-count').textContent = n ? `· ${n} job${n!==1?'s':''}` : '';
}

// ============================================================
// Charts
// ============================================================
function renderCharts(){
  renderDurationChart();
  renderStatusChart();
  renderEvalRateChart();
  renderTokensChart();
}

function renderDurationChart(){
  const ctx = document.getElementById('chart-duration').getContext('2d');
  const modelDurs = {};
  filteredRows.forEach(r => {
    if(r.status !== 'success') return;
    if(!modelDurs[r.model]) modelDurs[r.model] = [];
    modelDurs[r.model].push(r.duration);
  });
  const labels = Object.keys(modelDurs).sort();
  const data = labels.map(m => modelDurs[m].reduce((a,b)=>a+b,0)/modelDurs[m].length);

  destroyChart('duration');
  charts.duration = new Chart(ctx, {
    type:'bar',
    data:{labels, datasets:[{
      label:'Avg Duration (s)',
      data,
      backgroundColor:'rgba(59,130,246,.7)',
      borderColor:'#3b82f6',
      borderWidth:1,
      borderRadius:4,
    }]},
    options:{
      responsive:true,maintainAspectRatio:false,
      plugins:{legend:{display:false}},
      scales:{
        y:{beginAtZero:true,grid:{color:'rgba(148,163,184,.1)'},ticks:{color:'#94a3b8'}},
        x:{grid:{display:false},ticks:{color:'#94a3b8',maxRotation:45}}
      }
    }
  });
}

function renderStatusChart(){
  const ctx = document.getElementById('chart-status').getContext('2d');
  const counts = {};
  filteredRows.forEach(r => {
    const s = r.status || 'unknown';
    counts[s] = (counts[s]||0)+1;
  });
  const labels = Object.keys(counts);
  const data = Object.values(counts);
  const colors = {success:'rgba(34,197,94,.7)',failure:'rgba(239,68,68,.7)',skipped:'rgba(234,179,8,.7)',download_failed:'rgba(168,85,247,.7)'};
  const bg = labels.map(l => colors[l]||'rgba(100,116,139,.7)');

  destroyChart('status');
  charts.status = new Chart(ctx, {
    type:'doughnut',
    data:{labels, datasets:[{data,backgroundColor:bg,borderWidth:0}]},
    options:{
      responsive:true,maintainAspectRatio:false,
      plugins:{
        legend:{
          position:'bottom',
          labels:{color:'#94a3b8',padding:10,font:{size:11}}
        }
      },
      cutout:'60%',
    }
  });
}

function renderEvalRateChart(){
  const ctx = document.getElementById('chart-evalrate').getContext('2d');
  const modelRates = {};
  filteredRows.forEach(r => {
    if(r.status !== 'success' || !r.eval_rate) return;
    if(!modelRates[r.model]) modelRates[r.model] = [];
    modelRates[r.model].push(r.eval_rate);
  });
  const labels = Object.keys(modelRates).sort();
  const data = labels.map(m => modelRates[m].reduce((a,b)=>a+b,0)/modelRates[m].length);

  destroyChart('evalrate');
  charts.evalrate = new Chart(ctx, {
    type:'bar',
    data:{labels, datasets:[{
      label:'Avg Eval Rate (tok/s)',
      data,
      backgroundColor:'rgba(168,85,247,.7)',
      borderColor:'#a855f7',
      borderWidth:1,
      borderRadius:4,
    }]},
    options:{
      responsive:true,maintainAspectRatio:false,
      plugins:{legend:{display:false}},
      scales:{
        y:{beginAtZero:true,grid:{color:'rgba(148,163,184,.1)'},ticks:{color:'#94a3b8'}},
        x:{grid:{display:false},ticks:{color:'#94a3b8',maxRotation:45}}
      }
    }
  });
}

function renderTokensChart(){
  const ctx = document.getElementById('chart-tokens').getContext('2d');
  const modelTokens = {};
  filteredRows.forEach(r => {
    if(r.status !== 'success' || !r.eval_count) return;
    modelTokens[r.model] = (modelTokens[r.model]||0) + r.eval_count;
  });
  const labels = Object.keys(modelTokens).sort();
  const data = labels.map(m => modelTokens[m]);

  destroyChart('tokens');
  charts.tokens = new Chart(ctx, {
    type:'bar',
    data:{labels, datasets:[{
      label:'Total Tokens',
      data,
      backgroundColor:'rgba(34,197,94,.6)',
      borderColor:'#22c55e',
      borderWidth:1,
      borderRadius:4,
    }]},
    options:{
      responsive:true,maintainAspectRatio:false,
      plugins:{legend:{display:false}},
      scales:{
        y:{beginAtZero:true,grid:{color:'rgba(148,163,184,.1)'},ticks:{color:'#94a3b8'}},
        x:{grid:{display:false},ticks:{color:'#94a3b8',maxRotation:45}}
      }
    }
  });
}

function destroyChart(name){
  if(charts[name]){charts[name].destroy();delete charts[name]}
}

// ============================================================
// Jobs Table
// ============================================================
function renderJobs(){
  const container = $('#jobs-container');
  const runIds = Object.keys(jobs).sort().reverse();

  if(runIds.length === 0){
    container.innerHTML = '<div class="empty-state"><p>No results match your filters.</p></div>';
    return;
  }

  container.innerHTML = '';
  compareSelections.clear();

  runIds.forEach(runId => {
    const job = jobs[runId];
    const rows = job.rows;
    const models = [...new Set(rows.map(r=>r.model))];
    const prompts = [...new Set(rows.map(r=>r.prompt))];
    const successes = rows.filter(r=>r.status==='success').length;
    const totalDur = rows.reduce((s,r)=>s+r.duration,0);

    const group = el('div','job-group');
    group.dataset.runId = runId;

    const header = el('div','job-header');
    header.innerHTML = `
      <span class="chevron">&#9654;</span>
      <div>
        <div class="run-id">${escHtml(runId)}</div>
        <div class="run-meta">${escHtml(job.date||'')} ${escHtml(job.time||'')}</div>
      </div>
      <div class="run-summary">
        <span>${rows.length} results</span>
        <span>${successes} OK</span>
        <span>${fmtDur(totalDur)} total</span>
        <span>${models.length} models</span>
        <span>${prompts.length} prompts</span>
      </div>
    `;

    const body = el('div','job-body');
    const table = buildTable(rows, runId);
    body.appendChild(table);

    const compareBar = el('div','compare-bar');
    compareBar.innerHTML = `
      <span class="count" id="cmp-count-${runId}">0 selected</span>
      <button class="btn-compare" id="cmp-btn-${runId}" disabled>Compare Selected</button>
    `;
    body.appendChild(compareBar);

    const cmpBtn = body.querySelector('.btn-compare');
    if(cmpBtn) cmpBtn.addEventListener('click', () => openCompare(runId));

    header.addEventListener('click', (e) => {
      if(e.target.closest('.btn-icon') || e.target.closest('.btn-compare') || e.target.tagName==='INPUT') return;
      header.classList.toggle('expanded');
      body.classList.toggle('expanded');
    });

    group.appendChild(header);
    group.appendChild(body);
    container.appendChild(group);
  });
}

function buildTable(rows, runId){
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  thead.innerHTML = `
    <tr>
      <th style="width:30px"><input type="checkbox" id="cmp-all-${runId}" title="Select all for compare"></th>
      <th>Model</th>
      <th>Prompt</th>
      <th>Status</th>
      <th>Duration</th>
      <th>TOK/s</th>
      <th>Eval Count</th>
      <th>Size</th>
      <th>Actions</th>
    </tr>
  `;
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  rows.forEach(r => {
    const tr = document.createElement('tr');
    const idx = r._idx;
    const isSelected = compareSelections.has(idx);
    tr.dataset.status = r.status;

    tr.innerHTML = `
      <td><input type="checkbox" class="cmp-check" data-idx="${idx}" ${isSelected?'checked':''}></td>
      <td><span class="model-badge">${escHtml(r.model)}</span></td>
      <td><span class="prompt-badge">${escHtml(r.prompt)}</span></td>
      <td><span class="${statusClass(r.status)}">${escHtml(r.status)}</span></td>
      <td>${fmtDur(r.duration)}</td>
      <td>${fmtRate(r.eval_rate)}</td>
      <td>${r.eval_count ? fmtNum(r.eval_count) : '-'}</td>
      <td>${r.output_size ? fmtSize(r.output_size) : '-'}</td>
      <td><button class="btn-icon view-btn" data-idx="${idx}">View</button></td>
    `;
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);

  // "Select All" checkbox
  const selectAll = table.querySelector(`#cmp-all-${runId}`);
  if(selectAll){
    selectAll.addEventListener('change', () => {
      const checks = table.querySelectorAll('.cmp-check');
      checks.forEach(c => {
        c.checked = selectAll.checked;
        const i = parseInt(c.dataset.idx);
        if(selectAll.checked) compareSelections.set(i, true);
        else compareSelections.delete(i);
      });
      updateCompareBar(runId, rows);
    });
  }

  // Individual checkboxes
  table.querySelectorAll('.cmp-check').forEach(cb => {
    cb.addEventListener('change', () => {
      const i = parseInt(cb.dataset.idx);
      if(cb.checked) compareSelections.set(i, true);
      else compareSelections.delete(i);
      updateCompareBar(runId, rows);
    });
  });

  // View buttons
  table.querySelectorAll('.view-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const i = parseInt(btn.dataset.idx);
      showPopover(i, btn);
    });
  });

  // Sync "Select All" initial state
  const checks = table.querySelectorAll('.cmp-check');
  if(selectAll && checks.length > 0){
    const allChecked = [...checks].every(c => c.checked);
    selectAll.checked = allChecked;
  }

  return table;
}

function updateCompareBar(runId, rows){
  const countSpan = document.querySelector(`#cmp-count-${runId}`);
  const btn = document.querySelector(`#cmp-btn-${runId}`);
  if(!countSpan || !btn) return;

  const selected = rows.filter(r => compareSelections.has(r._idx));
  countSpan.textContent = `${selected.length} selected`;

  if(selected.length >= 2){
    const prompts = [...new Set(selected.map(r=>r.prompt))];
    btn.disabled = prompts.length !== 1;
    btn.title = prompts.length !== 1 ? 'Select results with the same prompt to compare' : '';
  } else {
    btn.disabled = true;
    btn.title = 'Select at least 2 results to compare';
  }
}

// ============================================================
// Popover (quick view)
// ============================================================
let popoverIdx = -1;

function showPopover(idx, btn){
  const r = allRows[idx];
  if(!r) return;

  popoverIdx = idx;
  const popover = $('#popover');

  // Position near the button
  const rect = btn.getBoundingClientRect();
  const popW = 480;
  let top = rect.bottom + 4;
  let left = Math.max(8, Math.min(rect.left, window.innerWidth - popW - 8));

  // Keep popover within viewport
  const maxPopH = window.innerHeight * 0.7 + 40;
  if (top + maxPopH > window.innerHeight) {
    top = Math.max(8, window.innerHeight - maxPopH - 4);
  }

  popover.style.top = top + 'px';
  popover.style.left = left + 'px';

  popover.querySelector('.popover-title').textContent = `${r.model} · ${r.prompt}`;
  popover.classList.add('open');

  popover.querySelector('.popover-title').textContent = `${r.model} · ${r.prompt}`;
  popover.classList.add('open');

  const outputEl = $('#popover-output');
  outputEl.textContent = 'Loading...';

  fetch(r.output_file).then(res => {
    if(!res.ok) throw new Error(String(res.status));
    return res.text();
  }).then(text => {
    outputEl.textContent = text;
  }).catch(e => {
    outputEl.textContent = `Error loading output: ${e.message}`;
  });
}

function closePopover(){
  $('#popover').classList.remove('open');
  popoverIdx = -1;
}

$('#popover-close').addEventListener('click', closePopover);

$('#popover-full').addEventListener('click', () => {
  if(popoverIdx >= 0){
    const idx = popoverIdx;
    closePopover();
    openView(idx);
  }
});

// Close popover on outside click
document.addEventListener('click', (e) => {
  const popover = $('#popover');
  if(!popover.classList.contains('open')) return;
  if(!popover.contains(e.target) && !e.target.closest('.view-btn')){
    closePopover();
  }
});

// Close popover on Escape
document.addEventListener('keydown', (e) => {
  if(e.key === 'Escape') closePopover();
});

// ============================================================
// View Overlay
// ============================================================
async function openView(idx){
  const r = allRows[idx];
  if(!r) return;

  $('#view-overlay').classList.add('open');
  $('#view-title').textContent = `${r.model} · ${r.prompt}`;
  $('#view-meta').innerHTML = `
    <span class="tag">${escHtml(r.run_id)}</span>
    <span class="tag">${escHtml(r.date)} ${escHtml(r.time)}</span>
    <span class="tag ${statusClass(r.status)}">${escHtml(r.status)}</span>
    <span class="tag">${fmtDur(r.duration)} wall</span>
    <span class="tag">${fmtRate(r.eval_rate)}</span>
    ${r.eval_count ? `<span class="tag">${fmtNum(r.eval_count)} tokens</span>` : ''}
    ${r.output_size ? `<span class="tag">${fmtSize(r.output_size)}</span>` : ''}
    ${r.prompt_eval_duration_ms ? `<span class="tag">${fmtDur(r.prompt_eval_duration_ms/1000)} first</span>` : ''}
    ${r.total_duration_ms ? `<span class="tag">${fmtDur(r.total_duration_ms/1000)} total</span>` : ''}
  `;
  $('#view-output').textContent = 'Loading...';

  try{
    const res = await fetch(r.output_file);
    if(!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    $('#view-output').textContent = text;
  }catch(e){
    $('#view-output').textContent = `Could not load output file: ${r.output_file}\n${e.message}`;
  }
}

$('#view-close').addEventListener('click', () => {
  $('#view-overlay').classList.remove('open');
});

$('#view-overlay').addEventListener('click', (e) => {
  if(e.target === e.currentTarget) $('#view-overlay').classList.remove('open');
});

// ============================================================
// Compare Overlay
// ============================================================
async function openCompare(runId){
  const job = jobs[runId];
  if(!job) return;

  const selected = job.rows.filter(r => compareSelections.has(r._idx));
  if(selected.length < 2) return;

  const prompts = [...new Set(selected.map(r=>r.prompt))];
  if(prompts.length !== 1) return;

  $('#compare-overlay').classList.add('open');
  $('#compare-title').textContent = `Compare · ${prompts[0]} · ${runId}`;
  $('#compare-grid').innerHTML = '';

  const outputs = await Promise.all(selected.map(async r => {
    try{
      const res = await fetch(r.output_file);
      if(!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    }catch(e){
      return `Error loading: ${e.message}`;
    }
  }));

  const grid = $('#compare-grid');
  selected.forEach((r, i) => {
    const col = document.createElement('div');
    col.className = 'compare-col fade-in';
    col.innerHTML = `
      <div class="col-header">${escHtml(r.model)}</div>
      <div class="col-meta">
        <span>${fmtDur(r.duration)} wall</span>
        <span>${fmtRate(r.eval_rate)}</span>
        <span>${r.eval_count ? fmtNum(r.eval_count)+' tokens' : ''}</span>
        <span>${r.output_size ? fmtSize(r.output_size) : ''}</span>
        <span>${r.output_size && r.eval_count ? (r.output_size/r.eval_count).toFixed(1)+' B/tok' : ''}</span>
        <span>${r.prompt_eval_duration_ms ? fmtDur(r.prompt_eval_duration_ms/1000)+' first' : ''}</span>
        <span>${r.total_duration_ms ? fmtDur(r.total_duration_ms/1000)+' total' : ''}</span>
        <span>${r.load_duration_ms ? 'load: '+(r.load_duration_ms/1000).toFixed(1)+'s' : ''}</span>
        <span class="${statusClass(r.status)}">${escHtml(r.status)}</span>
      </div>
      <div class="col-output">${escHtml(outputs[i])}</div>
    `;
    grid.appendChild(col);
  });
}

$('#compare-close').addEventListener('click', () => {
  $('#compare-overlay').classList.remove('open');
});

$('#compare-overlay').addEventListener('click', (e) => {
  if(e.target === e.currentTarget) $('#compare-overlay').classList.remove('open');
});

// Keyboard close
document.addEventListener('keydown', (e) => {
  if(e.key === 'Escape'){
    $('#view-overlay').classList.remove('open');
    $('#compare-overlay').classList.remove('open');
    closePopover();
  }
});

// ============================================================
// Filter Events
// ============================================================
['#filter-model','#filter-prompt','#filter-status','#filter-run'].forEach(id => {
  $(id).addEventListener('change', applyFilters);
});

$('#search-input').addEventListener('input', applyFilters);

$('#reset-filters').addEventListener('click', () => {
  ['#filter-model','#filter-prompt','#filter-status','#filter-run'].forEach(id => {
    $(id).value = '';
  });
  $('#search-input').value = '';
  applyFilters();
});

// ============================================================
// Init
// ============================================================
loadData();
