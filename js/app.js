/* Carnet de cours — appli statique (aucune dépendance).
   Données officielles : data/*.json (programme, notes, planning extraits de WebAurion).
   Données personnelles (devoirs, notes de cours, liens, notes ajoutées) : localStorage, exportables. */
{
const KEY = 'carnet-cours-v1';
const D = {};
let U = {};
let IDX = {};
const view = document.getElementById('view');

/* ---------- utilitaires ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const dt = s => new Date(s.length === 10 ? s + 'T00:00' : s);
const hm = s => s.slice(11, 16).replace(':', 'h');
const JOURS = ['dimanche','lundi','mardi','mercredi','jeudi','vendredi','samedi'];
const MOIS = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
const longDate = d => `${JOURS[d.getDay()]} ${d.getDate()} ${MOIS[d.getMonth()]}`;
const MOIS_C = ['janv.','févr.','mars','avr.','mai','juin','juil.','août','sept.','oct.','nov.','déc.'];
const shortDate = d => `${JOURS[d.getDay()].slice(0,3)}. ${d.getDate()} ${MOIS_C[d.getMonth()]}`;
const fmt = v => v == null || isNaN(v) ? '—' : v.toFixed(2).replace('.', ',');
const monday = d => { const x = new Date(d); x.setHours(0,0,0,0); x.setDate(x.getDate() - ((x.getDay()+6)%7)); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate()+n); return x; };
const weekNo = d => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day); const y = new Date(Date.UTC(t.getUTCFullYear(),0,1)); return Math.ceil(((t - y) / 864e5 + 1) / 7); };
const today = () => { const d = new Date(); d.setHours(0,0,0,0); return d; };
const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : '';

function toast(msg){ const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.append(t); setTimeout(() => t.remove(), 2200); }
function save(){ try { localStorage.setItem(KEY, JSON.stringify(U)); } catch(e) { toast("Impossible d'enregistrer dans ce navigateur"); } }
function loadUser(){
  let u = {};
  try { u = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch(e) {}
  U = Object.assign({ taches: [], cours: {}, notes: [], exclus: ['6-4.0'], events: [], moodle: '', webaurion: 'https://webaurion.ecole-air.fr', showSim: true, hideLight: true, examsImported: [] }, u);
}

/* ---------- modale ---------- */
const modal = document.getElementById('modal'), mbody = document.getElementById('modal-body');
function openModal(html, onReady){ mbody.innerHTML = html; modal.hidden = false; onReady && onReady(mbody); mbody.querySelector('input,textarea,select,button')?.focus(); }
function closeModal(){ modal.hidden = true; mbody.innerHTML = ''; render(); }
modal.addEventListener('click', e => { if (e.target === modal || e.target.closest('[data-close]')) closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !modal.hidden) closeModal(); });

/* ---------- index du programme ---------- */
function buildIndex(){
  const mods = {}, ues = {}, sems = [], codes = {};
  for (const a of D.prog.annees) for (const s of a.semestres) {
    sems.push({ ...s, annee: a.id, anneeLabel: a.label });
    for (const ue of s.ues) {
      ues[ue.id] = { ...ue, sem: s.id, annee: a.id };
      for (const c of ue.aurion || []) (codes[c] ||= []).push({ ue: ue.id, sem: s.id });
      for (const m of ue.modules) {
        mods[m.id] = { ...m, ue: ue.id, sem: s.id, annee: a.id };
        for (const c of m.aurion || []) (codes[c] ||= []).push({ ue: ue.id, mod: m.id, sem: s.id });
      }
    }
  }
  IDX = { mods, ues, sems, codes };
}
const semById = id => IDX.sems.find(s => s.id === id);
function semOf(dateStr){ const d = dateStr.slice(0,10); return IDX.sems.find(s => s.debut <= d && d <= s.fin); }
function currentSem(){ return semOf(iso(new Date())) || IDX.sems.find(s => s.id === 'S5'); }

/* ---------- planning ---------- */
function allEvents(){ return [...D.planning.evenements, ...U.events.map(e => ({ ...e, perso: true }))].sort((a,b) => a.debut < b.debut ? -1 : 1); }
function evLink(ev){
  if (ev.module) return { mod: ev.module, ue: IDX.mods[ev.module]?.ue };
  const c = IDX.codes[ev.code]; if (!c) return null;
  const s = semOf(ev.debut);
  return c.find(x => s && x.sem === s.id) || c[0];
}
function evTitle(ev){
  if (ev.titre) return ev.titre;
  const l = evLink(ev);
  if (l?.mod) return IDX.mods[l.mod].nom.replace(/^Mineure (I+) – /, 'Mineure $1 · ');
  if (l?.ue) return IDX.ues[l.ue].nom;
  return D.prog.libelles_aurion[ev.code] || ev.description || ev.code;
}
const isExam = ev => /^CO_/.test(ev.type || '') || ev.examen;
const isLight = ev => ['TPA','COUL'].includes(ev.code);
const TYPE = { CM: 'Cours', TD_TP: 'TD/TP', CO_ECRIT: 'Contrôle écrit', CO_ORAL: 'Contrôle oral', CONF: 'Conférence', MILT: 'Militaire', STAGE: 'Stage' };
function evMeta(ev){
  const bits = [];
  if (ev.type && TYPE[ev.type]) bits.push(TYPE[ev.type] + (ev.seance ? ` n°${ev.seance}` : ''));
  if (ev.salle) bits.push(ev.salle.replace(/_/g, ' '));
  if (ev.intervenant) bits.push(ev.intervenant);
  if (ev.description && ev.description !== evTitle(ev)) bits.push(ev.description);
  return bits.join(' · ');
}
function evRow(ev, opts = {}){
  const now = new Date(), s = dt(ev.debut), e = dt(ev.fin);
  const multi = ev.debut.slice(0,10) !== ev.fin.slice(0,10);
  const cls = ['ev', isExam(ev) ? 'exam' : '', isLight(ev) ? 'light' : '', e < now && !opts.noPast ? 'past' : '', s <= now && now < e ? 'now' : ''].join(' ');
  const when = multi ? `<time>${hm(ev.debut)}<small>→ ${shortDate(e)}</small></time>` : `<time>${hm(ev.debut)}<small>${hm(ev.fin)}</small></time>`;
  return `<div class="${cls}" data-ev="${esc(ev.debut + '|' + ev.code)}" role="button" tabindex="0">${when}<div><div class="t">${esc(evTitle(ev))}${isExam(ev) ? ' <span class="chip red">Contrôle</span>' : ''}${ev.perso ? ' <span class="chip grey">Perso</span>' : ''}</div><div class="m">${esc(opts.withDate ? longDate(s) + ' · ' : '')}${esc(evMeta(ev))}</div></div></div>`;
}
function eventsOn(day){ const d = iso(day); return allEvents().filter(ev => ev.debut.slice(0,10) <= d && d <= ev.fin.slice(0,10)); }
function findEv(key){ const [d, c] = key.split('|'); return allEvents().find(ev => ev.debut === d && ev.code === c); }
function bindEvents(root){
  root.querySelectorAll('[data-ev]').forEach(el => {
    const open = () => showEvent(findEv(el.dataset.ev));
    el.addEventListener('click', open);
    el.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
  });
}
function showEvent(ev){
  if (!ev) return;
  const l = evLink(ev), s = dt(ev.debut);
  openModal(`<div class="spread"><h2>${esc(evTitle(ev))}</h2><button class="btn ghost" data-close>Fermer</button></div>
    <p><b>${esc(longDate(s))}</b>, ${hm(ev.debut)} – ${hm(ev.fin)}${ev.debut.slice(0,10) !== ev.fin.slice(0,10) ? ' (jusqu\'au ' + esc(longDate(dt(ev.fin))) + ')' : ''}</p>
    <p class="muted">${esc(evMeta(ev)) || '—'}</p>
    ${l?.mod ? `<p>Module : <b>${esc(IDX.mods[l.mod].nom)}</b> · coef. ${IDX.mods[l.mod].coef}</p>` : l?.ue ? `<p>UE : <b>${esc(IDX.ues[l.ue].nom)}</b></p>` : ''}
    <p class="small muted">Code WebAurion : ${esc(ev.code)} ${ev.groupe ? '· groupe ' + esc(ev.groupe) : ''}</p>
    <div class="row"><button class="btn primary" id="add-task">Ajouter un devoir lié</button>${l?.mod ? '<button class="btn" id="open-course">Fiche du cours</button>' : ''}${ev.perso ? '<button class="btn danger" id="del-ev">Supprimer</button>' : ''}</div>`, b => {
    b.querySelector('#add-task').onclick = () => taskForm({ module: l?.mod || '', echeance: ev.debut.slice(0,10), type: isExam(ev) ? 'Examen' : 'Devoir', titre: isExam(ev) ? 'Réviser : ' + evTitle(ev) : '' });
    b.querySelector('#open-course')?.addEventListener('click', () => showCourse(l.mod));
    b.querySelector('#del-ev')?.addEventListener('click', () => { U.events = U.events.filter(x => x.id !== ev.id); save(); closeModal(); });
  });
}

/* ---------- notes & moyennes ---------- */
function grades(){
  U.rattach ||= {};
  const off = D.notes.notes.filter(n => n.note != null).map(n => ({ ...n, module: n.module || U.rattach[n.code] || null, source: 'WebAurion' }));
  const mine = U.notes.filter(n => U.showSim || !n.simulee).map(n => ({ ...n, source: n.simulee ? 'Simulation' : 'Ajout perso' }));
  return [...off, ...mine];
}
function modAvg(id, G){
  const list = G.filter(g => g.module === id);
  if (!list.length) return { avg: null, list, sim: false };
  let s = 0, w = 0; for (const g of list) { const p = g.poids || 1; s += g.note * p; w += p; }
  return { avg: s / w, list, sim: list.some(g => g.simulee) };
}
function ueStats(ue, G){
  const mods = ue.modules.filter(m => !U.exclus.includes(m.id));
  let s = 0, c = 0, ctot = 0; const rows = [];
  for (const m of mods) { const a = modAvg(m.id, G); rows.push({ m, ...a }); ctot += m.coef; if (a.avg != null) { s += a.avg * m.coef; c += m.coef; } }
  const avg = c ? s / c : null, complete = mods.length > 0 && c === ctot;
  const need = !complete && ctot - c > 0 ? (ue.horsUE ? null : (D.prog.regles.seuil_ue * ctot - s) / (ctot - c)) : null;
  return { rows, avg, complete, need, sum: s, coefGraded: c, coefTotal: ctot, validated: complete && avg >= D.prog.regles.seuil_ue };
}
function semStats(sem, G){
  let s = 0, c = 0, ects = 0, ectsTot = 0; const pil = { A: [0,0], M: [0,0] };
  for (const ue of sem.ues) {
    const st = ueStats(ue, G);
    if (!ue.horsUE) { ectsTot += ue.ects; if (st.validated) ects += ue.ects; }
    s += st.sum; c += st.coefGraded; pil[ue.pilier][0] += st.sum; pil[ue.pilier][1] += st.coefGraded;
  }
  return { avg: c ? s / c : null, A: pil.A[1] ? pil.A[0] / pil.A[1] : null, M: pil.M[1] ? pil.M[0] / pil.M[1] : null, ects, ectsTot, sum: s, coef: c };
}
function yearStats(anneeId, G){
  const a = D.prog.annees.find(x => x.id === anneeId); let s = 0, c = 0, e = 0, et = 0;
  for (const sem of a.semestres) { const st = semStats(sem, G); s += st.sum; c += st.coef; e += st.ects; et += st.ectsTot; }
  return { avg: c ? s / c : null, ects: e, ectsTot: et };
}

function orphans(){
  const list = grades().filter(g => g.source === 'WebAurion' && !g.module);
  if (!list.length) return '';
  const opts = IDX.sems.map(s => `<optgroup label="${s.id}">` + s.ues.flatMap(ue => ue.modules).map(m => `<option value="${m.id}">${esc(m.nom)}</option>`).join('') + '</optgroup>').join('');
  return `<div class="card" style="margin-bottom:16px;border:1px solid var(--warn)"><h3>Nouvelles notes à rattacher</h3><p class="small muted">WebAurion a renvoyé des notes dont le code n'est pas encore relié à un module. Choisis le bon module, une fois pour toutes.</p>
    ${list.map(g => `<div class="row" style="margin:8px 0"><div style="flex:2 1 260px"><b>${esc(g.libelle || g.code)}</b> · ${fmt(g.note)}<div class="small muted">${esc(g.code)}</div></div><select data-rattach="${esc(g.code)}" style="flex:1 1 220px"><option value="">Choisir le module…</option>${opts}</select></div>`).join('')}</div>`;
}

/* ---------- devoirs ---------- */
function openTasks(){ return U.taches.filter(t => !t.fait); }
function examsAhead(){ const now = new Date(); return allEvents().filter(ev => isExam(ev) && dt(ev.fin) > now); }
function taskForm(init = {}){
  const cur = currentSem();
  const opts = IDX.sems.filter(s => s.annee === cur.annee).map(s => `<optgroup label="${s.id}">` + s.ues.flatMap(ue => ue.modules).map(m => `<option value="${m.id}" ${init.module === m.id ? 'selected' : ''}>${esc(m.nom)}</option>`).join('') + '</optgroup>').join('');
  openModal(`<div class="spread"><h2>${init.id ? 'Modifier' : 'Nouveau'} devoir</h2><button class="btn ghost" data-close>Fermer</button></div>
    <form id="tf"><label for="tf-t">Intitulé</label><input type="text" id="tf-t" required value="${esc(init.titre || '')}">
    <div class="row" style="align-items:flex-end"><div style="flex:1 1 160px"><label for="tf-k">Type</label><select id="tf-k">${['Devoir','Rendu','Examen','Révision','Lecture'].map(k => `<option ${init.type === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
    <div style="flex:1 1 160px"><label for="tf-d">Échéance</label><input type="date" id="tf-d" value="${esc(init.echeance || '')}"></div></div>
    <label for="tf-m">Cours</label><select id="tf-m"><option value="">— Aucun —</option>${opts}</select>
    <label for="tf-n">Détails</label><textarea id="tf-n" style="min-height:90px">${esc(init.details || '')}</textarea>
    <div class="row" style="margin-top:14px"><button class="btn primary" type="submit">Enregistrer</button>${init.id ? '<button class="btn danger" type="button" id="tf-del">Supprimer</button>' : ''}</div></form>`, b => {
    b.querySelector('#tf').onsubmit = e => {
      e.preventDefault();
      const t = { id: init.id || uid(), titre: b.querySelector('#tf-t').value.trim(), type: b.querySelector('#tf-k').value, echeance: b.querySelector('#tf-d').value, module: b.querySelector('#tf-m').value, details: b.querySelector('#tf-n').value, fait: init.fait || false, source: init.source };
      if (!t.titre) return;
      U.taches = init.id ? U.taches.map(x => x.id === t.id ? t : x) : [...U.taches, t];
      save(); closeModal(); toast('Devoir enregistré');
    };
    b.querySelector('#tf-del')?.addEventListener('click', () => { U.taches = U.taches.filter(x => x.id !== init.id); save(); closeModal(); });
  });
}
function taskRow(t){
  const late = !t.fait && t.echeance && t.echeance < iso(new Date());
  const m = t.module && IDX.mods[t.module];
  return `<div class="task ${t.fait ? 'done' : ''} ${late ? 'late' : ''}"><input type="checkbox" data-done="${t.id}" ${t.fait ? 'checked' : ''} aria-label="Marquer comme fait">
    <div><div class="t"><a href="#" data-task="${t.id}">${esc(t.titre)}</a> ${t.type === 'Examen' ? '<span class="chip red">Examen</span>' : `<span class="chip grey">${esc(t.type)}</span>`}</div>${m ? `<div class="small muted">${esc(m.nom)}</div>` : ''}</div>
    <div class="d">${t.echeance ? esc(shortDate(dt(t.echeance))) : 'Sans date'}</div></div>`;
}
function bindTasks(root){
  root.querySelectorAll('[data-done]').forEach(c => c.onchange = () => { const t = U.taches.find(x => x.id === c.dataset.done); t.fait = c.checked; save(); render(); });
  root.querySelectorAll('[data-task]').forEach(a => a.onclick = e => { e.preventDefault(); taskForm(U.taches.find(x => x.id === a.dataset.task)); });
}
function importExams(){
  let n = 0;
  for (const ev of examsAhead()) {
    const k = ev.debut + '|' + ev.code;
    if (U.examsImported.includes(k)) continue;
    const l = evLink(ev);
    U.taches.push({ id: uid(), titre: 'Contrôle : ' + evTitle(ev), type: 'Examen', echeance: ev.debut.slice(0,10), module: l?.mod || '', details: `${hm(ev.debut)}–${hm(ev.fin)} ${ev.salle || ''}`.trim(), fait: false, source: 'planning' });
    U.examsImported.push(k); n++;
  }
  save(); toast(n ? `${n} contrôle${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''}` : 'Aucun nouveau contrôle'); render();
}

/* ---------- vues ---------- */
const VIEWS = {
  aujourdhui(){
    const now = new Date(), G = grades(), sem = currentSem();
    let day = today(), evs = eventsOn(day).filter(e => !(U.hideLight && isLight(e))), label = "Aujourd'hui";
    if (!evs.some(e => dt(e.fin) > now)) {
      for (let i = 1; i < 60; i++) { const d = addDays(today(), i), l = eventsOn(d).filter(e => !isLight(e) && e.code !== 'VACANCES'); if (l.length) { day = d; evs = eventsOn(d).filter(e => !(U.hideLight && isLight(e))); label = i === 1 ? 'Demain' : 'Prochain jour de cours'; break; } }
    }
    const st = semStats(sem, G), prev = D.prog.annees.find(a => a.id !== sem.annee && a.semestres.some(s => s.fin < sem.debut));
    const ys = prev ? yearStats(prev.id, G) : null;
    const ex = examsAhead().slice(0, 5), tasks = openTasks().sort((a, b) => (a.echeance || '9') < (b.echeance || '9') ? -1 : 1).slice(0, 6);
    const nextEx = ex[0];
    return `<div class="hero"><section><div class="spread"><div><p class="muted small" style="margin:0">${esc(label)}</p><h2>${esc(longDate(day))}</h2></div><a class="btn" href="#planning">Semaine complète</a></div>
      <div class="card">${evs.length ? evs.map(e => evRow(e)).join('') : '<p class="muted">Rien au planning.</p>'}</div></section>
      <section><div class="kpis">
        <div class="kpi blue"><b>${fmt(st.avg)}</b><span>Moyenne ${esc(sem.id)}${st.avg == null ? ' · aucune note encore' : ''}</span></div>
        <div class="kpi"><b>${ys ? fmt(ys.avg) : '—'}</b><span>Moyenne ${esc(prev?.id || '')} · ${ys ? ys.ects + '/' + ys.ectsTot + ' ECTS' : ''}</span></div>
        <div class="kpi"><b>${nextEx ? Math.max(0, Math.ceil((dt(nextEx.debut.slice(0,10)) - today()) / 864e5)) + ' j' : '—'}</b><span>${nextEx ? 'avant ' + esc(evTitle(nextEx)) : 'Aucun contrôle prévu'}</span></div>
        <div class="kpi"><b>${openTasks().length}</b><span>devoir${openTasks().length > 1 ? 's' : ''} à faire</span></div>
      </div>
      <h3 style="margin:22px 0 6px">Contrôles à venir</h3><div class="card">${ex.length ? ex.map(e => evRow(e, { withDate: true })).join('') : '<p class="muted">Aucun contrôle au planning.</p>'}</div>
      <div class="spread" style="margin:22px 0 6px"><h3>Devoirs</h3><a href="#devoirs" class="small">Tout voir</a></div><div>${tasks.length ? tasks.map(taskRow).join('') : '<p class="muted">Rien à faire. <a href="#devoirs">Ajouter un devoir</a></p>'}</div>
      </section></div>`;
  },

  planning(){
    U.week ??= 0;
    const start = addDays(monday(new Date()), 7 * U.week);
    const days = [...Array(7)].map((_, i) => addDays(start, i));
    const blocks = days.map(d => {
      const evs = eventsOn(d).filter(e => !(U.hideLight && isLight(e)));
      if (!evs.length && d.getDay() % 6 === 0) return '';
      return `<section class="day ${iso(d) === iso(new Date()) ? 'today' : ''}"><h3>${esc(longDate(d))}${iso(d) === iso(new Date()) ? ' <span class="chip">Aujourd\'hui</span>' : ''}</h3>${evs.length ? evs.map(e => evRow(e)).join('') : '<p class="muted small">Rien de prévu.</p>'}</section>`;
    }).join('');
    const end = addDays(start, 6);
    return `<div class="spread"><div><p class="muted small" style="margin:0">Semaine ${weekNo(start)}</p><h2>${start.getDate()} ${MOIS[start.getMonth()]} – ${end.getDate()} ${MOIS[end.getMonth()]}</h2></div>
      <div class="row"><button class="btn" data-w="-1" aria-label="Semaine précédente">‹</button><button class="btn" data-w="0">Cette semaine</button><button class="btn" data-w="1" aria-label="Semaine suivante">›</button></div></div>
      <div class="row" style="margin-bottom:12px"><label class="row" style="margin:0;color:var(--ink)"><input type="checkbox" id="hide-light" ${U.hideLight ? 'checked' : ''}> Masquer TPA et couleurs</label><button class="btn" id="add-ev">Ajouter un créneau perso</button></div>
      ${blocks}<p class="small muted">Planning extrait de WebAurion. Les semaines déjà passées avant l'extraction n'y figurent pas.</p>`;
  },

  notes(){
    const G = grades(), cur = currentSem();
    U.noteSem ??= cur.id;
    const tabs = IDX.sems.map(s => `<button data-sem="${s.id}" aria-pressed="${U.noteSem === s.id}">${s.id}</button>`).join('');
    const sem = semById(U.noteSem), st = semStats(sem, G), ys = yearStats(sem.annee, G);
    const ues = sem.ues.map(ue => {
      const u = ueStats(ue, G);
      const status = ue.horsUE ? '<span class="chip grey">Hors UE</span>' : u.complete ? (u.validated ? `<span class="chip ok">Validée · ${ue.ects} ECTS</span>` : `<span class="chip red">Non validée</span>`) : `<span class="chip grey">${ue.ects} ECTS · en cours</span>`;
      const rows = ue.modules.map(m => {
        const ex = U.exclus.includes(m.id), a = modAvg(m.id, G);
        const det = a.list.length ? `<div class="mod-detail"><ul>${a.list.map(g => `<li>${esc(g.libelle || 'Note')} : <b>${fmt(g.note)}</b>${g.poids && g.poids !== 1 ? ' (poids ' + g.poids + ')' : ''} · ${esc(g.source)}${g.appreciation ? ' — « ' + esc(g.appreciation) + ' »' : ''}${g.id ? ` <a href="#" data-delnote="${g.id}">retirer</a>` : ''}</li>`).join('')}</ul></div>` : '';
        return `<div class="mod" ${ex ? 'style="opacity:.45"' : ''}><div><div class="n">${esc(m.nom)}</div><div class="small muted">${esc(m.eval || '')}${ex ? ' · non concerné' : ''}</div></div><div class="c small muted">coef. ${m.coef}</div><div class="v ${a.sim ? 'sim' : ''}">${fmt(a.avg)}</div><button class="btn ghost" data-addnote="${m.id}" aria-label="Ajouter une note">+</button>${det}</div>`;
      }).join('');
      const need = u.need != null ? `<div class="need">${u.need <= 0 ? 'UE déjà assurée à 10 quelles que soient les notes restantes.' : u.need > 20 ? 'La moyenne de 10 n\'est plus atteignable sur cette UE en 1re session.' : `Il te faut <b>${fmt(u.need)}</b> de moyenne sur les modules restants pour valider l'UE.`}</div>` : '';
      return `<article class="ue"><div class="ue-h"><div><h3>${esc(ue.nom)}</h3><div class="row small" style="margin-top:4px">${status}<span class="muted">UE ${esc(ue.id)} · ${ue.pilier === 'A' ? 'académique' : 'militaire'}</span></div></div><div class="avg">${fmt(u.avg)}</div></div>${rows}${need}</article>`;
    }).join('');
    return `<div class="spread"><div><p class="muted small" style="margin:0">${esc(semById(U.noteSem).anneeLabel)}</p><h2>Notes du semestre ${esc(sem.id)}</h2></div><div class="seg" role="group" aria-label="Semestre">${tabs}</div></div>
      <div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin-bottom:18px">
        <div class="kpi blue"><b>${fmt(st.avg)}</b><span>Moyenne ${esc(sem.id)} (coefficients)</span></div>
        <div class="kpi"><b>${fmt(st.A)}</b><span>Pilier académique</span></div>
        <div class="kpi"><b>${fmt(st.M)}</b><span>Pilier militaire</span></div>
        <div class="kpi"><b>${st.ects}/${st.ectsTot}</b><span>ECTS acquis</span><div class="bar" style="margin-top:8px"><i style="width:${st.ectsTot ? Math.round(100 * st.ects / st.ectsTot) : 0}%"></i></div></div>
        <div class="kpi"><b>${fmt(ys.avg)}</b><span>Moyenne de l'année ${esc(sem.annee)}</span></div>
      </div>
      <div class="row" style="margin-bottom:14px"><label class="row" style="margin:0;color:var(--ink)"><input type="checkbox" id="show-sim" ${U.showSim ? 'checked' : ''}> Inclure mes notes simulées</label><span class="small muted">Le « + » ajoute une note réelle ou une simulation pour voir son effet.</span></div>
      ${orphans()}${ues}
      <p class="small muted">Coefficients et ECTS : ${esc(D.prog.source)}. ${esc(D.prog.regles.validation)} Notes officielles extraites de WebAurion le ${esc(D.notes.extrait_le.split('-').reverse().join('/'))}.</p>`;
  },

  devoirs(){
    const t0 = iso(new Date()), t7 = iso(addDays(new Date(), 7));
    const open = openTasks().sort((a, b) => (a.echeance || '9') < (b.echeance || '9') ? -1 : 1);
    const g = { 'En retard': open.filter(t => t.echeance && t.echeance < t0), 'Cette semaine': open.filter(t => t.echeance && t.echeance >= t0 && t.echeance <= t7), 'Plus tard': open.filter(t => t.echeance > t7), 'Sans date': open.filter(t => !t.echeance) };
    const done = U.taches.filter(t => t.fait);
    const nEx = examsAhead().filter(ev => !U.examsImported.includes(ev.debut + '|' + ev.code)).length;
    return `<div class="spread"><h2>Devoirs et examens</h2><div class="row"><button class="btn primary" id="new-task">Nouveau devoir</button>${nEx ? `<button class="btn" id="imp-ex">Ajouter les ${nEx} contrôles du planning</button>` : ''}</div></div>
      ${Object.entries(g).filter(([, l]) => l.length).map(([k, l]) => `<h3 class="group-h">${k} · ${l.length}</h3>${l.map(taskRow).join('')}`).join('') || '<p class="muted">Aucun devoir en cours.</p>'}
      ${done.length ? `<details style="margin-top:22px"><summary>Terminés (${done.length})</summary>${done.map(taskRow).join('')}</details>` : ''}`;
  },

  cours(){
    const G = grades(), cur = currentSem();
    U.courseSem ??= cur.id;
    const sems = IDX.sems.filter(s => s.annee === cur.annee || s.id === U.courseSem);
    const sem = semById(U.courseSem), now = new Date(), evs = allEvents();
    const cards = sem.ues.filter(ue => !ue.horsUE).flatMap(ue => ue.modules.filter(m => !U.exclus.includes(m.id)).map(m => {
      const mine = evs.filter(ev => evLink(ev)?.mod === m.id || (!evLink(ev)?.mod && evLink(ev)?.ue === ue.id && ue.modules.length && ue.modules[0].id === m.id));
      const next = mine.find(ev => dt(ev.fin) > now), left = mine.filter(ev => dt(ev.debut) > now).length;
      const a = modAvg(m.id, G), t = openTasks().filter(x => x.module === m.id).length, c = U.cours[m.id] || {};
      return `<button class="card course" data-course="${m.id}"><span class="small muted">UE ${esc(ue.id)} · ${esc(ue.nom)}</span><h3>${esc(m.nom)}</h3>
        <div class="small">${next ? 'Prochaine séance : <b>' + esc(shortDate(dt(next.debut))) + '</b> ' + hm(next.debut) : '<span class="muted">Plus de séance au planning</span>'}</div>
        <div class="meta"><span class="chip">coef. ${m.coef}</span>${m.eval ? `<span class="chip grey">${esc(m.eval)}</span>` : ''}${left ? `<span class="chip grey">${left} séance${left > 1 ? 's' : ''} à venir</span>` : ''}${a.avg != null ? `<span class="chip ok">${fmt(a.avg)}</span>` : ''}${t ? `<span class="chip red">${t} devoir${t > 1 ? 's' : ''}</span>` : ''}${c.moodle ? '<span class="chip grey">Moodle</span>' : ''}</div></button>`;
    })).join('');
    return `<div class="spread"><h2>Mes cours · ${esc(sem.id)}</h2><div class="seg" role="group">${sems.map(s => `<button data-csem="${s.id}" aria-pressed="${s.id === U.courseSem}">${s.id}</button>`).join('')}</div></div>
      <div class="grid">${cards}</div>
      <p class="small muted" style="margin-top:18px">Les systèmes embarqués (code ESYSEMB) sont rattachés au premier module de l'UE 5-9 : le planning ne distingue pas les deux modules.</p>`;
  },

  reglages(){
    const mods = IDX.sems.flatMap(s => s.ues.flatMap(ue => ue.modules.map(m => ({ ...m, sem: s.id }))));
    return `<h2 style="margin-bottom:16px">Réglages</h2>
      <div class="grid"><section class="card"><h3>Liens</h3>
        <label for="r-moodle">Adresse de ton Moodle</label><input type="url" id="r-moodle" placeholder="https://moodle.…" value="${esc(U.moodle)}">
        <label for="r-wa">Adresse de WebAurion</label><input type="url" id="r-wa" value="${esc(U.webaurion)}">
        <div class="row" style="margin-top:12px"><button class="btn primary" id="r-save">Enregistrer</button>${safeUrl(U.webaurion) ? `<a class="btn" href="${esc(safeUrl(U.webaurion))}" target="_blank" rel="noopener">Ouvrir WebAurion</a>` : ''}${safeUrl(U.moodle) ? `<a class="btn" href="${esc(safeUrl(U.moodle))}" target="_blank" rel="noopener">Ouvrir Moodle</a>` : ''}</div></section>
      ${srvCard()}
      <section class="card"><h3>Sauvegarde</h3><p class="small muted">Tes devoirs, notes de cours, liens et notes ajoutées sont gardés dans ce navigateur. Exporte-les pour les transférer sur un autre appareil.</p>
        <div class="row"><button class="btn" id="r-exp">Exporter (JSON)</button><label class="btn" style="margin:0;color:var(--ink)">Importer<input type="file" id="r-imp" accept="application/json" hidden></label><button class="btn danger" id="r-reset">Tout effacer</button></div></section>
      <section class="card"><h3>Données officielles</h3><p class="small">Programme : ${esc(D.prog.parcours)}.<br>Notes WebAurion : ${D.notes.notes.length} notes, mises à jour le ${esc(D.notes.extrait_le.split('-').reverse().join('/'))}.<br>Planning : ${D.planning.evenements.length ? `${D.planning.evenements.length} créneaux, du ${esc(shortDate(dt(D.planning.evenements[0].debut)))} au ${esc(shortDate(dt(D.planning.evenements.at(-1).debut)))}` : 'pas encore synchronisé'}</p><p class="small muted">${SRV ? 'Mises à jour automatiquement par le serveur local.' : 'Lance <code>uv run serveur.py</code> pour les mettre à jour automatiquement.'}</p></section></div>
      <h3 style="margin:24px 0 8px">Modules qui ne te concernent pas</h3><p class="small muted">Ils sont retirés des moyennes et des cours.</p>
      <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:4px 16px">${mods.map(m => `<label class="row" style="color:var(--ink);margin:0;min-height:40px"><input type="checkbox" data-excl="${m.id}" ${U.exclus.includes(m.id) ? 'checked' : ''}> ${esc(m.sem)} · ${esc(m.nom)}</label>`).join('')}</div>`;
  }
};

/* ---------- serveur de synchronisation ---------- */
let SRV = null;
async function etatServeur(){ try { const r = await fetch('api/etat', { cache: 'no-store' }); SRV = r.ok ? await r.json() : null; } catch(e) { SRV = null; } return SRV; }
async function api(path, body){ const r = await fetch('api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); return r.json(); }
function srvCard(){
  if (!SRV) return `<section class="card"><h3>Synchronisation WebAurion</h3><p class="small">Pour que l'appli récupère seule tes notes et ton planning, lance-la avec le serveur local :</p><pre class="small" style="background:var(--bg);padding:8px 10px;border-radius:8px">uv run serveur.py</pre><p class="small muted">ou double-clique sur l\'icône « Carnet de cours ». Tes identifiants restent sur ton ordinateur.</p></section>`;
  const quand = SRV.derniere ? new Date(SRV.derniere).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : 'jamais';
  const etat = SRV.en_cours ? '<span class="chip">Synchronisation…</span>' : SRV.succes === true ? '<span class="chip ok">OK</span>' : SRV.succes === false ? '<span class="chip red">Échec</span>' : '<span class="chip grey">—</span>';
  return `<section class="card"><h3>Synchronisation WebAurion</h3>
    ${SRV.identifiant ? `<p class="small">Connecté en tant que <b>${esc(SRV.identifiant)}</b> · identifiants dans ${SRV.stockage === 'trousseau' ? 'le trousseau du système' : 'un fichier protégé de ta session'}.</p>` : '<p class="small">Saisis tes identifiants WebAurion. Ils sont vérifiés, puis gardés <b>uniquement sur cet ordinateur</b>, jamais dans le dépôt Git.</p>'}
    <form id="s-form" autocomplete="on"><label for="s-id">Identifiant</label><input type="text" id="s-id" autocomplete="username" value="${esc(SRV.identifiant || '')}" required>
    <label for="s-pw">Mot de passe</label><input type="password" id="s-pw" autocomplete="current-password" placeholder="${SRV.identifiant ? 'Laisser vide pour garder l\'actuel' : ''}" ${SRV.identifiant ? '' : 'required'}>
    <div class="row" style="margin-top:10px"><button class="btn primary">${SRV.identifiant ? 'Mettre à jour' : 'Se connecter'}</button>${SRV.identifiant ? '<button type="button" class="btn danger" id="s-forget">Oublier</button>' : ''}</div></form>
    ${SRV.identifiant ? `<div class="row" style="margin-top:14px">${etat}<span class="small">Dernière synchro : ${esc(quand)}</span></div><p class="small muted" style="margin:6px 0">${esc(SRV.message || '')}</p>
    <div class="row"><label for="s-int" style="margin:0">Toutes les</label><select id="s-int" style="width:auto">${[30, 60, 120, 240, 480, 1440].map(m => `<option value="${m}" ${SRV.intervalle_min === m ? 'selected' : ''}>${m < 60 ? m + ' min' : m / 60 + ' h'}</option>`).join('')}</select><button type="button" class="btn" id="s-now" ${SRV.en_cours ? 'disabled' : ''}>Synchroniser maintenant</button></div>` : ''}
    <p class="small muted" style="margin:14px 0 6px">Le serveur tourne en arrière-plan et synchronise même quand cette page est fermée.</p><button type="button" class="btn danger" id="s-stop">Arrêter le serveur</button>
  </section>`;
}
function bindSrv(){
  const f = view.querySelector('#s-form'); if (!f) return;
  f.onsubmit = async e => {
    e.preventDefault();
    const id = f.querySelector('#s-id').value.trim(), pw = f.querySelector('#s-pw').value;
    if (!pw) return toast('Saisis le mot de passe');
    const b = f.querySelector('button'); b.disabled = true; b.textContent = 'Vérification…';
    const r = await api('identifiants', { identifiant: id, mot_de_passe: pw }).catch(() => ({ ok: false, message: 'Serveur injoignable' }));
    f.querySelector('#s-pw').value = '';
    toast(r.message); await etatServeur(); render();
  };
  view.querySelector('#s-forget')?.addEventListener('click', async () => { await api('oublier'); await etatServeur(); toast('Identifiants effacés'); render(); });
  view.querySelector('#s-stop')?.addEventListener('click', async e => { if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = 'Confirmer l\'arrêt (plus de synchro)'; return; } await api('arreter').catch(() => {}); SRV = null; view.innerHTML = '<h2>Serveur arrêté</h2><p>Double-clique sur « Carnet de cours » pour le relancer.</p>'; });
  view.querySelector('#s-now')?.addEventListener('click', async () => { await api('synchroniser'); toast('Synchronisation lancée'); setTimeout(poll, 1500); });
  view.querySelector('#s-int')?.addEventListener('change', async e => { await api('reglages', { intervalle_min: +e.target.value }); await etatServeur(); toast('Intervalle enregistré'); });
}
async function loadData(){
  // notes et planning sont produits par la synchro WebAurion : absents = pas encore synchronisé
  const vide = { notes: { source: 'WebAurion', extrait_le: '—', notes: [] }, planning: { source: 'WebAurion', evenements: [] } };
  const [prog, notes, planning] = await Promise.all(['programme', 'notes', 'planning'].map(f => fetch(`data/${f}.json`, { cache: 'no-store' }).then(r => { if (r.ok) return r.json(); if (vide[f]) return vide[f]; throw new Error(f); })));
  Object.assign(D, { prog, notes, planning });
}
async function poll(){
  const before = SRV?.derniere, wasRunning = SRV?.en_cours;
  await etatServeur();
  if (!SRV) return;
  const typing = document.activeElement?.matches?.('input,textarea,select');
  if ((SRV.derniere !== before && SRV.succes) ) { try { await loadData(); buildIndex(); } catch(e) {} if (modal.hidden && !typing) { render(); toast('Données WebAurion mises à jour'); } }
  else if (route() === 'reglages' && modal.hidden && !typing && (wasRunning !== SRV.en_cours)) render();
  if (SRV.en_cours) setTimeout(poll, 3000);
}

/* ---------- fiche cours ---------- */
function showCourse(id){
  const m = IDX.mods[id], ue = IDX.ues[m.ue], c = U.cours[id] ||= { moodle: '', liens: [], notes: '' };
  const now = new Date(), evs = allEvents().filter(ev => { const l = evLink(ev); return l?.mod === id || (!l?.mod && l?.ue === ue.id && ue.modules[0].id === id); });
  const next = evs.filter(ev => dt(ev.fin) > now).slice(0, 6), done = evs.filter(ev => dt(ev.fin) <= now).length;
  const a = modAvg(id, grades()), tasks = U.taches.filter(t => t.module === id && !t.fait);
  const search = safeUrl(U.moodle) ? U.moodle.replace(/\/$/, '') + '/course/search.php?search=' + encodeURIComponent(m.nom.replace(/\(.*?\)/g, '').split(/[–-]/)[0].trim()) : '';
  openModal(`<div class="spread"><div><p class="small muted" style="margin:0">UE ${esc(ue.id)} · ${esc(ue.nom)} · coef. ${m.coef}${m.eval ? ' · ' + esc(m.eval) : ''}</p><h2>${esc(m.nom)}</h2></div><button class="btn ghost" data-close>Fermer</button></div>
    <div class="row" style="margin-bottom:8px">${safeUrl(c.moodle) ? `<a class="btn primary" href="${esc(c.moodle)}" target="_blank" rel="noopener">Ouvrir sur Moodle</a>` : search ? `<a class="btn" href="${esc(search)}" target="_blank" rel="noopener">Chercher sur Moodle</a>` : ''}${a.avg != null ? `<span class="chip ok">Moyenne ${fmt(a.avg)}</span>` : '<span class="chip grey">Pas encore de note</span>'}${done ? `<span class="chip grey">${done} séance${done > 1 ? 's' : ''} passée${done > 1 ? 's' : ''}</span>` : ''}</div>
    <label for="c-moodle">Lien du cours sur Moodle</label><input type="url" id="c-moodle" placeholder="https://…/course/view.php?id=…" value="${esc(c.moodle)}">
    <label for="c-notes">Mes notes de cours</label><textarea id="c-notes" placeholder="Points clés, questions pour le prof, chapitres à revoir…">${esc(c.notes)}</textarea>
    <label>Autres liens (supports, TP, dépôts…)</label>
    <div id="c-links">${(c.liens || []).map((l, i) => `<div class="row" style="margin:4px 0">${safeUrl(l.url) ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.titre || l.url)}</a>` : esc(l.titre)} <button class="btn ghost danger" data-dl="${i}" aria-label="Retirer">×</button></div>`).join('')}</div>
    <div class="row"><input type="text" id="c-lt" placeholder="Titre" style="flex:1 1 140px"><input type="url" id="c-lu" placeholder="https://…" style="flex:2 1 200px"><button class="btn" id="c-ladd">Ajouter</button></div>
    <h3 style="margin:20px 0 6px">Prochaines séances</h3>${next.length ? next.map(ev => evRow(ev, { withDate: true })).join('') : '<p class="muted small">Aucune séance à venir au planning.</p>'}
    <div class="spread" style="margin:20px 0 6px"><h3>Devoirs</h3><button class="btn" id="c-task">Ajouter</button></div>${tasks.length ? tasks.map(taskRow).join('') : '<p class="muted small">Aucun devoir en cours.</p>'}`, b => {
    let timer;
    const persist = () => { c.moodle = b.querySelector('#c-moodle').value.trim(); c.notes = b.querySelector('#c-notes').value; save(); };
    b.querySelector('#c-notes').oninput = () => { clearTimeout(timer); timer = setTimeout(persist, 600); };
    b.querySelector('#c-moodle').onchange = () => { persist(); toast('Lien enregistré'); };
    b.querySelector('#c-ladd').onclick = () => { const t = b.querySelector('#c-lt').value.trim(), u = b.querySelector('#c-lu').value.trim(); if (!safeUrl(u)) return toast('Le lien doit commencer par https://'); persist(); c.liens.push({ titre: t, url: u }); save(); showCourse(id); };
    b.querySelectorAll('[data-dl]').forEach(x => x.onclick = () => { persist(); c.liens.splice(+x.dataset.dl, 1); save(); showCourse(id); });
    b.querySelector('#c-task').onclick = () => { persist(); taskForm({ module: id }); };
    bindTasks(b); bindEvents(b);
  });
}
function noteForm(id){
  const m = IDX.mods[id];
  openModal(`<div class="spread"><h2>Ajouter une note</h2><button class="btn ghost" data-close>Fermer</button></div><p class="muted">${esc(m.nom)} · coef. ${m.coef}</p>
    <form id="nf"><div class="row" style="align-items:flex-end"><div style="flex:1 1 120px"><label for="nf-v">Note</label><input type="number" id="nf-v" step="0.01" min="0" required></div><div style="flex:1 1 100px"><label for="nf-s">Sur</label><input type="number" id="nf-s" value="20" min="1"></div><div style="flex:1 1 100px"><label for="nf-p">Poids dans le module</label><input type="number" id="nf-p" value="1" min="0.1" step="0.1"></div></div>
    <label for="nf-l">Intitulé</label><input type="text" id="nf-l" placeholder="Contrôle, TP noté…">
    <label class="row" style="color:var(--ink)"><input type="checkbox" id="nf-sim" checked> Simulation (pour voir l'effet sur la moyenne)</label>
    <button class="btn primary" style="margin-top:12px">Ajouter</button></form>`, b => {
    b.querySelector('#nf').onsubmit = e => {
      e.preventDefault();
      const v = +b.querySelector('#nf-v').value, s = +b.querySelector('#nf-s').value || 20;
      if (isNaN(v) || v < 0 || v > s) return toast('Note invalide');
      U.notes.push({ id: uid(), module: id, note: Math.round(v / s * 2000) / 100, poids: +b.querySelector('#nf-p').value || 1, libelle: b.querySelector('#nf-l').value.trim() || 'Note', simulee: b.querySelector('#nf-sim').checked, date: iso(new Date()) });
      save(); closeModal();
    };
  });
}
function eventForm(){
  openModal(`<div class="spread"><h2>Créneau perso</h2><button class="btn ghost" data-close>Fermer</button></div>
    <form id="ef"><label for="ef-t">Intitulé</label><input type="text" id="ef-t" required>
    <div class="row"><div style="flex:1 1 200px"><label for="ef-s">Début</label><input type="datetime-local" id="ef-s" required></div><div style="flex:1 1 200px"><label for="ef-e">Fin</label><input type="datetime-local" id="ef-e" required></div></div>
    <label for="ef-l">Lieu</label><input type="text" id="ef-l"><label class="row" style="color:var(--ink)"><input type="checkbox" id="ef-x"> C'est un contrôle</label>
    <button class="btn primary" style="margin-top:12px">Ajouter</button></form>`, b => {
    b.querySelector('#ef').onsubmit = e => {
      e.preventDefault();
      const s = b.querySelector('#ef-s').value, en = b.querySelector('#ef-e').value;
      if (en <= s) return toast('La fin doit être après le début');
      U.events.push({ id: uid(), titre: b.querySelector('#ef-t').value.trim(), debut: s.slice(0,16), fin: en.slice(0,16), salle: b.querySelector('#ef-l').value.trim(), code: 'PERSO-' + uid(), examen: b.querySelector('#ef-x').checked, type: b.querySelector('#ef-x').checked ? 'CO_PERSO' : '' });
      save(); closeModal();
    };
  });
}

/* ---------- rendu & évènements ---------- */
function route(){ const h = location.hash.slice(1); return VIEWS[h] ? h : 'aujourdhui'; }
function render(){
  const r = route();
  document.querySelectorAll('#tabs a').forEach(a => { if (a.getAttribute('href') === '#' + r) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  view.innerHTML = VIEWS[r]();
  bindEvents(view); bindTasks(view);
  const $ = s => view.querySelector(s);
  view.querySelectorAll('[data-w]').forEach(b => b.onclick = () => { U.week = +b.dataset.w === 0 ? 0 : (U.week || 0) + +b.dataset.w; save(); render(); });
  $('#hide-light')?.addEventListener('change', e => { U.hideLight = e.target.checked; save(); render(); });
  $('#add-ev')?.addEventListener('click', eventForm);
  view.querySelectorAll('[data-sem]').forEach(b => b.onclick = () => { U.noteSem = b.dataset.sem; save(); render(); });
  view.querySelectorAll('[data-csem]').forEach(b => b.onclick = () => { U.courseSem = b.dataset.csem; save(); render(); });
  $('#show-sim')?.addEventListener('change', e => { U.showSim = e.target.checked; save(); render(); });
  view.querySelectorAll('[data-rattach]').forEach(sel => sel.onchange = () => { if (!sel.value) return; U.rattach[sel.dataset.rattach] = sel.value; save(); toast('Note rattachée'); render(); });
  view.querySelectorAll('[data-addnote]').forEach(b => b.onclick = () => noteForm(b.dataset.addnote));
  view.querySelectorAll('[data-delnote]').forEach(a => a.onclick = e => { e.preventDefault(); U.notes = U.notes.filter(n => n.id !== a.dataset.delnote); save(); render(); });
  $('#new-task')?.addEventListener('click', () => taskForm());
  $('#imp-ex')?.addEventListener('click', importExams);
  view.querySelectorAll('[data-course]').forEach(b => b.onclick = () => showCourse(b.dataset.course));
  view.querySelectorAll('[data-excl]').forEach(c => c.onchange = () => { U.exclus = c.checked ? [...U.exclus, c.dataset.excl] : U.exclus.filter(x => x !== c.dataset.excl); save(); });
  bindSrv();
  $('#r-save')?.addEventListener('click', () => { const m = $('#r-moodle').value.trim(), w = $('#r-wa').value.trim(); if ((m && !safeUrl(m)) || (w && !safeUrl(w))) return toast('Les adresses doivent commencer par https://'); U.moodle = m; U.webaurion = w; save(); toast('Enregistré'); render(); });
  $('#r-exp')?.addEventListener('click', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(U, null, 1)], { type: 'application/json' })); a.download = `carnet-cours-${iso(new Date())}.json`; a.click(); URL.revokeObjectURL(a.href); });
  $('#r-imp')?.addEventListener('change', async e => { try { const u = JSON.parse(await e.target.files[0].text()); if (typeof u !== 'object' || !Array.isArray(u.taches)) throw 0; loadUserFrom(u); save(); toast('Import réussi'); render(); } catch(_) { toast('Fichier invalide'); } });
  $('#r-reset')?.addEventListener('click', e => { if (e.target.dataset.sure) { localStorage.removeItem(KEY); loadUser(); toast('Données perso effacées'); render(); } else { e.target.dataset.sure = 1; e.target.textContent = 'Confirmer l\'effacement'; } });
}
function loadUserFrom(u){ try { localStorage.setItem(KEY, JSON.stringify(u)); } catch(e) {} loadUser(); }

async function init(){
  try {
    await loadData();
  } catch(e) {
    view.innerHTML = `<h2>Données introuvables</h2><p>Impossible de lire <code>data/${esc(e.message)}.json</code>.</p><p>Le programme (UE, modules, coefficients) vient du règlement des études : il ne se récupère pas sur WebAurion et n'est pas dans le dépôt Git. Copie ton <code>programme.json</code> dans le dossier <code>data/</code>. Les notes et le planning, eux, sont générés par la synchronisation WebAurion.</p><p class="muted">Ouvre aussi l'appli via un petit serveur web (voir README), pas en double-cliquant sur le fichier.</p>`;
    return;
  }
  loadUser(); buildIndex(); await etatServeur();
  document.getElementById('sub').textContent = `${D.prog.parcours} · ${currentSem().anneeLabel}`;
  render();
  addEventListener('hashchange', () => { modal.hidden = true; mbody.innerHTML = ''; render(); });
  setInterval(() => { if (modal.hidden && ['aujourdhui', 'planning'].includes(route())) render(); }, 60000);
  setInterval(poll, 60000);
}
init();
}
