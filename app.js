/* Drone Security Analyst dashboard. Static, no backend: all data comes from data.js (exported by the Python agent). */
const D = window.DATA;
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const sod = ts => { const t = ts.slice(11, 19).split(':').map(Number); return t[0]*3600 + t[1]*60 + (t[2]||0); };
const hhmm = s => { s = Math.floor(s); const h = Math.floor(s/3600)%24, m = Math.floor(s%3600/60); return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0'); };
const hhmmss = s => hhmm(s)+':'+String(Math.floor(s%60)).padStart(2,'0');
const tshort = ts => ts.slice(11,16);
const zlabel = z => (D.zones[z] && D.zones[z].label) || String(z||'').replace(/_/g,' ');
const SEV = {critical:0, high:1, medium:2, low:3, info:3};
const DS_NAMES = {day:'Simulated day', heldout:'Held-out day', real:'Real clip'};

const S = { key:'day', now:0, playing:false, speed:600, lo:0, hi:86400, last:0, raf:0 };
let ds, F, DET, AL, ENT;

function setDataset(key){
  S.key = key; ds = D.datasets[key];
  F = ds.frames.map(f => ({...f, s: sod(f.ts)}));
  DET = ds.detections.map(d => ({...d, s: sod(d.ts)}));
  AL = ds.alerts.map(a => ({...a, s: sod(a.ts)}));
  ENT = ds.entities;
  const real = key === 'real';
  if (real){ S.lo = F[0].s; S.hi = F[F.length-1].s + 2; } else { S.lo = 0; S.hi = 86400; }
  S.now = S.lo; S.playing = false;
  const sp = $('#speedSel');
  sp.innerHTML = real ? '<option value="1">1x (video)</option>' :
    [[300,'5 min / sec'],[600,'10 min / sec'],[1800,'30 min / sec'],[3600,'1 hr / sec']].map(([v,l]) => `<option value="${v}" ${v==600?'selected':''}>${l}</option>`).join('');
  S.speed = real ? 1 : 600;
  $('#mediaCard').hidden = !real; $('#vidSum').hidden = !(real && ds.summary); $('#vidSum').innerHTML = ds.summary ? '<b>Gemini one-sentence summary:</b> '+esc(ds.summary)+'<br><span class="hint">Pixels are real. Zones, telemetry and clock times are simulated.</span>' : '';
  const v = $('#vid'); if (!real) v.pause();
  $('#propline').textContent = `${ds.property} · ${ds.date} · detector: ${ds.detector} · mode: ${ds.stats.mode}`;
  $('#playBtn').textContent = 'Play';
  drawKpis(); drawTimeline(); buildIndexControls(); drawAskChips(); $('#chat').innerHTML = '';
  $('#tab-exp').innerHTML = ''; renderExp(); renderAbout();
  render(true);
}

/* ---------- KPIs ---------- */
function drawKpis(){
  const st = ds.stats, crit = AL.filter(a => a.severity==='critical').length, hi = AL.filter(a => a.severity==='high').length;
  const items = [
    ['Frames indexed', st.frames, ds.key==='real' ? 'real clip, 2 s apart' : '24 h simulated patrol'],
    ['Detections', st.detections, 'objects and people'],
    ['Alerts raised', st.alerts, `${crit} critical · ${hi} high`],
    ['Entities tracked', ENT.length, `${ENT.filter(e=>e.known).length} on the known list`],
    ['Reasoner calls', st.reasoner_calls, `${(st.reasoner_call_rate*100).toFixed(0)}% of frames`],
  ];
  if (ds.score) items.push(['Recall / false alarms', `${ds.score.recall.toFixed(2)} / ${ds.score.false_alarms}`, 'against planted incidents']);
  $('#kpis').innerHTML = items.map(([l,v,s]) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`).join('');
}

/* ---------- Timeline ---------- */
function xpos(s){ return (s - S.lo) / (S.hi - S.lo) * 1000; }
function drawTimeline(){
  const svg = $('#timeline'); svg.setAttribute('viewBox','0 0 1000 52');
  let h = '';
  const real = S.key==='real';
  const steps = real ? 7 : 24;
  for (let i=0;i<=steps;i++){ const x = i/steps*1000; h += `<line x1="${x}" x2="${x}" y1="0" y2="52" stroke="#233140" stroke-width="1" vector-effect="non-scaling-stroke"/>`; }
  F.forEach(f => h += `<line x1="${xpos(f.s)}" x2="${xpos(f.s)}" y1="34" y2="48" stroke="#3a526a" stroke-width="2" vector-effect="non-scaling-stroke"/>`);
  const col = {critical:'#ff5468',high:'#ff8f3f',medium:'#f4c542',low:'#5aa9ff',info:'#5aa9ff'};
  AL.forEach(a => h += `<line x1="${xpos(a.s)}" x2="${xpos(a.s)}" y1="4" y2="30" stroke="${col[a.severity]}" stroke-width="3" vector-effect="non-scaling-stroke"/>`);
  h += `<line id="cursor" x1="0" x2="0" y1="0" y2="52" stroke="#3dd6c6" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
  svg.innerHTML = h;
  $('#tlHint').textContent = real ? 'Tall marks are alerts, short marks are frames. Plays the real video and reveals frames as it goes.'
    : 'Tall marks are alerts, short marks are frames. Drag the slider or press play to replay the day.';
}

/* ---------- Render at time S.now ---------- */
function curFrame(){ let c = null; for (const f of F){ if (f.s <= S.now + 0.001) c = f; else break; } return c; }
let lastSig = '';
function render(force){
  const now = S.now, f = curFrame();
  $('#clock').textContent = S.key==='real' ? ('0:'+String(Math.floor(now-S.lo)).padStart(2,'0')+' / 0:42') : hhmm(now);
  $('#scrubber').value = Math.round((now - S.lo)/(S.hi - S.lo)*1000);
  const cur = $('#cursor'); if (cur){ const x = xpos(now); cur.setAttribute('x1',x); cur.setAttribute('x2',x); }
  const sig = (f?f.frame_id:0) + '|' + AL.filter(a=>a.s<=now).length;
  if (sig === lastSig && !force) return; lastSig = sig;
  drawFrameCard(f); drawMap(f); drawAlerts(); drawLog(); drawEntities(); drawScore();
  if (S.key==='real' && f){ $('#vidCap').textContent = f.description; }
}
function drawFrameCard(f){
  if (!f){ $('#frameCard').innerHTML = '<h2>Current frame</h2><p class="empty">No frame yet.</p>'; return; }
  const bar = (l,v,max,u,warn) => `<div class="bar ${warn?'warn':''}"><span>${l}</span><i><b style="width:${Math.max(0,Math.min(100,v/max*100))}%"></b></i><span class="v">${v}${u}</span></div>`;
  $('#frameCard').innerHTML = `<h2>Current frame <span class="count">#${f.frame_id} · ${tshort(f.ts)}</span></h2>
    <p class="fdesc">${esc(f.description)}</p><p class="hint">Zone: ${esc(zlabel(f.zone))}</p>
    <div class="bars">${bar('Battery',f.battery_pct,100,'%',f.battery_pct<25)}${bar('Wind',f.wind_mps,20,' m/s',f.wind_mps>12)}${bar('Signal',f.signal_pct,100,'%',f.signal_pct<40)}</div>`;
}

/* ---------- Map ---------- */
function mapGeom(){
  const zs = Object.entries(D.zones); let a=[1e9,-1e9,1e9,-1e9];
  zs.forEach(([k,z]) => { const b=z.box; a[0]=Math.min(a[0],b[0]); a[1]=Math.max(a[1],b[1]); a[2]=Math.min(a[2],b[2]); a[3]=Math.max(a[3],b[3]); });
  return a;
}
const G = mapGeom();
const mx = lon => 14 + (lon - G[2])/(G[3]-G[2])*272, my = lat => 316 - (lat - G[0])/(G[1]-G[0])*300;
function drawMap(f){
  const hot = new Set(AL.filter(a => a.s <= S.now && a.s > S.now - (S.key==='real'?30:1800)).map(a => a.zone));
  const win = S.key==='real' ? 6 : 900;
  const recent = DET.filter(d => d.s <= S.now && d.s > S.now - win);
  const byZone = {}; recent.forEach(d => { (byZone[d.zone] ||= new Set()).add(d.entity_id); });
  let h = ''; const lab = [];
  Object.entries(D.zones).forEach(([k,z]) => {
    const b=z.box, x=mx(b[2]), y=my(b[1]), w=mx(b[3])-x, hh=my(b[0])-y;
    h += `<rect class="zone ${z.perimeter?'perim':''} ${hot.has(k)?'hot':''}" x="${x}" y="${y}" width="${w}" height="${hh}" rx="4"/>`;
    lab.push(`<text class="zl" x="${x+5}" y="${y+13}">${esc(z.label)}</text>`);
    const ents = [...(byZone[k]||[])].slice(0,2);
    ents.forEach((id,i) => { const e = ENT.find(e=>e.id===id); const nm = e ? e.label : id;
      h += `<circle cx="${x+9}" cy="${y+26+i*13}" r="3.5" fill="${hot.has(k)?'#ff5468':'#f4c542'}"/>`; lab.push(`<text class="ent zl" x="${x+16}" y="${y+30+i*13}">${esc(nm.length>20?nm.slice(0,19)+'…':nm)}</text>`); });
  });
  if (f){ const x = mx(f.lon), y = my(f.lat);
    h += `<circle class="dronepulse" cx="${x}" cy="${y}" r="5" fill="none" stroke="#3dd6c6" stroke-width="2"/><circle cx="${x}" cy="${y}" r="6" fill="none" stroke="#3dd6c6" stroke-width="2.2"/><circle cx="${x}" cy="${y}" r="1.6" fill="#3dd6c6"/>`; }
  h += lab.join('');
  $('#map').innerHTML = h; $('#mapNote').textContent = f ? `Teal dot: drone, over ${zlabel(f.zone)}. Yellow dots: objects seen recently. Red zones: recent alert.` : '';
}

/* ---------- Feeds ---------- */
function alertHTML(a){
  const src = a.source.startsWith('reasoner') ? 'reasoner judgement' : a.source==='telemetry' ? 'telemetry rule' : 'rule';
  return `<div class="alert ${a.severity}" data-s="${a.s}" tabindex="0"><div class="hd"><span class="sev ${a.severity}">${a.severity}</span><span class="t">${tshort(a.ts)}</span><span class="pill">${esc(zlabel(a.zone))}</span><span class="pill">${esc(a.type.replace(/_/g,' '))}</span></div>
  <div class="m">${esc(a.message)}</div><div class="rec"><b>Recommended:</b> ${esc(a.recommendation)}</div><div class="src">${esc(src)} · frame ${a.frame_id}</div></div>`;
}
function drawAlerts(){
  const v = AL.filter(a => a.s <= S.now).reverse();
  $('#alertCount').textContent = `${v.length} / ${AL.length}`;
  $('#alerts').innerHTML = v.length ? v.map(alertHTML).join('') : '<p class="empty">Nothing raised yet. Press play or move the slider.</p>';
}
function drawLog(){
  const v = DET.filter(d => d.s <= S.now).reverse();
  $('#logCount').textContent = `${v.length} / ${DET.length}`;
  $('#log').innerHTML = v.length ? v.slice(0,80).map(d => `<div class="logline"><span class="t">${tshort(d.ts)}</span><span>${esc(d.text)}</span></div>`).join('') : '<p class="empty">No detections yet.</p>';
}
function drawEntities(){
  const rows = ENT.map(e => { const vs = e.visits.filter(v => sod(v.start) <= S.now);
    if (!vs.length) return null; const n = DET.filter(d => d.entity_id===e.id && d.s<=S.now).length;
    const zl = [...new Set(vs.flatMap(v=>v.zones))].map(zlabel); const zones = zl.length>2 ? zl.slice(0,2).join(', ')+` +${zl.length-2}` : zl.join(', ');
    return `<tr><td>${esc(e.label)}</td><td class="n">${vs.length}</td><td class="n">${n}</td><td class="mono">${tshort(vs[0].start)}</td><td>${esc(zones)}</td><td>${e.known?'<span class="pill ok">known</span>':'<span class="pill">unknown</span>'}</td></tr>`; }).filter(Boolean);
  $('#entTable').innerHTML = `<thead><tr><th>Entity</th><th class="n">Visits</th><th class="n">Seen</th><th>First</th><th>Zones</th><th>Status</th></tr></thead><tbody>${rows.join('') || '<tr><td colspan="6" class="empty">No entities yet.</td></tr>'}</tbody>`;
}
function drawScore(){
  const c = $('#scoreCard');
  if (!ds.truth.length){ c.innerHTML = `<h2>Scorecard</h2><p class="empty">No ground truth for real footage. Alerts are checked by eye, see the Experiments tab for what went wrong in the first run.</p>`; return; }
  const sc = ds.score;
  const rows = ds.truth.map(t => { const hit = AL.find(a => t.types.includes(a.type) && a.zone===t.zone && a.s >= sod(t.start)-1 && a.s <= sod(t.end)+1800);
    const shown = hit && hit.s <= S.now;
    return `<tr><td>${esc(t.id.replace(/_/g,' '))}</td><td class="mono">${tshort(t.start)}</td><td>${hit ? (shown ? '<span class="pill ok">alerted ✓</span>' : '<span class="pill">pending</span>') : '<span class="pill bad">missed ✗</span>'}</td></tr>`; }).join('');
  c.innerHTML = `<h2>Scorecard vs. planted incidents</h2><div class="tablewrap"><table><thead><tr><th>Incident</th><th>At</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table></div>
   <p class="hint">Recall ${sc.recall.toFixed(2)}, precision ${sc.precision.toFixed(2)}, ${sc.false_alarms} false alarms. ${ds.traps.length} benign traps stayed silent: ${esc(ds.traps.join('; '))}.</p>`;
}

/* ---------- Transport ---------- */
function setNow(s){ S.now = Math.max(S.lo, Math.min(S.hi, s)); if (S.key==='real'){ const v=$('#vid'); if (Math.abs(v.currentTime-(S.now-S.lo))>0.3) v.currentTime = S.now - S.lo; } render(); }
function tick(t){
  if (!S.playing) return;
  if (S.key==='real'){ const v = $('#vid'); S.now = S.lo + v.currentTime; render(); if (v.ended){ stop(); } }
  else { const dt = (t - S.last)/1000; S.last = t; S.now += dt*S.speed; if (S.now >= S.hi){ S.now = S.hi; stop(); } render(); }
  if (S.playing) S.raf = requestAnimationFrame(tick);
}
function start(){ if (S.now >= S.hi - 1){ S.now = S.lo; } S.playing = true; $('#playBtn').textContent='Pause'; S.last = performance.now();
  if (S.key==='real'){ const v=$('#vid'); v.currentTime = S.now - S.lo; v.play(); } S.raf = requestAnimationFrame(tick); }
function stop(){ S.playing = false; $('#playBtn').textContent='Play'; cancelAnimationFrame(S.raf); if (S.key==='real') $('#vid').pause(); }

/* ---------- Frame index ---------- */
function buildIndexControls(){
  const zs = [...new Set(F.map(f => f.zone))];
  $('#fZone').innerHTML = '<option value="">Any zone</option>' + zs.map(z => `<option value="${z}">${esc(zlabel(z))}</option>`).join('');
  ['fObj','fText','fFrom','fTo'].forEach(i => $('#'+i).value=''); 
  const pre = ds.key==='real'
    ? [['Any person',{obj:'person'}],['Vehicles',{obj:'vehicle'}],['Near the pavilion',{text:'pavilion'}]]
    : [['All trucks',{obj:'truck'}],['Gate, midnight to 05:00',{zone:'main_gate',from:'00:00',to:'05:00'}],['Backpack',{obj:'backpack'}],['Fence',{text:'fence'}],['Garage afternoon',{zone:'garage',from:'12:00',to:'18:00'}]];
  $('#presets').innerHTML = pre.map(([l,o],i) => `<button class="chip" data-i="${i}">${l}</button>`).join('');
  $('#presets').onclick = e => { const b = e.target.closest('.chip'); if(!b) return; const o = pre[b.dataset.i][1];
    $('#fObj').value=o.obj||''; $('#fText').value=o.text||''; $('#fZone').value=o.zone||''; $('#fFrom').value=o.from||''; $('#fTo').value=o.to||''; runIndex(); };
  runIndex();
}
const toS = v => v ? (+v.slice(0,2))*3600 + (+v.slice(3,5))*60 : null;
function runIndex(){
  const obj = $('#fObj').value.trim().toLowerCase(), z = $('#fZone').value, text = $('#fText').value.trim().toLowerCase(), a = toS($('#fFrom').value), b = toS($('#fTo').value);
  const dets = {}; DET.forEach(d => (dets[d.frame_id] ||= []).push(d));
  const rows = F.filter(f => {
    if (z && f.zone !== z) return false;
    if (a!=null && f.s < a) return false; if (b!=null && f.s > b) return false;
    const ds_ = dets[f.frame_id]||[];
    if (obj && !(ds_.some(d => (d.cls+' '+(d.subtype||'')+' '+d.entity_id+' '+d.text).toLowerCase().includes(obj)) || (obj==='vehicle' && ds_.some(d=>d.cls==='vehicle')) || f.description.toLowerCase().includes(obj))) return false;
    if (text && !(f.description.toLowerCase().includes(text) || ds_.some(d => d.text.toLowerCase().includes(text)))) return false;
    return true; });
  $('#fSummary').textContent = `${rows.length} of ${F.length} frames match.`;
  $('#idxTable').innerHTML = `<thead><tr><th class="n">Frame</th><th>Time</th><th>Zone</th><th>What the drone saw</th><th>Entities</th></tr></thead><tbody>${rows.map(f => `<tr class="click" data-s="${f.s}"><td class="n mono">${f.frame_id}</td><td class="mono">${tshort(f.ts)}</td><td>${esc(zlabel(f.zone))}</td><td>${esc(f.description)}</td><td>${(dets[f.frame_id]||[]).map(d=>`<span class="pill">${esc(d.entity_id.split('::')[1]||d.entity_id)}</span>`).join(' ')}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No frames match.</td></tr>'}</tbody>`;
}

/* ---------- Ask: JS port of agent/qa.py (router + tools over the exported index) ---------- */
function framesOf(ids){ return [...new Set(ids)].sort((a,b)=>a-b); }
function fmtF(ids){ return ids.length ? 'frames ' + ids.slice(0,12).join(', ') + (ids.length>12?' …':'') : 'no frames'; }
const ZONE_WORDS = () => Object.entries(D.zones).map(([k,z]) => [k, z.label.toLowerCase()]);
function findZone(q){ for (const [k,l] of ZONE_WORDS()) if (q.includes(l) || q.includes(k.replace(/_/g,' '))) return k; if (q.includes('gate')) return 'main_gate'; return null; }
function findPeriod(q){ if (/night|midnight|after dark|overnight/.test(q)) return [[22*3600,86400],[0,5*3600]]; if (/morning/.test(q)) return [[5*3600,12*3600]]; if (/afternoon/.test(q)) return [[12*3600,17*3600]]; if (/evening/.test(q)) return [[17*3600,22*3600]]; return null; }
function inPeriod(s,p){ return !p || p.some(([a,b]) => s>=a && s<b); }
function route(q0){
  const q = q0.toLowerCase();
  const zone = findZone(q), period = findPeriod(q);
  if (/battery|wind|signal|telemetry|drone health|drone safety|drone problems?|drone issues?|safety problems?/.test(q)) return ['get_alerts',{types:['low_battery','high_wind','weak_signal'],drone:true}];
  if (/critical|severe|urgent|dangerous|high priorit|alerts?\b|suspicious|what went wrong/.test(q) && !/how many times/.test(q)) return ['get_alerts',{sev: /critical/.test(q)?['critical']:null, zone}];
  if (/how many times|visit|come back|return|how often/.test(q)) { const w = (q.match(/\b(truck|van|sedan|car|innova|person|guard|vehicle|backpack|fox|dog|animal)\b/)||[])[1]; if (w) return ['entity_visits',{word:w}]; }
  if (/summar|what happened|overview|recap/.test(q) && !zone && !period) return ['summary',{}];
  if (/what objects|which objects|what was in|list.*(objects|entities)|who was|what.*(seen|saw|spotted)/.test(q) && !zone && !period) return ['object_summary',{}];
  if (zone || period || /show|find|when|any |events?/.test(q)){ const w = (q.match(/\b(truck|van|sedan|car|innova|person|guard|vehicle|backpack|fox|dog|animal|hoodie|bag)\b/)||[])[1]; return ['search_events',{zone,period,word:w}]; }
  return ['text_search',{text:q}];
}
function tool(name,a,q){
  if (name==='summary'){ const crit = AL.filter(x=>['critical','high'].includes(x.severity));
    return {text:`${ds.stats.frames} frames, ${ds.stats.detections} detections, ${AL.length} alerts (${crit.length} critical or high), ${ENT.length} entities.` + (ds.summary ? ' ' + ds.summary : '') + '\nAlerts:\n' + AL.map(x=>`- ${tshort(x.ts)} [${x.severity}] ${x.message}`).join('\n'), ev:AL.map(x=>x.frame_id)}; }
  if (name==='object_summary'){ const by = {}; ENT.forEach(e => (by[e.cls] ||= []).push(`${e.label} (${e.sightings}x)`));
    return {text:'Objects by type:\n' + Object.entries(by).map(([c,l]) => `- ${c}: ${l.join(', ')}`).join('\n'), ev:DET.map(d=>d.frame_id)}; }
  if (name==='get_alerts'){ let v = AL.slice();
    if (a.types) v = v.filter(x => a.types.includes(x.type) || /battery|wind|signal/.test(x.type));
    if (a.sev) v = v.filter(x => a.sev.includes(x.severity)); if (a.zone) v = v.filter(x => x.zone===a.zone);
    return {text: v.length ? v.map(x=>`${tshort(x.ts)} [${x.severity}] ${x.message}`).join('\n') : 'No matching alerts.', ev:v.map(x=>x.frame_id)}; }
  if (name==='entity_visits'){ const es = ENT.filter(e => (e.id+' '+e.label).toLowerCase().includes(a.word) || (a.word==='vehicle' && e.cls==='vehicle') || (a.word==='car' && /sedan|car|innova/.test(e.id)));
    if (!es.length) return {text:`No entity matching "${a.word}".`, ev:[]};
    return {text: es.map(e => `${e.label}: ${e.visits.length} visit${e.visits.length>1?'s':''} (${e.visits.map(v=>`${tshort(v.start)}-${tshort(v.end)} at ${v.zones.map(zlabel).join('/')}`).join('; ')})${e.known?' [known]':''}`).join('\n'), ev:es.flatMap(e=>e.visits.flatMap(v=>v.frames))}; }
  if (name==='search_events'){ const ids = {}; DET.forEach(d => { if (a.zone && d.zone!==a.zone) return; if (!inPeriod(d.s,a.period)) return;
      if (a.word && !(d.cls+' '+(d.subtype||'')+' '+d.entity_id+' '+d.text).toLowerCase().includes(a.word)) return; ids[d.frame_id]=d; });
    const v = Object.values(ids); return {text: v.length ? v.map(d=>`${tshort(d.ts)} ${d.text}`).join('\n') : 'No matching events.', ev:v.map(d=>d.frame_id)}; }
  const w = a.text.replace(/[^a-z0-9 ]/g,' ').split(/\s+/).filter(x => x.length>3 && !/^(what|were|there|show|about|video|tell)$/.test(x));
  const v = F.filter(f => w.some(k => f.description.toLowerCase().includes(k)));
  return {text: v.length ? v.map(f=>`${tshort(f.ts)} ${f.description}`).join('\n') : 'Nothing matched.', ev:v.map(f=>f.frame_id)};
}
function drawAskChips(){
  $('#askChips').innerHTML = ds.suggested.map(q => `<button class="chip">${esc(q)}</button>`).join('');
  $('#askChips').onclick = e => { const b = e.target.closest('.chip'); if (b) ask(b.textContent); };
}
function ask(q){
  if (!q.trim()) return;
  const [name,args] = route(q), r = tool(name,args,q), ev = framesOf(r.ev);
  const g = ds.gemini_answers.find(x => x.q.toLowerCase()===q.trim().toLowerCase());
  const chat = $('#chat');
  chat.insertAdjacentHTML('afterbegin', `<div><div class="msg q">${esc(q)}</div><div class="msg" style="margin-top:8px"><pre>${esc(r.text)}</pre>
    ${g ? `<div class="gem"><b>Gemini wording (cached from the real run)</b><p>${esc(g.gemini)}</p></div>` : ''}
    <div class="meta"><span class="pill">tool: ${name}</span><span class="pill">${esc(JSON.stringify(args))}</span><span>Evidence: ${fmtF(ev)}</span></div></div></div>`);
}

/* ---------- Experiments ---------- */
const pct = v => (v*100).toFixed(0)+'%';
function exRow(r, extra){ return `<tr><td>${esc(r.config)}</td><td class="n">${r.recall.toFixed(2)}</td><td class="n">${r.precision.toFixed(2)}</td><td class="n">${r.false_alarms}</td><td class="n">${r.alerts}</td><td class="n">${r.reasoner_calls}</td><td>${r.missed.length? esc(r.missed.join(', ')) : 'none'}</td></tr>`; }
function renderExp(){
  const E = D.experiments, th = '<thead><tr><th>Configuration</th><th class="n">Recall</th><th class="n">Precision</th><th class="n">False alarms</th><th class="n">Alerts</th><th class="n">Reasoner calls</th><th>Missed</th></tr></thead>';
  $('#tab-exp').innerHTML = `<div class="card prose"><h2>Does the hybrid design earn its complexity?</h2>
   <p>Same 94-frame day, same seven planted incidents and six benign traps, three configurations. Rules are cheap and exact but blind to context. The reasoner understands context but only sees candidates. Together they cover both.</p>
   <div class="tablewrap"><table>${th}<tbody>${E.main.map(exRow).join('')}</tbody></table></div>
   <p class="hint">Honest caveat: I wrote both the scenario and the rules, so this shows the mechanism works, not real-world accuracy. A Gemini reasoner on the same day also scored 7 of 7 with no false alarms, using 13 calls on 94 frames (a single run, so treat it as an indication).</p></div>
  <div class="card prose"><h2>Held-out day: wording the rules never saw</h2>
   <p>A second day with different phrasing ("hooded top", "rucksack", "F-150", "scales the fence", "saloon"). I did not tune the keyword detector afterwards.</p>
   <div class="tablewrap"><table>${th}<tbody>${E.heldout.map(exRow).join('')}</tbody></table></div>
   <p>The keyword detector missed two incidents because its vocabulary did not cover the new wording. An LLM detector turns the same text into the same detection format and recovered both, with one API call for the whole day. Cost of this approach: network dependency and non-determinism, which is why responses are cached and the system falls back to keywords on failure.</p></div>
  <div class="two"><div class="card prose"><h2>Real clip: what broke and what I fixed</h2>
   <p>The first run on real footage raised 6 alerts, including a false critical "person climbing over main gate". The person was climbing pavilion stairs.</p>
   <ul><li>Vision schema now says "climbing" only for a fence, wall or gate. Stairs count as walking.</li>
   <li>Repeat-sighting signal limited to vehicles. Clothing colour is weak identity, and crowds collided on the same signature.</li>
   <li>Empty object labels fall back to "Unidentified object" instead of crashing the alert text.</li></ul>
   <p>After the fixes: 1 medium alert, a low-confidence unattended object at the north fence, which is a fair thing to look at twice.</p></div>
   <div class="card prose"><h2>Limits I would state up front</h2>
   <ul><li>Telemetry, zones and timestamps for the real clip are synthetic. Only the pixels are real.</li>
   <li>The real clip made 54 reasoner calls for 21 frames, because crowds multiply objects. A real deployment needs batching or a cheaper first filter.</li>
   <li>Early LLM runs scored 0% recall because of rate-limit errors being swallowed. Now failures are counted and shown, and the cache makes reruns reproducible.</li>
   <li>The Gemini model calls: ${D.llm_stats.calls} live, ${D.llm_stats.cache_hits} cache hits, ${D.llm_stats.failures} failures in the last export run.</li></ul></div></div>`;
}
function renderAbout(){
  $('#tab-about').innerHTML = `<div class="card prose"><h2>How the agent works</h2>
  <div class="flow"><span class="s">Frame + telemetry</span><span class="a">→</span><span class="s">Zone lookup</span><span class="a">→</span><span class="s">SQLite + FTS5 index</span><span class="a">→</span><span class="s">Telemetry safety rules</span><span class="a">→</span><span class="s">Detector (keyword or LLM)</span><span class="a">→</span><span class="s">Entity tracker</span><span class="a">→</span><span class="s">Rules</span><span class="a">→</span><span class="s hl">Reasoner on unresolved cases</span><span class="a">→</span><span class="s">Alerts + log</span></div>
  <ul><li><b>Rules decide the clear cases</b>: perimeter breach is critical, loitering for 120 s or more is high at night and medium by day, unknown person at night, repeat vehicle, low battery, high wind, weak signal.</li>
  <li><b>The reasoner handles the grey area</b>: it scores context (known list, time of day, perimeter, odd behaviour) and only runs on candidates the rules could not settle. On the simulated day that is 14% of frames.</li>
  <li><b>Entity memory</b> turns repeated sightings into visits, so "how many times did the truck come" is a lookup, not a guess.</li>
  <li><b>Questions are answered from the index</b>: a router picks a tool, the tool returns rows with frame ids, and the model only phrases what the rows say. This page does the same with a JavaScript port.</li></ul>
  <h3>Why this design</h3>
  <ul><li>Pure rules miss subtle cases. Pure LLM is slow, costly and hard to audit. The hybrid keeps the LLM for judgement and keeps every alert traceable to a rule or a scored reason.</li>
  <li>SQLite with full-text search is enough for one property and runs anywhere. At fleet scale this becomes Postgres with vector search.</li>
  <li>This deployment is static on purpose: the replays are exported from the real Python run so the link keeps working during review.</li></ul>
  <h3>Day definitions</h3><p>Night is 22:00 to 05:00. Known list: white Toyota Innova and a security guard in uniform.</p></div>`;
}

/* ---------- Wiring ---------- */
function init(){
  $('#datasetSeg').innerHTML = Object.keys(DS_NAMES).map(k => `<button data-k="${k}" aria-pressed="false">${DS_NAMES[k]}</button>`).join('');
  $('#datasetSeg').onclick = e => { const b = e.target.closest('button'); if(!b) return; stop(); mark(b.dataset.k); setDataset(b.dataset.k); };
  const mark = k => document.querySelectorAll('#datasetSeg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k===k));
  $('#tabs').onclick = e => { const b = e.target.closest('button'); if(!b) return; document.querySelectorAll('#tabs button').forEach(x => x.setAttribute('aria-selected', x===b));
    document.querySelectorAll('.tab').forEach(t => t.hidden = t.id !== 'tab-'+b.dataset.tab); };
  $('#playBtn').onclick = () => S.playing ? stop() : start();
  $('#speedSel').onchange = e => S.speed = +e.target.value;
  $('#scrubber').oninput = e => setNow(S.lo + e.target.value/1000*(S.hi-S.lo));
  $('#vid').addEventListener('timeupdate', () => { if (S.key==='real' && !S.playing){ S.now = S.lo + $('#vid').currentTime; render(); } });
  $('#vid').addEventListener('play', () => { if (!S.playing){ S.playing = true; $('#playBtn').textContent='Pause'; S.raf = requestAnimationFrame(tick);} });
  $('#vid').addEventListener('pause', () => { if (S.playing && S.key==='real' && !$('#vid').ended) stop(); });
  const jump = e => { const el = e.target.closest('[data-s]'); if (!el) return; stop(); setNow(+el.dataset.s); document.querySelector('[data-tab=replay]').click(); };
  $('#alerts').onclick = jump; $('#idxTable').onclick = jump;
  ['fObj','fText','fFrom','fTo','fZone'].forEach(i => $('#'+i).addEventListener('input', runIndex));
  $('#fClear').onclick = () => { ['fObj','fText','fFrom','fTo','fZone'].forEach(i => $('#'+i).value=''); runIndex(); };
  $('#askForm').onsubmit = e => { e.preventDefault(); ask($('#askInput').value); $('#askInput').value=''; };
  mark('day'); setDataset('day');
}
init();
