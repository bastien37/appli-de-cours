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
let saveTimer;
function save(){
  U.maj = new Date().toISOString();
  try { localStorage.setItem(KEY, JSON.stringify(U)); } catch(e) { toast("Impossible d'enregistrer dans ce navigateur"); }
  if (SRV) { clearTimeout(saveTimer); saveTimer = setTimeout(() => fetch('api/perso', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(U) }).catch(() => {}), 1200); }
}
function loadUser(){
  let u = {};
  try { u = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch(e) {}
  U = Object.assign({ taches: [], cours: {}, notes: [], exclus: ['6-4.0'], events: [], moodle: '', webaurion: 'https://webaurion.ecole-air.fr', showSim: true, hideLight: true, examsImported: [], rattach: {}, moodleMap: {}, moodleFait: [], revisionsIgnorees: [] }, u);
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

/* ---------- planning : grille semaine (ordinateur) et journée (mobile) ---------- */
const KIND_LAB = { cours: 'Cours', td: 'TD / TP', exam: 'Contrôle', projet: 'Projet', mil: 'Militaire / sport', conf: 'Conférence', tpa: 'TPA', perso: 'Perso' };
const MIL = /^(M\d|AGUER|CDMT|CROSS|SPORT|TSGED|COUL|MISSION|BRIEFING)/;
function kind(ev){
  if (isExam(ev)) return 'exam';
  if (ev.code === 'TPA' || ev.code === 'VACANCES') return 'tpa';
  if (ev.perso) return 'perso';
  if (ev.code === 'PROJPLUR') return 'projet';
  if (MIL.test(ev.code) || ['MILT', 'SPORT', 'SPORT_COMP'].includes(ev.type)) return 'mil';
  if (/CONF|SOIRE/.test(ev.code) || ev.type === 'CONF') return 'conf';
  if (ev.type === 'TD_TP') return 'td';
  return 'cours';
}
const isAllDay = ev => ev.debut.slice(0, 10) !== ev.fin.slice(0, 10) || ['VACANCES', 'SFE'].includes(ev.code);
const minutes = s => +s.slice(11, 13) * 60 + +s.slice(14, 16);
function lanes(evs){                       // créneaux qui se chevauchent : côte à côte
  const out = evs.map(e => ({ e, s: minutes(e.debut), f: Math.max(minutes(e.fin), minutes(e.debut) + 20) })).sort((a, b) => a.s - b.s || b.f - a.f);
  let groupe = [], fin = -1;
  const ferme = () => { const n = Math.max(1, ...groupe.map(x => x.lane + 1)); groupe.forEach(x => x.n = n); groupe = []; };
  for (const x of out) {
    if (x.s >= fin) { ferme(); fin = -1; }
    const prises = groupe.filter(y => y.f > x.s).map(y => y.lane);
    x.lane = 0; while (prises.includes(x.lane)) x.lane++;
    groupe.push(x); fin = Math.max(fin, x.f);
  }
  ferme();
  return out;
}
function weekGrid(days){
  const now = new Date(), PX = 60;
  const timed = d => eventsOn(d).filter(e => !isAllDay(e) && !(U.hideLight && isLight(e)) && e.debut.slice(0, 10) === iso(d));
  const all = days.flatMap(timed);
  const h0 = Math.min(8, ...all.map(e => Math.floor(minutes(e.debut) / 60))), h1 = Math.max(18, ...all.map(e => Math.ceil(minutes(e.fin) / 60)));
  const H = (h1 - h0) * PX, hours = [...Array(h1 - h0 + 1)].map((_, i) => h0 + i);
  const rows = hours.map(h => `<div class="wk-line" style="top:${(h - h0) * PX}px"></div>`).join('');
  const parJour = days.map(d => eventsOn(d).filter(isAllDay));
  const bandH = Math.max(0, ...parJour.map(l => l.length)) * 30;   // même hauteur partout : les heures restent alignées
  const bandeaux = parJour.map(l => `<div class="wk-bands" style="height:${bandH}px">${l.map(e => `<div class="wk-band k-${kind(e)}" data-ev="${esc(e.debut + '|' + e.code)}" role="button" tabindex="0">${esc(evTitle(e))}</div>`).join('')}</div>`);
  const cols = days.map((d, i) => {
    const t = iso(d) === iso(now);
    const blocs = lanes(timed(d)).map(({ e, s, f, lane, n }) => {
      const top = (s - h0 * 60) * PX / 60, h = Math.max(22, (f - s) * PX / 60 - 3), k = kind(e);
      const meta = [e.type && TYPE[e.type] ? TYPE[e.type] + (e.seance ? ' n°' + e.seance : '') : '', e.salle, e.intervenant].filter(Boolean).join(' · ');
      return `<div class="wk-ev k-${k} ${dt(e.fin) < now ? 'past' : ''}" data-ev="${esc(e.debut + '|' + e.code)}" role="button" tabindex="0" style="top:${top + 1}px;height:${h}px;left:calc(${100 * lane / n}% + 3px);width:calc(${100 / n}% - 6px)">
        <span class="wk-h">${hm(e.debut)} – ${hm(e.fin)}</span><span class="wk-t">${esc(evTitle(e))}</span>${h > 75 && n < 3 ? `<span class="wk-m">${esc(meta)}</span>` : ''}</div>`;
    }).join('');
    const nowLine = t && now.getHours() >= h0 && now.getHours() < h1 ? `<div class="wk-now" style="top:${(now.getHours() * 60 + now.getMinutes() - h0 * 60) * PX / 60}px"></div>` : '';
    const ctrl = eventsOn(d).some(isExam);
    return `<div class="wk-col"><div class="wk-day ${t ? 'today' : ''}"><span>${JOURS[d.getDay()].slice(0, 3)}.</span><b>${d.getDate()}</b>${t ? '<em>Aujourd\'hui</em>' : ctrl ? '<em class="red">● contrôle</em>' : ''}</div>${bandeaux[i]}<div class="wk-body ${t ? 'today' : ''}" style="height:${H}px">${rows}${blocs}${nowLine}</div></div>`;
  }).join('');
  const kinds = [...new Set(days.flatMap(d => eventsOn(d)).map(kind))];
  const legend = Object.entries(KIND_LAB).filter(([k]) => kinds.includes(k)).map(([k, l]) => `<span class="lg"><i class="k-${k}"></i>${l}</span>`).join('');
  return `%HEAD%<div class="row" style="margin-bottom:14px;gap:16px">${legend}<label class="row" style="margin:0 0 0 auto;color:var(--ink)"><input type="checkbox" id="hide-light" ${U.hideLight ? 'checked' : ''}> Masquer TPA et couleurs</label><button class="btn" data-addev>Créneau perso</button></div>
    <div class="wk" style="grid-template-columns:44px repeat(${days.length},minmax(0,1fr))"><div class="wk-hours" style="height:${H}px;margin-top:${50 + (bandH ? bandH + 8 : 0)}px">${hours.map(h => `<span style="top:${(h - h0) * PX - 8}px">${pad(h)}h</span>`).join('')}</div>${cols}</div>`;
}
function dayMobile(days){
  const now = new Date();
  U.planDay = days.some(d => iso(d) === U.planDay) ? U.planDay : (days.find(d => iso(d) === iso(now)) ? iso(now) : iso(days[0]));
  const d = dt(U.planDay), t = U.planDay === iso(now);
  const chips = days.map(x => { const ex = eventsOn(x).some(isExam), sel = iso(x) === U.planDay; return `<button class="chipday ${sel ? 'sel' : ''}" data-pday="${iso(x)}" aria-pressed="${sel}"><span>${JOURS[x.getDay()].slice(0, 3)}</span><b>${x.getDate()}</b><i class="${ex ? 'dot' : ''}"></i></button>`; }).join('');
  const evs = eventsOn(d).filter(e => !(U.hideLight && e.code === 'COUL'));
  const cur = t ? evs.find(e => !isAllDay(e) && dt(e.debut) <= now && now < dt(e.fin) && !isLight(e)) : null;
  const passes = t ? evs.filter(e => !isAllDay(e) && dt(e.fin) <= now) : [];
  const reste = evs.filter(e => e !== cur && !passes.includes(e));
  const maintenant = cur ? (() => { const tot = dt(cur.fin) - dt(cur.debut), fait = now - dt(cur.debut), r = Math.round((dt(cur.fin) - now) / 60000);
    return `<div class="now-card" data-ev="${esc(cur.debut + '|' + cur.code)}" role="button" tabindex="0"><div class="row" style="justify-content:space-between;font-size:13px;font-weight:600;opacity:.9"><span>Maintenant · ${hm(cur.debut)} – ${hm(cur.fin)}</span><span>encore ${r >= 60 ? Math.floor(r / 60) + 'h' + pad(r % 60) : r + ' min'}</span></div>
      <b>${esc(evTitle(cur))}</b><span class="small" style="opacity:.9">${esc(evMeta(cur))}</span><div class="prog"><i style="width:${Math.round(100 * fait / tot)}%"></i></div></div>`; })() : '';
  const ligne = e => { const ex = isExam(e); return `<div class="mrow ${ex ? 'exam' : ''} ${isLight(e) ? 'light' : ''}" data-ev="${esc(e.debut + '|' + e.code)}" role="button" tabindex="0"><time>${isAllDay(e) ? 'Journée' : hm(e.debut) + '<small>' + hm(e.fin) + '</small>'}</time><div><div class="t">${esc(evTitle(e))}${ex ? ' · contrôle' : ''}</div><div class="m">${esc(evMeta(e))}</div></div></div>`; };
  return `<div class="spread" style="margin-bottom:12px"><div><p class="muted small" style="margin:0">Semaine ${weekNo(days[0])}</p><h2>${esc(JOURS[d.getDay()][0].toUpperCase() + JOURS[d.getDay()].slice(1))} ${d.getDate()}</h2></div><div class="row" style="gap:6px"><button class="btn" data-w="-1" aria-label="Semaine précédente">‹</button><button class="btn" data-w="1" aria-label="Semaine suivante">›</button><button class="btn" data-addev aria-label="Ajouter un créneau">+</button></div></div>
    <div class="chipdays">${chips}</div>${maintenant}
    <div class="spread" style="margin:16px 0 6px;align-items:center"><h3>${cur || passes.length ? 'Ensuite' : 'Programme'}</h3>${passes.length ? `<span class="small muted">${passes.length} créneau${passes.length > 1 ? 'x' : ''} passé${passes.length > 1 ? 's' : ''}</span>` : ''}</div>
    <div class="mlist">${reste.length ? reste.map(ligne).join('') : '<p class="muted small" style="padding:12px">Rien d\'autre aujourd\'hui.</p>'}</div>`;
}

/* ---------- statistiques d'heures ---------- */
const seancesDe = (m, ue, evs) => evs.filter(ev => { const l = evLink(ev); return l?.mod === m.id || (!l?.mod && l?.ue === ue.id && ue.modules[0].id === m.id); });
const duree = ev => isAllDay(ev) ? 0 : (dt(ev.fin) - dt(ev.debut)) / 36e5;
const fh = h => (Math.round(h * 2) / 2).toString().replace('.', ',') + ' h';
function heuresHtml(sem, evs){
  // les modules d'un semestre débordent sur l'autre (S6 commence en janvier) : on les suit par module, pas par date
  const now = new Date(), reels = evs.filter(e => !e.perso);
  const ligne = (nom, liste, sous = '') => {
    const fait = liste.filter(e => dt(e.fin) <= now), tot = liste.reduce((a, e) => a + duree(e), 0), h = fait.reduce((a, e) => a + duree(e), 0);
    const parType = ['CM', 'TD_TP'].map(t => liste.filter(e => e.type === t).reduce((a, e) => a + duree(e), 0));
    const ctrl = liste.filter(isExam).length, reste = liste.length - fait.length;
    return `<tr><td><b>${esc(nom)}</b>${sous ? `<div class="small muted">${esc(sous)}</div>` : ''}</td>
      <td class="num">${fh(h)} / ${fh(tot)}<div class="bar" style="margin-top:4px"><i style="width:${tot ? Math.round(100 * h / tot) : 0}%"></i></div></td>
      <td class="num">${parType[0] ? fh(parType[0]) : '—'}</td><td class="num">${parType[1] ? fh(parType[1]) : '—'}</td>
      <td class="num">${ctrl || '—'}</td><td class="num">${reste ? reste + ' séance' + (reste > 1 ? 's' : '') : '<span class="muted">terminé</span>'}</td></tr>`;
  };
  const lignes = sem.ues.filter(ue => !ue.horsUE).flatMap(ue => ue.modules.filter(m => !U.exclus.includes(m.id)).map(m => [m, seancesDe(m, ue, reels), ue])).filter(([, l]) => l.length);
  const pris = new Set(lignes.flatMap(([, l]) => l));
  const autres = {};
  reels.filter(e => !pris.has(e) && !evLink(e)?.mod && duree(e) && e.debut.slice(0, 10) >= sem.debut && e.debut.slice(0, 10) <= sem.fin).forEach(e => (autres[evTitle(e)] ||= []).push(e));
  const dansSem = [...pris, ...Object.values(autres).flat()];
  const total = dansSem.filter(e => duree(e) && e.code !== 'TPA'), fait = total.filter(e => dt(e.fin) <= now);
  const debut = D.planning.evenements[0]?.debut;
  return `<div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr));margin-bottom:18px">
      <div class="kpi blue"><b>${fh(fait.reduce((a, e) => a + duree(e), 0))}</b><span>faites sur ${fh(total.reduce((a, e) => a + duree(e), 0))} au planning (hors TPA)</span></div>
      <div class="kpi"><b>${total.length - fait.length}</b><span>séances restantes en ${esc(sem.id)}</span></div>
      <div class="kpi"><b>${dansSem.filter(e => isExam(e) && dt(e.fin) > now).length}</b><span>contrôles à venir</span></div></div>
    <div class="scroll"><table class="stack heures"><thead><tr><th>Matière</th><th>Faites / prévues</th><th>Cours</th><th>TD/TP</th><th>Contrôles</th><th>Reste</th></tr></thead><tbody>
      ${lignes.map(([m, l, ue]) => ligne(m.nom, l, ue.nom)).join('')}
      ${Object.entries(autres).sort((a, b) => b[1].length - a[1].length).map(([n, l]) => ligne(n, l)).join('')}
    </tbody></table></div>
    <p class="small muted">Calculé à partir du planning WebAurion${debut ? `, dont l'historique commence le ${esc(shortDate(dt(debut)))}` : ''} : les séances plus anciennes ne sont pas comptées.</p>`;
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
function moodleRow(e){
  const late = !e.fait && dt(e.date) < new Date();
  return `<div class="task ${e.fait ? 'done' : ''} ${late ? 'late' : ''}"><input type="checkbox" data-mfait="${esc(e.id)}" ${e.fait ? 'checked' : ''} aria-label="Marquer comme rendu">
    <div><div class="t">${safeUrl(e.url) ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.titre)}</a>` : esc(e.titre)} <span class="chip grey">Moodle</span></div><div class="small muted">${esc(e.cours || '')}</div></div>
    <div class="d">${esc(shortDate(dt(e.date)))} ${hm(e.date)}</div></div>`;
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
    return `${alertesHtml()}<div class="hero"><section><div class="spread"><div><p class="muted small" style="margin:0">${esc(label)}</p><h2>${esc(longDate(day))}</h2></div><a class="btn" href="#planning">Semaine complète</a></div>
      <div class="card">${evs.length ? evs.map(e => evRow(e)).join('') : '<p class="muted">Rien au planning.</p>'}</div></section>
      <section><div class="kpis">
        <div class="kpi blue"><b>${fmt(st.avg)}</b><span>Moyenne ${esc(sem.id)}${st.avg == null ? ' · aucune note encore' : ''}</span></div>
        <div class="kpi"><b>${ys ? fmt(ys.avg) : '—'}</b><span>Moyenne ${esc(prev?.id || '')} · ${ys ? ys.ects + '/' + ys.ectsTot + ' ECTS' : ''}</span></div>
        <div class="kpi"><b>${nextEx ? Math.max(0, Math.ceil((dt(nextEx.debut.slice(0,10)) - today()) / 864e5)) + ' j' : '—'}</b><span>${nextEx ? 'avant ' + esc(evTitle(nextEx)) : 'Aucun contrôle prévu'}</span></div>
        <div class="kpi"><b>${openTasks().length}</b><span>devoir${openTasks().length > 1 ? 's' : ''} à faire</span></div>
      </div>
      <h3 style="margin:22px 0 6px">Contrôles à venir</h3><div class="card">${ex.length ? ex.map(e => evRow(e, { withDate: true })).join('') : '<p class="muted">Aucun contrôle au planning.</p>'}</div>
      <div class="spread" style="margin:22px 0 6px"><h3>Devoirs</h3><a href="#devoirs" class="small">Tout voir</a></div><div>${tasks.length ? tasks.map(taskRow).join('') : '<p class="muted">Rien à faire. <a href="#devoirs">Ajouter un devoir</a></p>'}${moodleEcheances().filter(e => !e.fait).slice(0, 4).map(moodleRow).join('')}</div>
      </section></div>`;
  },

  planning(){
    U.week ??= 0;
    const start = addDays(monday(new Date()), 7 * U.week);
    const days = [...Array(7)].map((_, i) => addDays(start, i)).filter(d => d.getDay() % 6 !== 0 || eventsOn(d).some(e => !isLight(e) && !isAllDay(e)));
    const end = days.at(-1);
    const nav = `<div class="row"><button class="btn" data-w="-1" aria-label="Semaine précédente">‹</button><button class="btn" data-w="0">Cette semaine</button><button class="btn" data-w="1" aria-label="Semaine suivante">›</button></div>`;
    const nCtrl = days.reduce((n, d) => n + eventsOn(d).filter(isExam).length, 0);
    const titre = `${start.getDate()}${start.getMonth() !== end.getMonth() ? ' ' + MOIS[start.getMonth()] : ''} – ${end.getDate()} ${MOIS[end.getMonth()]}`;
    return `<div class="only-desk">${weekGrid(days)}</div><div class="only-mob">${dayMobile(days)}</div>`
      .replace('%HEAD%', `<div class="spread"><div><p class="muted small" style="margin:0">Semaine ${weekNo(start)}${nCtrl ? ` · ${nCtrl} contrôle${nCtrl > 1 ? 's' : ''}` : ''}</p><h2>${titre}</h2></div>${nav}</div>`);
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
    const me = moodleEcheances();
    return `<div class="spread"><h2>Devoirs et examens</h2><div class="row"><button class="btn primary" id="new-task">Nouveau devoir</button>${nEx ? `<button class="btn" id="imp-ex">Ajouter les ${nEx} contrôles du planning</button>` : ''}</div></div>
      ${Object.entries(g).filter(([, l]) => l.length).map(([k, l]) => `<h3 class="group-h">${k} · ${l.length}</h3>${l.map(taskRow).join('')}`).join('') || '<p class="muted">Aucun devoir en cours.</p>'}
      ${me.length ? `<h3 class="group-h">À rendre sur Moodle · ${me.filter(e => !e.fait).length}</h3>${me.map(moodleRow).join('')}` : ''}
      ${revisionsHtml()}
      ${done.length ? `<details style="margin-top:22px"><summary>Terminés (${done.length})</summary>${done.map(taskRow).join('')}</details>` : ''}`;
  },

  cours(){
    const G = grades(), cur = currentSem();
    U.courseSem ??= cur.id;
    const sems = IDX.sems.filter(s => s.annee === cur.annee || s.id === U.courseSem);
    const sem = semById(U.courseSem), now = new Date(), evs = allEvents();
    const cards = sem.ues.filter(ue => !ue.horsUE).flatMap(ue => ue.modules.filter(m => !U.exclus.includes(m.id)).map(m => {
      const mine = seancesDe(m, ue, evs);
      const next = mine.find(ev => dt(ev.fin) > now), left = mine.filter(ev => dt(ev.debut) > now).length;
      const a = modAvg(m.id, G), t = openTasks().filter(x => x.module === m.id).length, c = U.cours[m.id] || {};
      return `<button class="card course" data-course="${m.id}"><span class="small muted">UE ${esc(ue.id)} · ${esc(ue.nom)}</span><h3>${esc(m.nom)}</h3>
        <div class="small">${next ? 'Prochaine séance : <b>' + esc(shortDate(dt(next.debut))) + '</b> ' + hm(next.debut) : '<span class="muted">Plus de séance au planning</span>'}</div>
        <div class="meta"><span class="chip">coef. ${m.coef}</span>${m.eval ? `<span class="chip grey">${esc(m.eval)}</span>` : ''}${left ? `<span class="chip grey">${left} séance${left > 1 ? 's' : ''} à venir</span>` : ''}${a.avg != null ? `<span class="chip ok">${fmt(a.avg)}</span>` : ''}${t ? `<span class="chip red">${t} devoir${t > 1 ? 's' : ''}</span>` : ''}${c.moodle ? '<span class="chip grey">Moodle</span>' : ''}</div></button>`;
    })).join('');
    const modes = `<div class="seg" role="group" aria-label="Affichage">${[['fiches', 'Fiches'], ['heures', 'Heures']].map(([k, l]) => `<button data-cmode="${k}" aria-pressed="${(U.courseMode || 'fiches') === k}">${l}</button>`).join('')}</div>`;
    return `<div class="spread"><h2>Mes cours · ${esc(sem.id)}</h2><div class="row">${modes}<div class="seg" role="group">${sems.map(s => `<button data-csem="${s.id}" aria-pressed="${s.id === U.courseSem}">${s.id}</button>`).join('')}</div></div></div>
      ${U.courseMode === 'heures' ? heuresHtml(sem, evs) : `<div class="grid">${cards}</div>`}
      <p class="small muted" style="margin-top:18px">Les systèmes embarqués (code ESYSEMB) sont rattachés au premier module de l'UE 5-9 : le planning ne distingue pas les deux modules.</p>`;
  },

  recherche(){
    const q = norm(RQ).trim();
    if (q.length < 2) return '<h2>Recherche</h2><p class="muted">Tape au moins deux lettres dans la barre de recherche.</p>';
    const ok = (...t) => q.split(/\s+/).every(w => norm(t.join(' ')).includes(w));
    const mods = Object.values(IDX.mods).filter(m => ok(m.nom, m.ue, IDX.ues[m.ue].nom, m.eval || '', (U.cours[m.id] || {}).notes || '')).slice(0, 12);
    const evs = allEvents().filter(e => ok(evTitle(e), e.salle || '', e.intervenant || '', e.description || '', e.code, shortDate(dt(e.debut)))).slice(0, 30);
    const now = new Date(), futurs = evs.filter(e => dt(e.fin) > now), passes = evs.filter(e => dt(e.fin) <= now).reverse();
    const taches = U.taches.filter(t => ok(t.titre, t.details || '', IDX.mods[t.module]?.nom || '')).slice(0, 12);
    const docs = (D.moodle?.cours || []).flatMap(c => c.fichiers.map(f => ({ ...f, c }))).filter(f => ok(f.nom, f.titre || '', f.section || '', f.c.nom)).slice(0, 20);
    const notes = grades().filter(g => ok(g.libelle || '', g.code || '', IDX.mods[g.module]?.nom || '')).slice(0, 12);
    const bloc = (titre, n, html) => n ? `<h3 class="group-h">${titre} · ${n}</h3>${html}` : '';
    const total = mods.length + evs.length + taches.length + docs.length + notes.length;
    return `<div class="spread"><h2>« ${esc(RQ)} »</h2><span class="muted">${total} résultat${total > 1 ? 's' : ''}</span></div>
      ${bloc('Cours', mods.length, `<div class="grid">${mods.map(m => `<button class="card course" data-course="${m.id}"><span class="small muted">${esc(m.sem)} · UE ${esc(m.ue)}</span><h3>${esc(m.nom)}</h3></button>`).join('')}</div>`)}
      ${bloc('Séances à venir', futurs.length, `<div class="card">${futurs.map(e => evRow(e, { withDate: true })).join('')}</div>`)}
      ${bloc('Devoirs', taches.length, taches.map(taskRow).join(''))}
      ${bloc('Documents Moodle', docs.length, docs.map(f => `<div class="task" style="grid-template-columns:minmax(0,1fr) auto"><div><div class="t">${safeUrl(f.page) ? `<a href="${esc(f.page)}" target="_blank" rel="noopener">${esc(f.nom)}</a>` : esc(f.nom)}</div><div class="small muted">${esc(f.c.nom)} · ${esc(f.section || '')}</div></div><div class="d">${esc(f.modifie.slice(0, 10).split('-').reverse().join('/'))}</div></div>`).join(''))}
      ${bloc('Notes', notes.length, notes.map(g => `<div class="task" style="grid-template-columns:minmax(0,1fr) auto"><div><div class="t">${esc(g.libelle || g.code)}</div><div class="small muted">${esc(IDX.mods[g.module]?.nom || 'Non rattachée')}</div></div><div class="d"><b>${fmt(g.note)}</b></div></div>`).join(''))}
      ${bloc('Séances passées', passes.length, `<div class="card">${passes.map(e => evRow(e, { withDate: true, noPast: true })).join('')}</div>`)}
      ${total ? '' : '<p class="muted">Aucun résultat.</p>'}`;
  },

  reglages(){
    const mods = IDX.sems.flatMap(s => s.ues.flatMap(ue => ue.modules.map(m => ({ ...m, sem: s.id }))));
    return `<h2 style="margin-bottom:16px">Réglages</h2>
      <div class="grid"><section class="card"><h3>Liens</h3>
        <label for="r-moodle">Adresse de ton Moodle</label><input type="url" id="r-moodle" placeholder="https://moodle.…" value="${esc(U.moodle)}">
        <label for="r-wa">Adresse de WebAurion</label><input type="url" id="r-wa" value="${esc(U.webaurion)}">
        <div class="row" style="margin-top:12px"><button class="btn primary" id="r-save">Enregistrer</button>${safeUrl(U.webaurion) ? `<a class="btn" href="${esc(safeUrl(U.webaurion))}" target="_blank" rel="noopener">Ouvrir WebAurion</a>` : ''}${safeUrl(U.moodle) ? `<a class="btn" href="${esc(safeUrl(U.moodle))}" target="_blank" rel="noopener">Ouvrir Moodle</a>` : ''}</div></section>
      ${srvCard()}${moodleCard()}${notifCard()}
      <section class="card"><h3>Apparence</h3><div class="seg" role="group" aria-label="Thème">${[['clair', 'light'], ['sombre', 'dark'], ['auto', 'auto']].map(([l, k]) => `<button data-theme-set="${k}" aria-pressed="${(U.theme || 'auto') === k}">${l[0].toUpperCase() + l.slice(1)}</button>`).join('')}</div><p class="small muted">« Auto » suit le réglage de Windows.</p></section>
      ${outlookCard()}
      <section class="card"><h3>Sauvegarde</h3><p class="small muted">Tes devoirs, notes de cours, liens et notes ajoutées sont gardés dans ce navigateur. Exporte-les pour les transférer sur un autre appareil.</p>
        <div class="row"><button class="btn" id="r-exp">Exporter (JSON)</button><label class="btn" style="margin:0;color:var(--ink)">Importer<input type="file" id="r-imp" accept="application/json" hidden></label><button class="btn danger" id="r-reset">Tout effacer</button></div></section>
      <section class="card"><h3>Données officielles</h3><p class="small">Programme : ${esc(D.prog.parcours)}.<br>Notes WebAurion : ${D.notes.notes.length} notes, mises à jour le ${esc(D.notes.extrait_le.split('-').reverse().join('/'))}.<br>Planning : ${D.planning.evenements.length ? `${D.planning.evenements.length} créneaux, du ${esc(shortDate(dt(D.planning.evenements[0].debut)))} au ${esc(shortDate(dt(D.planning.evenements.at(-1).debut)))}` : 'pas encore synchronisé'}</p><p class="small muted">${SRV ? 'Mises à jour automatiquement par le serveur local.' : 'Lance <code>uv run serveur.py</code> pour les mettre à jour automatiquement.'}</p></section></div>
      <h3 style="margin:24px 0 8px">Modules qui ne te concernent pas</h3><p class="small muted">Ils sont retirés des moyennes et des cours.</p>
      <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:4px 16px">${mods.map(m => `<label class="chk"><input type="checkbox" data-excl="${m.id}" ${U.exclus.includes(m.id) ? 'checked' : ''}> ${esc(m.sem)} · ${esc(m.nom)}</label>`).join('')}</div>`;
  }
};

/* ---------- serveur de synchronisation ---------- */
let SRV = null;
async function etatServeur(){ try { const r = await fetch('api/etat', { cache: 'no-store' }); SRV = r.ok ? await r.json() : null; } catch(e) { SRV = null; } return SRV; }
async function api(path, body){ const r = await fetch('api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); return r.json(); }
function srvCard(){
  if (!SRV) return `<section class="card"><h3>Synchronisation WebAurion</h3><p class="small">Pour que l'appli récupère seule tes notes et ton planning, lance-la avec le serveur local :</p><pre class="small" style="background:var(--bg);padding:8px 10px;border-radius:8px">uv run serveur.py</pre><p class="small muted">ou double-clique sur l\'icône « Carnet de cours ». Tes identifiants restent sur ton ordinateur.</p></section>`;
  const quand = SRV.derniere ? new Date(SRV.derniere).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : 'jamais';
  const etat = SRV.en_cours ? '<span class="chip">Synchronisation…</span>' : SRV.webaurion?.succes === true ? '<span class="chip ok">OK</span>' : SRV.webaurion?.succes === false ? '<span class="chip red">Échec</span>' : '<span class="chip grey">—</span>';
  return `<section class="card"><h3>Synchronisation WebAurion</h3>
    ${SRV.identifiant ? `<p class="small">Connecté en tant que <b>${esc(SRV.identifiant)}</b> · mot de passe dans le Gestionnaire d'identifiants Windows.</p>` : '<p class="small">Saisis tes identifiants WebAurion. Ils sont vérifiés, puis gardés <b>uniquement sur cet ordinateur</b>, jamais dans le dépôt Git.</p>'}
    <form id="s-form" autocomplete="on"><label for="s-id">Identifiant</label><input type="text" id="s-id" autocomplete="username" value="${esc(SRV.identifiant || '')}" required>
    <label for="s-pw">Mot de passe</label><input type="password" id="s-pw" autocomplete="current-password" placeholder="${SRV.identifiant ? 'Laisser vide pour garder l\'actuel' : ''}" ${SRV.identifiant ? '' : 'required'}>
    <div class="row" style="margin-top:10px"><button class="btn primary">${SRV.identifiant ? 'Mettre à jour' : 'Se connecter'}</button>${SRV.identifiant ? '<button type="button" class="btn danger" id="s-forget">Oublier</button>' : ''}</div></form>
    ${SRV.identifiant ? `<div class="row" style="margin-top:14px">${etat}<span class="small">Dernière synchro : ${esc(quand)}</span></div><p class="small muted" style="margin:6px 0">${esc(SRV.webaurion?.message || '')}</p>
    <div class="row"><label for="s-int" style="margin:0">Toutes les</label><select id="s-int" style="width:auto">${[30, 60, 120, 240, 480, 1440].map(m => `<option value="${m}" ${SRV.intervalle_min === m ? 'selected' : ''}>${m < 60 ? m + ' min' : m / 60 + ' h'}</option>`).join('')}</select><button type="button" class="btn" id="s-now" ${SRV.en_cours ? 'disabled' : ''}>Synchroniser maintenant</button></div>` : ''}
    <p class="small muted" style="margin:14px 0 6px">Le serveur tourne en arrière-plan et synchronise même quand cette page est fermée.</p>
    ${SRV.identifiant ? `<h3 style="margin:16px 0 6px">Wi-Fi de l'école</h3><p class="small muted" style="margin:0 0 8px">Mêmes identifiants que WebAurion.</p>
    <div class="row" style="margin-bottom:8px"><button type="button" class="btn" id="w-co">Se connecter au Wi-Fi</button><label class="row" style="color:var(--ink);margin:0"><input type="checkbox" id="w-auto" ${SRV.wifi_auto ? 'checked' : ''}> Reconnecter automatiquement</label></div>` : ''}
    ${SRV.windows ? `<label class="row" style="color:var(--ink);margin:0 0 10px"><input type="checkbox" id="s-boot" ${SRV.demarrage ? 'checked' : ''}> Lancer le Carnet au démarrage de Windows</label>` : ''}<button type="button" class="btn danger" id="s-stop">Arrêter le serveur</button>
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
  view.querySelector('#w-co')?.addEventListener('click', async e => { e.target.disabled = true; const r = await api('wifi').catch(() => ({ message: 'Serveur injoignable' })); toast(r.message); e.target.disabled = false; });
  view.querySelector('#w-auto')?.addEventListener('change', async e => { const r = await api('wifi', { auto: e.target.checked }); toast(r.message); await etatServeur(); });
  view.querySelector('#s-boot')?.addEventListener('change', async e => { const r = await api('demarrage', { actif: e.target.checked }); toast(r.message); await etatServeur(); });
  view.querySelector('#s-stop')?.addEventListener('click', async e => { if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = 'Confirmer l\'arrêt (plus de synchro)'; return; } await api('arreter').catch(() => {}); SRV = null; view.innerHTML = '<h2>Serveur arrêté</h2><p>Double-clique sur « Carnet de cours » pour le relancer.</p>'; });
  view.querySelector('#s-now')?.addEventListener('click', async () => { await api('synchroniser'); toast('Synchronisation lancée'); setTimeout(poll, 1500); });
  view.querySelector('#s-int')?.addEventListener('change', async e => { await api('reglages', { intervalle_min: +e.target.value }); await etatServeur(); toast('Intervalle enregistré'); });
}
async function loadData(){
  // notes et planning sont produits par la synchro WebAurion : absents = pas encore synchronisé
  const vide = { notes: { source: 'WebAurion', extrait_le: '—', notes: [] }, planning: { source: 'WebAurion', evenements: [] }, moodle: { cours: [], echeances: [] } };
  const [prog, notes, planning, moodle] = await Promise.all(['programme', 'notes', 'planning', 'moodle'].map(f => fetch(`data/${f}.json`, { cache: 'no-store' }).then(r => { if (r.ok) return r.json(); if (vide[f]) return vide[f]; throw new Error(f); })));
  Object.assign(D, { prog, notes, planning, moodle });
  D.alertes = SRV ? ((await fetch('api/alertes', { cache: 'no-store' }).then(r => r.json()).catch(() => ({}))).alertes || []) : [];
}
async function poll(){
  const before = SRV?.derniere, wasRunning = SRV?.en_cours;
  await etatServeur();
  if (!SRV) return;
  const typing = document.activeElement?.matches?.('input,textarea,select');
  if (SRV.derniere !== before && !SRV.en_cours) { try { await loadData(); buildIndex(); } catch(e) {} if (modal.hidden && !typing) { render(); if ((D.alertes || []).some(a => !a.vu)) toast('Nouveautés : voir Aujourd\'hui'); } }
  else if (route() === 'reglages' && modal.hidden && !typing && (wasRunning !== SRV.en_cours)) render();
  if (SRV.en_cours) setTimeout(poll, 3000);
}

/* ---------- nouveautés (alertes de synchro) ---------- */
const ICONE = { note: 'Note', controle: 'Contrôle', planning: 'Planning', moodle: 'Moodle', echeance: 'À rendre', erreur: 'Erreur', test: 'Test' };
function alertesHtml(max = 6){
  const non = (D.alertes || []).filter(a => !a.vu);
  if (!non.length) return '';
  return `<section class="card" style="margin-bottom:18px;border:1px solid var(--blue)"><div class="spread" style="margin-bottom:6px"><h3>Nouveautés · ${non.length}</h3><button class="btn ghost" id="al-vu">Tout marquer comme lu</button></div>
    ${non.slice(0, max).map(a => `<div class="ev" style="grid-template-columns:6.5em minmax(0,1fr)"><span class="chip ${['note','controle','erreur','echeance'].includes(a.type) ? 'red' : ''}">${esc(ICONE[a.type] || a.type)}</span><div><div class="t">${a.lien && /^#[a-z]+$/.test(a.lien) ? `<a href="${a.lien}">${esc(a.titre)}</a>` : esc(a.titre)}</div><div class="m">${esc(a.texte)} · ${esc(new Date(a.date).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }))}</div></div></div>`).join('')}
    ${non.length > max ? `<p class="small muted">… et ${non.length - max} autres.</p>` : ''}</section>`;
}
async function alertesVues(){ await api('alertes/vu', {}).catch(() => {}); (D.alertes || []).forEach(a => a.vu = true); render(); }

/* ---------- Moodle ---------- */
const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ');
const VIDES = new Set('de du des la le les et a l d en pour sur au aux un une n2 n1 i ii'.split(' '));
const mots = t => norm(t).split(/\s+/).filter(w => w.length > 2 && !VIDES.has(w));
function moodleCours(modId){
  const cours = D.moodle?.cours || [];
  if (U.moodleMap[modId] !== undefined) return cours.filter(c => U.moodleMap[modId].includes(c.id));
  const m = IDX.mods[modId]; if (!m || !cours.length) return [];
  const codes = (m.aurion || IDX.ues[m.ue].aurion || []).map(c => c.toLowerCase());
  const mm = mots(m.nom.replace(/\(.*?\)/g, '').replace(/^Mineure I+ – /, ''));
  let best = null, score = 0;
  for (const c of cours) {
    const cm = new Set(mots(c.nom + ' ' + c.court));
    let sc = mm.filter(w => cm.has(w)).length / Math.max(1, mm.length);
    if (codes.some(k => norm(c.court).split(' ').includes(k) || norm(c.nom).split(' ').includes(k))) sc += 1;
    if (sc > score) { score = sc; best = c; }
  }
  return score >= 0.6 ? [best] : [];
}
function moodleEcheances(){
  const now = new Date();
  return (D.moodle?.echeances || []).filter(e => dt(e.date) > addDays(now, -2)).map(e => ({ ...e, fait: U.moodleFait.includes(e.id) }));
}

/* ---------- révisions proposées ---------- */
function revisions(){
  const now = new Date(), lim = addDays(now, 21);
  const exams = [
    ...examsAhead().map(ev => ({ cle: ev.debut + '|' + ev.code, date: dt(ev.debut), mod: evLink(ev)?.mod, titre: evTitle(ev) })),
    ...U.taches.filter(t => !t.fait && t.type === 'Examen' && t.echeance && t.source !== 'planning').map(t => ({ cle: 't' + t.id, date: dt(t.echeance + 'T08:00'), mod: t.module, titre: t.titre.replace(/^Contrôle : /, '') }))
  ].filter(x => x.date > now && x.date < lim).sort((a, b) => a.date - b.date);
  const pris = new Set(U.events.map(e => e.debut));
  const tpa = allEvents().filter(ev => ev.code === 'TPA' && dt(ev.debut) > now && !pris.has(ev.debut));
  const soirs = d => { const s = new Date(d); s.setHours(18, 30, 0, 0); return s; };
  const props = [];
  for (const ex of exams) {
    const coef = IDX.mods[ex.mod]?.coef || 20, n = Math.min(4, Math.max(1, Math.round(coef / 12)));
    let cands = tpa.filter(ev => dt(ev.debut) < ex.date && !pris.has(ev.debut)).map(ev => ({ debut: ev.debut, fin: ev.fin, ou: 'TPA' }));
    if (cands.length < n) for (let d = new Date(today()); d < ex.date; d = addDays(d, 1)) {
      const s = soirs(d); if (s <= now || d.getDay() === 6) continue;
      const busy = eventsOn(d).some(ev => dt(ev.fin) > s && !isLight(ev));
      const deb = `${iso(d)}T18:30`; if (!busy && !pris.has(deb)) cands.push({ debut: deb, fin: `${iso(d)}T19:30`, ou: 'Soirée' });
    }
    cands = cands.filter(c => dt(c.fin) <= ex.date).sort((a, b) => a.debut < b.debut ? -1 : 1);
    const choix = n >= cands.length ? cands : [...Array(n)].map((_, i) => cands[Math.round((cands.length - 1) * (i + 1) / n)]);
    for (const c of choix) { if (pris.has(c.debut)) continue; pris.add(c.debut); const cle = ex.cle + '@' + c.debut; if (!U.revisionsIgnorees.includes(cle)) props.push({ ...c, cle, ex }); }
  }
  return props.sort((a, b) => a.debut < b.debut ? -1 : 1);
}
function revisionsHtml(){
  const r = revisions();
  if (!r.length) return '';
  return `<section class="card" style="margin:18px 0"><div class="spread" style="margin-bottom:4px"><h3>Révisions proposées · ${r.length}</h3><button class="btn" id="rev-all">Tout ajouter au planning</button></div>
    <p class="small muted" style="margin:0 0 6px">Placées dans tes TPA libres (ou en soirée), plus nombreuses pour les gros coefficients, réparties jusqu'au contrôle.</p>
    ${r.map(x => `<div class="task"><span class="chip ${x.ou === 'TPA' ? '' : 'grey'}" style="justify-self:center">${x.ou}</span><div><div class="t">Réviser : ${esc(x.ex.titre)}</div><div class="small muted">${esc(shortDate(dt(x.debut)))} ${hm(x.debut)}–${hm(x.fin)} · contrôle le ${esc(shortDate(x.ex.date))}</div></div><div class="row" style="gap:4px"><button class="btn" data-rev="${esc(x.cle)}">Ajouter</button><button class="btn ghost" data-revno="${esc(x.cle)}" aria-label="Ignorer">×</button></div></div>`).join('')}</section>`;
}
function bindRevisions(){
  const r = revisions(), add = x => U.events.push({ id: uid(), titre: 'Révision · ' + x.ex.titre, debut: x.debut, fin: x.fin, salle: x.ou === 'TPA' ? 'TPA' : '', code: 'REVISION-' + uid(), module: x.ex.mod || undefined, type: '' });
  view.querySelectorAll('[data-rev]').forEach(b => b.onclick = () => { const x = r.find(y => y.cle === b.dataset.rev); if (x) { add(x); save(); toast('Ajouté au planning'); render(); } });
  view.querySelectorAll('[data-revno]').forEach(b => b.onclick = () => { U.revisionsIgnorees.push(b.dataset.revno); save(); render(); });
  view.querySelector('#rev-all')?.addEventListener('click', () => { r.forEach(add); save(); toast(`${r.length} révisions ajoutées`); render(); });
}

/* ---------- réglages : Moodle & notifications ---------- */
function moodleCard(){
  if (!SRV) return '';
  const m = D.moodle || {};
  const st = SRV.moodle || {};
  return `<section class="card"><h3>Moodle</h3>
    ${SRV.moodle_connecte ? `<p class="small">Connecté${m.utilisateur ? ' en tant que <b>' + esc(m.utilisateur) + '</b>' : ''} · ${(m.cours || []).length} cours suivis.</p><p class="small muted">${esc(st.message || '')}</p>` : '<p class="small">La connexion Moodle de l\'école passe par Microsoft : l\'appli utilise un <b>jeton</b>, comme l\'appli mobile Moodle. Il expire au bout de quelques jours ; l\'appli te prévient, et le renouveler prend un clic.</p>'}
    <div class="row"><button class="btn primary" id="m-co">${SRV.moodle_connecte ? 'Renouveler le jeton' : 'Connecter Moodle'}</button>${SRV.moodle_connecte ? '<button class="btn danger" id="m-off">Déconnecter</button>' : ''}</div>
    <details style="margin-top:10px"><summary class="small">Si rien ne se passe après la connexion</summary><p class="small">Le navigateur affiche une demande d'ouverture d'un lien <code>moodlemobile://</code>. Si le raccourci a été installé, accepte. Sinon, copie ce lien (ou le jeton de 32 caractères) et colle-le ici :</p>
      <div class="row"><input type="text" id="m-val" placeholder="moodlemobile://token=… ou jeton" style="flex:1 1 220px"><button class="btn" id="m-paste">Valider</button></div></details>
    <label for="m-ical">Lien d'export du calendrier Moodle (facultatif, n'expire pas)</label>
    <div class="row"><input type="url" id="m-ical" placeholder="${SRV.moodle_ical ? 'Enregistré · coller un nouveau lien pour remplacer' : 'https://…/calendar/export_execute.php?…'}" style="flex:1 1 220px"><button class="btn" id="m-ical-ok">Enregistrer</button></div>
    <p class="small muted">Moodle › Calendrier › Importer ou exporter des calendriers › Exporter › « Obtenir l'adresse du calendrier ». Sert de secours pour les échéances quand le jeton a expiré.</p></section>`;
}
function notifCard(){
  if (!SRV) return '';
  return `<section class="card"><h3>Alertes</h3><p class="small">Nouvelle note, contrôle ajouté, créneau modifié, nouveau document ou devoir Moodle : tu es prévenu après chaque synchro.</p>
    ${SRV.windows ? `<label class="row" style="color:var(--ink)"><input type="checkbox" id="n-win" ${SRV.notif_windows ? 'checked' : ''}> Notifications Windows</label>` : ''}
    <label for="n-ntfy">Sur ton téléphone avec ntfy (facultatif)</label><div class="row"><input type="url" id="n-ntfy" placeholder="https://ntfy.sh/un-nom-secret-a-toi" value="${esc(SRV.ntfy || '')}" style="flex:1 1 220px"><button class="btn" id="n-save">Enregistrer</button></div>
    <p class="small muted">Installe l'appli ntfy, abonne-toi à un nom long et difficile à deviner : quiconque le connaît voit tes alertes.</p>
    <button class="btn" id="n-test">Envoyer une notification de test</button></section>`;
}
function outlookCard(){
  if (!SRV) return '';
  return `<section class="card"><h3>Planning dans Outlook</h3>
    <p class="small">Le Carnet écrit tes séances dans un calendrier <b>« Carnet de cours »</b> d'Outlook classique : lieu, une couleur par matière, <b style="color:var(--red)">rouge pour tous les contrôles</b> et rappel la veille.</p>
    ${SRV.windows ? `<div class="row" style="margin:8px 0"><button class="btn primary" id="o-push">Envoyer le planning dans Outlook</button></div>
    <label class="row" style="color:var(--ink);margin:0"><input type="checkbox" id="o-auto" ${SRV.outlook_auto ? 'checked' : ''}> Mettre à jour Outlook après chaque synchro</label>` : '<p class="small muted">Disponible sous Windows avec Outlook classique.</p>'}
    <h3 style="margin:16px 0 6px">Nouvel Outlook</h3>
    ${SRV.microsoft_connecte ? `<p class="small">Compte Microsoft connecté : les outils agissent sur le calendrier du nouvel Outlook.</p><button class="btn danger" id="ms-off">Déconnecter</button>`
      : `<p class="small muted" style="margin:0 0 8px">Le nouvel Outlook ne se pilote pas depuis le PC : connecte ton compte Microsoft de l'école sur la page Microsoft (le Carnet ne voit pas ton mot de passe). Si l'école refuse, la recherche de doublons passe par l'Outlook classique, qui voit le même calendrier s'il est relié à ton compte.</p>
         <button class="btn primary" id="ms-co">Connecter mon compte Microsoft</button><div id="ms-code" class="small" style="margin-top:8px">${esc(SRV.ms_message || '')}</div>`}
    ${SRV.windows || SRV.microsoft_connecte ? `<h3 style="margin:16px 0 6px">Doublons</h3><p class="small muted" style="margin:0 0 8px">Rendez-vous <b>à venir</b> sur le même créneau dont le titre le plus court correspond au début de l'autre (ex. « Réseaux avancés » et « Réseaux avancés (téléphonie, GSM, VoIP) »), dans ton calendrier principal. Le passé n'est pas touché. Un seul exemplaire est gardé ; les autres vont dans « Éléments supprimés ».</p>
    <div class="row"><button class="btn" id="o-dbl">Chercher les doublons</button></div><div id="o-dbl-res" class="small" style="margin-top:8px"></div>` : ''}
    <p class="small muted">Si tu t'étais abonné au lien <code>planning.ics</code>, supprime cet abonnement dans Outlook (clic droit sur le calendrier › Supprimer) pour éviter les doublons.</p></section>`;
}
function bindMoodleNotif(){
  const $ = s => view.querySelector(s);
  $('#m-co')?.addEventListener('click', async () => {
    const w = window.open('about:blank', '_blank');
    const r = await api('moodle/connecter').catch(() => ({ ok: false, message: 'Serveur injoignable' }));
    if (!r.ok) { w?.close(); return toast(r.message); }
    if (w) w.location = r.url; else location.href = r.url;
    toast('Connecte-toi à Moodle, puis accepte l\'ouverture du lien');
    let n = 0; const t = setInterval(async () => { await etatServeur(); if (SRV?.moodle_connecte && SRV.moodle?.succes !== false || ++n > 60) { clearInterval(t); await loadData().catch(() => {}); render(); } }, 5000);
  });
  $('#m-off')?.addEventListener('click', async () => { await api('moodle/oublier'); await etatServeur(); render(); });
  $('#m-paste')?.addEventListener('click', async () => { const r = await api('moodle/jeton', { valeur: $('#m-val').value.trim() }); toast(r.message); await etatServeur(); render(); });
  $('#m-ical-ok')?.addEventListener('click', async () => { const r = await api('moodle/ical', { url: $('#m-ical').value.trim() }); toast(r.message); await etatServeur(); render(); });
  $('#n-win')?.addEventListener('change', async e => { await api('reglages', { notif_windows: e.target.checked }); toast('Enregistré'); });
  $('#n-save')?.addEventListener('click', async () => { const r = await api('reglages', { ntfy: $('#n-ntfy').value.trim() }); toast(r.ok ? 'Enregistré' : r.message); await etatServeur(); });
  $('#n-test')?.addEventListener('click', async () => { await api('notifier/test'); toast('Notification envoyée'); });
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
    ${moodleFiche(id)}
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
    b.querySelector('#c-mmap')?.addEventListener('change', e => { persist(); const v = e.target.value; if (v === 'auto') delete U.moodleMap[id]; else U.moodleMap[id] = v ? [+v] : []; save(); showCourse(id); });
    b.querySelector('#c-dossier')?.addEventListener('click', async e => {
      persist(); e.target.disabled = true; e.target.textContent = 'Préparation… (téléchargement des supports)';
      if (SRV) await fetch('api/perso', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(U) }).catch(() => {});
      const ids = moodleCours(id).map(c => c.id).join(',');
      const a = document.createElement('a'); a.href = `api/dossier?module=${encodeURIComponent(id)}&cours=${ids}`; a.click();
      setTimeout(() => { e.target.disabled = false; e.target.textContent = 'Télécharger le dossier de révision'; }, 4000);
    });
    b.querySelector('#c-copy')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(b.querySelector('#c-consigne').textContent); toast('Message copié'); } catch(e) { toast('Copie refusée : sélectionne le texte'); } });
  });
}
function moodleFiche(id){
  const m = IDX.mods[id], liste = moodleCours(id), tous = D.moodle?.cours || [];
  const sel = U.moodleMap[id] !== undefined ? (U.moodleMap[id][0] ?? '') : 'auto';
  const docs = liste.flatMap(c => c.fichiers.map(f => ({ ...f, c }))).sort((a, b) => a.modifie < b.modifie ? 1 : -1);
  const msg = `Voici mes supports de cours et mes notes pour le module « ${m.nom} » (${m.eval || 'évaluation'}). 1. Fais-moi une fiche de révision d'une à deux pages : notions clés, définitions, formules, schémas à connaître, pièges fréquents. 2. Puis un quiz de 10 questions (QCM et questions ouvertes) avec corrigé détaillé, du plus simple au plus difficile. 3. Termine par les 3 points sur lesquels insister si je n'ai qu'une heure. Appuie-toi uniquement sur ces documents et signale ce qui te semble manquer.`;
  return `<h3 style="margin:20px 0 6px">Moodle</h3>
    ${tous.length ? `<div class="row"><label for="c-mmap" style="margin:0">Cours Moodle</label><select id="c-mmap" style="flex:1 1 240px"><option value="auto" ${sel === 'auto' ? 'selected' : ''}>Automatique${sel === 'auto' && liste[0] ? ' · ' + esc(liste[0].nom) : ' · aucun trouvé'}</option><option value="" ${sel === '' ? 'selected' : ''}>Aucun</option>${tous.map(c => `<option value="${c.id}" ${sel === c.id ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}</select>${liste[0] && safeUrl(liste[0].url) ? `<a class="btn" href="${esc(liste[0].url)}" target="_blank" rel="noopener">Ouvrir le cours</a>` : ''}</div>` : `<p class="small muted">${SRV ? 'Connecte Moodle dans Réglages pour voir les documents du cours.' : 'Lance le serveur local pour synchroniser Moodle.'}</p>`}
    ${docs.length ? `<details ${docs.length <= 6 ? 'open' : ''} style="margin-top:8px"><summary class="small">${docs.length} document${docs.length > 1 ? 's' : ''}</summary>${docs.slice(0, 40).map(f => `<div class="small" style="padding:4px 0;border-bottom:1px solid var(--line)">${safeUrl(f.page) ? `<a href="${esc(f.page)}" target="_blank" rel="noopener">${esc(f.nom)}</a>` : esc(f.nom)} <span class="muted">· ${esc(f.section || '')} · ${esc(f.modifie.slice(0, 10).split('-').reverse().join('/'))}</span></div>`).join('')}</details>` : ''}
    <h3 style="margin:20px 0 6px">Fiche de révision et quiz</h3>
    <p class="small">${SRV ? 'Télécharge un dossier avec les supports Moodle du cours et tes notes, puis donne-le à Claude avec le message ci-dessous.' : 'Disponible avec le serveur local.'}</p>
    ${SRV ? `<div class="row"><button class="btn primary" id="c-dossier">Télécharger le dossier de révision</button><button class="btn" id="c-copy">Copier le message pour Claude</button></div><p class="small muted" id="c-consigne" style="margin-top:8px;background:var(--panel);padding:10px;border-radius:8px">${esc(msg)}</p>` : ''}`;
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

/* ---------- recherche & thème ---------- */
let RQ = '';
const champ = document.getElementById('q');
champ?.addEventListener('input', () => { RQ = champ.value; if (route() !== 'recherche') location.hash = 'recherche'; else render(); });
champ?.addEventListener('keydown', e => { if (e.key === 'Escape') { champ.value = RQ = ''; history.back(); } });
function appliquerTheme(){ if (U.theme && U.theme !== 'auto') document.documentElement.dataset.theme = U.theme; else delete document.documentElement.dataset.theme; }

/* ---------- rendu & évènements ---------- */
function route(){ const h = location.hash.slice(1); return VIEWS[h] ? h : 'aujourdhui'; }
function render(){
  const r = route();
  document.querySelectorAll('#tabs a, #bottom-nav a').forEach(a => { if (a.getAttribute('href') === '#' + r) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  view.innerHTML = VIEWS[r]();
  bindEvents(view); bindTasks(view);
  const $ = s => view.querySelector(s);
  view.querySelectorAll('[data-w]').forEach(b => b.onclick = () => { U.week = +b.dataset.w === 0 ? 0 : (U.week || 0) + +b.dataset.w; save(); render(); });
  view.querySelectorAll('[data-pday]').forEach(b => b.onclick = () => { U.planDay = b.dataset.pday; save(); render(); });
  view.querySelectorAll('#hide-light').forEach(c => c.onchange = e => { U.hideLight = e.target.checked; save(); render(); });
  view.querySelectorAll('[data-addev]').forEach(b => b.onclick = eventForm);
  view.querySelectorAll('[data-sem]').forEach(b => b.onclick = () => { U.noteSem = b.dataset.sem; save(); render(); });
  view.querySelectorAll('[data-cmode]').forEach(b => b.onclick = () => { U.courseMode = b.dataset.cmode; save(); render(); });
  view.querySelectorAll('[data-csem]').forEach(b => b.onclick = () => { U.courseSem = b.dataset.csem; save(); render(); });
  $('#show-sim')?.addEventListener('change', e => { U.showSim = e.target.checked; save(); render(); });
  view.querySelectorAll('[data-rattach]').forEach(sel => sel.onchange = () => { if (!sel.value) return; U.rattach[sel.dataset.rattach] = sel.value; save(); toast('Note rattachée'); render(); });
  view.querySelectorAll('[data-addnote]').forEach(b => b.onclick = () => noteForm(b.dataset.addnote));
  view.querySelectorAll('[data-delnote]').forEach(a => a.onclick = e => { e.preventDefault(); U.notes = U.notes.filter(n => n.id !== a.dataset.delnote); save(); render(); });
  $('#new-task')?.addEventListener('click', () => taskForm());
  $('#imp-ex')?.addEventListener('click', importExams);
  view.querySelectorAll('[data-course]').forEach(b => b.onclick = () => showCourse(b.dataset.course));
  view.querySelectorAll('[data-excl]').forEach(c => c.onchange = () => { U.exclus = c.checked ? [...U.exclus, c.dataset.excl] : U.exclus.filter(x => x !== c.dataset.excl); save(); });
  bindSrv(); bindMoodleNotif(); bindRevisions();
  view.querySelectorAll('table.stack').forEach(t => { const h = [...t.tHead.rows[0].cells].map(c => c.textContent); t.querySelectorAll('tbody tr').forEach(r => [...r.cells].forEach((c, i) => c.dataset.l = h[i] || '')); });
  view.querySelectorAll('[data-theme-set]').forEach(b => b.onclick = () => { U.theme = b.dataset.themeSet; save(); appliquerTheme(); render(); });
  $('#o-push')?.addEventListener('click', async e => { e.target.disabled = true; e.target.textContent = 'Envoi dans Outlook… (jusqu\'à une minute)'; const r = await api('outlook').catch(() => ({ message: 'Serveur injoignable' })); toast(r.message); e.target.disabled = false; e.target.textContent = 'Envoyer le planning dans Outlook'; });
  $('#ms-co')?.addEventListener('click', async () => {
    const r = await api('microsoft/connecter').catch(() => ({ ok: false, message: 'Serveur injoignable' }));
    const z = $('#ms-code');
    if (!r.ok) { z.textContent = r.message; return; }
    z.textContent = 'Connecte-toi sur la page Microsoft qui vient de s\'ouvrir, avec ton compte de l\'école.';
    if (safeUrl(r.url)) window.open(r.url, '_blank');
    let n = 0; const t = setInterval(async () => { await etatServeur(); if (SRV?.microsoft_connecte || ++n > 120) { clearInterval(t); render(); } else if (SRV?.ms_message && !/attente/.test(SRV.ms_message)) { clearInterval(t); z.textContent = SRV.ms_message; } }, 4000);
  });
  $('#ms-off')?.addEventListener('click', async () => { await api('microsoft/oublier'); await etatServeur(); render(); });
  $('#o-dbl')?.addEventListener('click', async e => {
    const zone = $('#o-dbl-res'); e.target.disabled = true; zone.textContent = 'Analyse du calendrier…';
    const r = await api('outlook/doublons', {}).catch(() => ({ ok: false, message: 'Serveur injoignable' }));
    e.target.disabled = false;
    if (!r.ok) { zone.textContent = r.message; return; }
    if (!r.doublons) { zone.textContent = 'Aucun doublon trouvé.'; return; }
    zone.innerHTML = `${r.compte ? `<p class="muted">Calendrier analysé : ${esc(r.compte)} (Outlook classique)</p>` : ''}<p><b>${r.doublons} doublon${r.doublons > 1 ? 's' : ''}</b> trouvé${r.doublons > 1 ? 's' : ''}, par exemple :</p><ul style="margin:4px 0 8px;padding-left:18px">${r.exemples.map(x => `<li>${esc(x)}</li>`).join('')}</ul><button class="btn danger" id="o-dbl-ok">Supprimer les ${r.doublons} doublons</button>`;
    zone.querySelector('#o-dbl-ok').onclick = async b => { b.target.disabled = true; b.target.textContent = 'Suppression…'; const s = await api('outlook/doublons', { supprimer: true }).catch(() => ({ ok: false, message: 'Serveur injoignable' })); zone.textContent = s.ok ? `${s.doublons} doublon${s.doublons > 1 ? 's' : ''} supprimé${s.doublons > 1 ? 's' : ''} (récupérables dans « Éléments supprimés »).` : s.message; };
  });
  $('#o-auto')?.addEventListener('change', async e => { const r = await api('outlook', { auto: e.target.checked }); toast(r.message); await etatServeur(); });
  $('#al-vu')?.addEventListener('click', alertesVues);
  view.querySelectorAll('[data-mfait]').forEach(c => c.onchange = () => { U.moodleFait = c.checked ? [...U.moodleFait, c.dataset.mfait] : U.moodleFait.filter(x => x !== c.dataset.mfait); save(); render(); });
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
  loadUser(); appliquerTheme(); await etatServeur(); buildIndex();
  if (SRV) {
    try { await loadData(); } catch(e) {}
    const p = await fetch('api/perso', { cache: 'no-store' }).then(r => r.json()).catch(() => null);
    if (p && p.maj && (!U.maj || p.maj > U.maj)) loadUserFrom(p);
    else if (U.maj && (!p || !p.maj || U.maj > p.maj)) save();
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) navigator.serviceWorker.register('sw.js').catch(() => {});
  document.getElementById('sub').textContent = `${D.prog.parcours} · ${currentSem().anneeLabel}`;
  render();
  addEventListener('hashchange', () => { modal.hidden = true; mbody.innerHTML = ''; render(); });
  setInterval(() => { if (modal.hidden && ['aujourdhui', 'planning'].includes(route())) render(); }, 60000);
  setInterval(poll, 60000);
}
init();
}
