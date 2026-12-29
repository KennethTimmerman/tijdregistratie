'use strict';
/* =====================================================================
   Tijdregistratie – v0.18 (naam, logo en opslag per klant: zie config.js)
   Eén bestand, geen build-stap. Gegevens worden lokaal bewaard
   (localStorage). In de Android-versie vervangen we enkel de laag
   "Opslag" door SQLite/Preferences; de rest blijft gelijk.
   ===================================================================== */

/* ---------------- Opslag ---------------- */
const APP = Object.assign({ naam: 'Tijdregistratie', kort: 'Tijdregistratie', slug: 'tijdregistratie', opslag: 'tijdregistratie',
  demoWerk: ['Extra werk', 'Herstelling', 'Spoedinterventie'] }, self.APP || {});
const VERSIE = 'v0.18';
const MATERIALEN = !!(APP.functies && APP.functies.materialen);
const SLEUTEL = APP.opslag + '.v1';
if (APP.accent2) document.documentElement.style.setProperty('--accent-2', APP.accent2);

const STATUSSEN = ['niet_gefactureerd', 'gefactureerd', 'betaald'];
const STATUS_LABEL = { niet_gefactureerd: 'Niet gefactureerd', gefactureerd: 'Gefactureerd', betaald: 'Betaald' };
const STATUS_KORT = { niet_gefactureerd: 'Te factureren', gefactureerd: 'Gefactureerd', betaald: 'Betaald' };

function legeDb() { return { versie: 1, klanten: [], registraties: [], planning: [], dagplanning: [], artikels: [], kluis: null, instellingen: {} }; }

const Opslag = {
  laad() {
    try {
      const ruw = localStorage.getItem(SLEUTEL);
      if (ruw) return Object.assign(legeDb(), JSON.parse(ruw));
    } catch (e) { console.error('Laden mislukt', e); }
    return legeDb();
  },
  bewaar(data) { localStorage.setItem(SLEUTEL, JSON.stringify(data)); },
};

let db = Opslag.laad();
function bewaar() {
  try { Opslag.bewaar(db); }
  catch (e) { toast('Opslaan mislukt: ' + e.message); }
}

/* ---------------- Hulpfuncties ---------------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const pad = n => String(n).padStart(2, '0');
const nieuwId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const nu = () => new Date().toISOString();

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function minNaarTijd(m) { return pad(Math.floor(m / 60)) + ':' + pad(m % 60); }
function fmtUren(m) { const t = m < 0 ? '-' : ''; m = Math.abs(m); return t + Math.floor(m / 60) + ':' + pad(m % 60); }
function fmtDec(m) { return (m / 60).toLocaleString('nl-BE', { maximumFractionDigits: 2 }) + ' u'; }
function isoDatum(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
const vandaag = () => isoDatum(new Date());
function fmtDatum(iso, lang = false) {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00:00');
  return lang
    ? d.toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : d.toLocaleDateString('nl-BE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}
const netto = r => r.einde - r.start - r.pauze;
const klantVan = id => db.klanten.find(k => k.id === id);
const klantNaam = id => klantVan(id)?.naam ?? '(onbekende klant)';
const actieveKlanten = () => db.klanten.filter(k => k.actief).sort((a, b) => a.naam.localeCompare(b.naam, 'nl'));

function toast(tekst) {
  const t = $('#toast');
  t.textContent = tekst;
  t.classList.add('zicht');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('zicht'), 2400);
}

function download(naam, inhoud, type) {
  const blob = new Blob([inhoud], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = naam;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/* ---------------- Btw-nummer ---------------- */
// Bewaard zonder spaties/punten, bv. BE0123456789. Belgische nummers worden
// gecontroleerd met de officiële modulo-97-controle; andere EU-landen enkel op vorm.
function normBtw(v) {
  let s = String(v || '').toUpperCase().replace(/[\s.\-]/g, '');
  if (/^\d{9,10}$/.test(s)) s = 'BE' + s;           // enkel cijfers ingegeven: Belgisch
  if (/^BE\d{9}$/.test(s)) s = 'BE0' + s.slice(2);  // oud formaat met 9 cijfers
  return s;
}
function controleerBtw(s) {
  if (!s) return '';
  if (s.startsWith('BE')) {
    if (!/^BE[01]\d{9}$/.test(s)) return 'Een Belgisch btw-nummer heeft 10 cijfers en begint met 0 of 1 (bv. BE 0123.456.789).';
    const n = s.slice(2);
    if (97 - (parseInt(n.slice(0, 8), 10) % 97) !== parseInt(n.slice(8), 10)) return 'Dit Belgisch btw-nummer klopt niet (controlegetal fout). Kijk het even na.';
    return '';
  }
  if (!/^[A-Z]{2}[0-9A-Z]{2,13}$/.test(s)) return 'Het btw-nummer lijkt niet correct. Begin met de landcode, bv. BE of NL.';
  return '';
}
function fmtBtw(s) {
  return /^BE\d{10}$/.test(s || '') ? `BE ${s.slice(2, 6)}.${s.slice(6, 9)}.${s.slice(9)}` : (s || '');
}

/* ---------------- Periodes & berekeningen ---------------- */
const PERIODES = [
  ['week', 'Deze week'], ['maand', 'Deze maand'], ['vorige_maand', 'Vorige maand'],
  ['jaar', 'Dit jaar'], ['alles', 'Alles'], ['aangepast', 'Aangepast'],
];

function periodeBereik(f) {
  const n = new Date(), y = n.getFullYear(), m = n.getMonth();
  switch (f.periode) {
    case 'week': {
      const ma = new Date(y, m, n.getDate() - ((n.getDay() + 6) % 7));
      const zo = new Date(ma.getFullYear(), ma.getMonth(), ma.getDate() + 6);
      return [isoDatum(ma), isoDatum(zo)];
    }
    case 'maand': return [isoDatum(new Date(y, m, 1)), isoDatum(new Date(y, m + 1, 0))];
    case 'vorige_maand': return [isoDatum(new Date(y, m - 1, 1)), isoDatum(new Date(y, m, 0))];
    case 'jaar': return [y + '-01-01', y + '-12-31'];
    case 'aangepast': return [f.van || '0000-01-01', f.tot || '9999-12-31'];
    default: return ['0000-01-01', '9999-12-31'];
  }
}

const sorteerRegs = (a, b) => b.datum.localeCompare(a.datum) || b.start - a.start;

function filterRegs(f) {
  const [van, tot] = periodeBereik(f);
  return db.registraties.filter(r =>
    r.datum >= van && r.datum <= tot &&
    (!f.klant || r.klantId === f.klant) &&
    (!f.offerte || (f.offerte === 'binnen') === r.binnenOfferte) &&
    (!f.status || r.status === f.status)
  ).sort(sorteerRegs);
}

/* ---------------- Adres, navigatie, verplaatsing ---------------- */
const getalOf0 = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : 0; };
const fmtKm = km => km.toLocaleString('nl-BE', { maximumFractionDigits: 1 }) + ' km';
const fmtEuro = e => e.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR' });
const getalVeld = n => n ? String(n).replace('.', ',') : '';
function navKnoppen(adres) {
  if (!adres) return '';
  const q = encodeURIComponent(adres);
  return `<div class="nav-knoppen">
    <a class="knop" href="https://www.google.com/maps/dir/?api=1&destination=${q}" target="_blank" rel="noopener">🗺️ Google Maps</a>
    <a class="knop" href="https://waze.com/ul?q=${q}&navigate=yes" target="_blank" rel="noopener">🚗 Waze</a>
  </div>`;
}
function werfadressenVan(klantId) {
  const k = klantVan(klantId);
  const lijst = [k?.adres, ...db.registraties.filter(r => r.klantId === klantId).sort(sorteerRegs).map(r => r.werfadres)];
  return [...new Set(lijst.filter(Boolean))];
}

function totalen(regs) {
  const t = { totaal: 0, binnen: 0, buiten: 0, niet_gefactureerd: 0, gefactureerd: 0, betaald: 0, aantal: regs.length, km: 0, verplaatsing: 0 };
  for (const r of regs) {
    const n = netto(r);
    t.totaal += n;
    t.km += r.km || 0;
    t.verplaatsing += r.verplaatsing || 0;
    t[r.binnenOfferte ? 'binnen' : 'buiten'] += n;
    t[r.status] += n;
  }
  return t;
}

function overlappingen(reg) {
  return db.registraties.filter(r =>
    r.id !== reg.id && r.datum === reg.datum && r.start < reg.einde && reg.start < r.einde);
}

/* ---------------- Gedeelde UI-stukken ---------------- */
const ui = {
  dash: { periode: 'maand' },
  uren: { periode: 'maand', klant: '', offerte: '', status: '', van: '', tot: '' },
  fact: { status: 'niet_gefactureerd', klant: '', selectie: new Set() },
  klanten: { zoek: '', inactief: false },
};

function labels(r) {
  return `<span class="label ${r.binnenOfferte ? 'binnen' : 'buiten'}">${r.binnenOfferte ? 'Offerte' : 'Buiten offerte'}</span>
          <span class="label st-${r.status}">${STATUS_LABEL[r.status]}</span>`;
}

function regItem(r, { metKlant = true, metDatum = false, checkbox = false } = {}) {
  const tijd = `${minNaarTijd(r.start)}–${minNaarTijd(r.einde)}${r.pauze ? ' · pauze ' + fmtUren(r.pauze) : ''}`;
  const titel = metKlant ? esc(klantNaam(r.klantId)) : esc(tijd);
  const sub = [metDatum ? fmtDatum(r.datum) : '', metKlant ? tijd : '', r.km ? fmtKm(r.km) : '', r.materialen?.length ? `${r.materialen.length} materia${r.materialen.length === 1 ? 'al' : 'len'}` : '', r.omschrijving || r.opmerkingen || '']
    .filter(Boolean).map(esc).join(' · ');
  return `
    <div class="item" data-reg="${r.id}">
      ${checkbox ? `<input type="checkbox" data-sel="${r.id}" ${ui.fact.selectie.has(r.id) ? 'checked' : ''} aria-label="Selecteer">` : ''}
      <div class="item-hoofd">
        <div class="item-titel">${titel}</div>
        <div class="item-sub">${sub || '&nbsp;'}</div>
        <div class="labels">${labels(r)}</div>
      </div>
      <div class="item-rechts">
        <span class="uren">${fmtUren(netto(r))}</span>
      </div>
    </div>`;
}

function regLijstPerDag(regs, opties) {
  if (!regs.length) return '';
  let html = '', dag = null, groep = [];
  const sluit = () => {
    if (!groep.length) return;
    const som = groep.reduce((s, r) => s + netto(r), 0);
    html += `<div class="datum-kop"><span>${fmtDatum(dag, true)}</span><span>${fmtUren(som)}</span></div>
             <div class="lijst">${groep.map(r => regItem(r, opties)).join('')}</div>`;
  };
  for (const r of regs) {
    if (r.datum !== dag) { sluit(); dag = r.datum; groep = []; }
    groep.push(r);
  }
  sluit();
  return html;
}

function balk(binnen, buiten) {
  const tot = binnen + buiten;
  if (!tot) return '';
  return `<i class="binnen" style="width:${(binnen / tot) * 100}%"></i><i class="buiten" style="width:${(buiten / tot) * 100}%"></i>`;
}

function totaalBlok(t, titel = 'Totaal gepresteerd', klantId = '') {
  return `
    <section class="kaart totaal">
      <div class="stat-l">${titel}</div>
      <div class="groot">${fmtDec(t.totaal)}<small>${fmtUren(t.totaal)}</small></div>
      <div class="balk">${balk(t.binnen, t.buiten)}</div>
      <div class="legende">
        <span><i class="dot binnen"></i>Binnen offerte<b>${fmtDec(t.binnen)}</b></span>
        <span><i class="dot buiten"></i>Buiten offerte<b>${fmtDec(t.buiten)}</b></span>
      </div>
    </section>
    <div class="stats3">
      ${STATUSSEN.map(s => `
        <a class="stat st-${s}" href="#/facturatie" data-naar-status="${s}" data-klant="${klantId}">
          <div class="stat-l">${STATUS_KORT[s]}</div>
          <div class="stat-v">${fmtDec(t[s])}</div>
        </a>`).join('')}
    </div>
    ${verplaatsingRegel(t)}`;
}

function verplaatsingRegel(t) {
  if (!t.km && !t.verplaatsing) return '';
  return `<div class="verpl-regel">🚗 ${[t.km ? `<b>${fmtKm(t.km)}</b> gereden` : '', t.verplaatsing ? `<b>${fmtEuro(t.verplaatsing)}</b> verplaatsingskosten` : ''].filter(Boolean).join(' · ')}</div>`;
}

function bindRegKliks(el) {
  el.onclick = e => {
    if (e.target.closest('input')) return;
    const it = e.target.closest('[data-reg]');
    if (it) navigeer('#/registratie/' + it.dataset.reg);
    const st = e.target.closest('[data-naar-status]');
    if (st) { ui.fact.status = st.dataset.naarStatus; ui.fact.klant = st.dataset.klant || ''; ui.fact.selectie.clear(); }
  };
}

function periodeChips(huidig) {
  return `<div class="chips">${PERIODES.filter(p => p[0] !== 'aangepast')
    .map(([k, l]) => `<button class="chip ${k === huidig ? 'aan' : ''}" data-periode="${k}">${l}</button>`).join('')}</div>`;
}

/* ---------------- Navigatie ---------------- */
const view = $('#view');
const stapel = [];
let fabDoel = '#/registratie/nieuw';

function navigeer(h) { location.hash = h; }
function terug(reserve = '#/dashboard') {
  if (stapel.length > 1) history.back();
  else { stapel.pop(); location.replace(reserve); }
}

function kader({ titel, tab = '', terugKnop = false, fab = false, fabKlant = '' }) {
  $('#title').textContent = titel;
  document.title = titel + ' – ' + APP.kort;
  $('#back').hidden = !terugKnop;
  $('#logo').hidden = terugKnop;
  $('#fab').hidden = !fab;
  fabDoel = '#/registratie/nieuw' + (fabKlant ? '/' + fabKlant : '');
  $$('.tabbar a').forEach(a => a.classList.toggle('actief', a.dataset.tab === tab));
  view.onclick = null;
  view.onchange = null;
}

function route() {
  if (!ontgrendeld) return;
  const h = location.hash || '#/dashboard';
  if (stapel.length > 1 && stapel[stapel.length - 2] === h) stapel.pop();
  else if (stapel[stapel.length - 1] !== h) stapel.push(h);

  const [pagina, a, b] = h.replace(/^#\/?/, '').split('/');
  const routes = {
    dashboard: toonDashboard,
    klanten: toonKlanten,
    klant: () => toonKlant(a),
    'klant-bewerken': () => toonKlantForm(a === 'nieuw' ? null : a),
    uren: toonUren,
    registratie: () => toonRegForm(a === 'nieuw' ? null : a, b),
    facturatie: toonFacturatie,
    planning: () => { ui.plan = { aantal: 6, verleden: false, ...(ui.plan || {}), modus: 'week' }; if (a === 'dag') ui.plan.week = 0; toonPlanning(); },
    instellingen: toonInstellingen,
  };
  sluitModal();
  (routes[pagina] || toonDashboard)();
  window.scrollTo(0, 0);
}

/* ---------------- Dashboard ---------------- */
function toonDashboard() {
  kader({ titel: 'Dashboard', tab: 'dashboard', fab: true });
  const regs = filterRegs(ui.dash);
  const t = totalen(regs);

  const perKlant = {};
  for (const r of regs) (perKlant[r.klantId] ||= []).push(r);
  const klantRijen = Object.entries(perKlant)
    .map(([id, rs]) => ({ id, t: totalen(rs) }))
    .sort((a, b) => b.t.totaal - a.t.totaal);

  if (!db.klanten.length) {
    view.innerHTML = `
      <div class="kaart leeg">
        <h2 style="margin:0 0 6px;color:var(--tekst)">Welkom</h2>
        Begin met het aanmaken van je eerste klant.<br>
        <a class="knop primair" href="#/klant-bewerken/nieuw">Klant toevoegen</a><br>
        <button class="knop" id="demo" style="margin-top:10px">Of laad voorbeeldgegevens</button>
      </div>`;
    $('#demo').onclick = () => { laadDemo(); toonDashboard(); };
    return;
  }

  view.innerHTML = `
    ${backupHerinnering()}
    ${periodeChips(ui.dash.periode)}
    ${totaalBlok(t)}
    <div class="sectie-titel"><span>Per klant</span></div>
    ${klantRijen.length ? `<div class="lijst">${klantRijen.map(k => `
      <a class="item" href="#/klant/${k.id}">
        <div class="item-hoofd">
          <div class="item-titel">${esc(klantNaam(k.id))}</div>
          <div class="item-sub">Buiten offerte ${fmtUren(k.t.buiten)} · te factureren ${fmtUren(k.t.niet_gefactureerd)}</div>
        </div>
        <div class="item-rechts"><span class="uren">${fmtUren(k.t.totaal)}</span></div>
      </a>`).join('')}</div>`
      : `<div class="kaart leeg">Geen registraties in deze periode.</div>`}
    ${vandaagGepland()}
    ${planningKaart()}
    <div class="sectie-titel"><span>Laatste registraties</span><a href="#/uren">Alles bekijken</a></div>
    ${db.registraties.length
      ? `<div class="lijst">${[...db.registraties].sort(sorteerRegs).slice(0, 5).map(r => regItem(r, { metDatum: true })).join('')}</div>`
      : `<div class="kaart leeg">Nog geen uren geregistreerd.</div>`}
  `;
  $$('[data-periode]').forEach(b => b.onclick = () => { ui.dash.periode = b.dataset.periode; toonDashboard(); });
  if ($('#bk-nu')) $('#bk-nu').onclick = async () => { if (await verstuurBackup()) toonDashboard(); };
  bindRegKliks(view);
}

/* ---------------- Klanten ---------------- */
function toonKlanten() {
  kader({ titel: 'Klanten', tab: 'klanten' });
  const f = ui.klanten;
  const z = f.zoek.trim().toLowerCase();
  const lijst = db.klanten
    .filter(k => (f.inactief || k.actief) && (!z || [k.naam, k.contactpersoon, k.email, k.btw].some(v => (v || '').toLowerCase().includes(z))))
    .sort((a, b) => (b.actief - a.actief) || a.naam.localeCompare(b.naam, 'nl'));

  view.innerHTML = `
    <input class="zoek" type="search" placeholder="Zoek klant…" value="${esc(f.zoek)}" id="zoek">
    <label class="schakel"><input type="checkbox" id="inactief" ${f.inactief ? 'checked' : ''}> Toon ook inactieve klanten</label>
    <div id="klantlijst">
    ${lijst.length ? `<div class="lijst">${lijst.map(k => {
      const t = totalen(db.registraties.filter(r => r.klantId === k.id));
      return `
        <a class="item" href="#/klant/${k.id}">
          <div class="item-hoofd">
            <div class="item-titel">${esc(k.naam)}</div>
            <div class="item-sub">${esc(k.contactpersoon || k.email || k.telefoon || '')}&nbsp;</div>
          </div>
          <div class="item-rechts">
            ${k.actief ? '' : '<span class="label inactief">Inactief</span>'}
            ${t.niet_gefactureerd ? `<span class="label st-niet_gefactureerd">${fmtUren(t.niet_gefactureerd)} te factureren</span>` : ''}
          </div>
        </a>`;
    }).join('')}</div>` : `<div class="kaart leeg">Geen klanten gevonden.</div>`}
    </div>
    <a class="knop primair vol" href="#/klant-bewerken/nieuw">+ Nieuwe klant</a>
  `;
  const zoek = $('#zoek');
  zoek.oninput = () => {
    f.zoek = zoek.value;
    const pos = zoek.selectionStart;
    toonKlanten();
    const n = $('#zoek'); n.focus(); n.setSelectionRange(pos, pos);
  };
  $('#inactief').onchange = e => { f.inactief = e.target.checked; toonKlanten(); };
}

function toonKlant(id) {
  const k = klantVan(id);
  if (!k) { view.innerHTML = '<div class="kaart leeg">Klant niet gevonden.</div>'; return; }
  kader({ titel: k.naam, tab: 'klanten', terugKnop: true, fab: k.actief, fabKlant: k.id });
  const regs = db.registraties.filter(r => r.klantId === id).sort(sorteerRegs);
  const t = totalen(regs);

  view.innerHTML = `
    <section class="kaart klant-kop">
      <h2>${esc(k.naam)} ${k.actief ? '' : '<span class="label inactief">Inactief</span>'}</h2>
      <div class="contact">
        ${k.btw ? `<span>🧾 ${esc(fmtBtw(k.btw))}</span>` : ''}
        ${k.contactpersoon ? `<span>👤 ${esc(k.contactpersoon)}</span>` : ''}
        ${k.email ? `<a href="mailto:${esc(k.email)}">✉️ ${esc(k.email)}</a>` : ''}
        ${k.telefoon ? `<a href="tel:${esc(k.telefoon.replace(/\s/g, ''))}">📞 ${esc(k.telefoon)}</a>` : ''}
        ${k.adres ? `<span>📍 ${esc(k.adres)}</span>` : ''}
        ${k.afstandKm || k.verplaatsingskost ? `<span>🚗 Standaard: ${[k.afstandKm ? fmtKm(k.afstandKm) : '', k.verplaatsingskost ? fmtEuro(k.verplaatsingskost) : ''].filter(Boolean).join(' · ')} per verplaatsing</span>` : ''}
      </div>
      ${navKnoppen(k.adres)}
      ${k.opmerkingen ? `<div class="opm">${esc(k.opmerkingen)}</div>` : ''}
      <div class="knoppen" style="margin-top:14px">
        <a class="knop" href="#/klant-bewerken/${k.id}">Bewerken</a>
        <button class="knop" id="actief">${k.actief ? 'Inactief zetten' : 'Activeren'}</button>
      </div>
    </section>
    ${MATERIALEN ? materiaalBlok(regs) : ''}
    ${kluisBlok(k)}
    ${totaalBlok(t, 'Totaal gepresteerd (alle periodes)', k.id)}
    <div class="sectie-titel"><span>Registraties (${regs.length})</span></div>
    ${regs.length ? regLijstPerDag(regs, { metKlant: false }) : `<div class="kaart leeg">Nog geen uren voor deze klant.</div>`}
  `;
  $('#actief').onclick = () => {
    k.actief = !k.actief; k.gewijzigdOp = nu(); bewaar();
    toast(k.actief ? 'Klant geactiveerd' : 'Klant op inactief gezet');
    toonKlant(id);
  };
  bindKluis(k);
  bindRegKliks(view);
}

function toonKlantForm(id) {
  const bestaand = id ? klantVan(id) : null;
  const k = bestaand || { naam: '', btw: '', contactpersoon: '', email: '', telefoon: '', adres: '', afstandKm: 0, verplaatsingskost: 0, opmerkingen: '', actief: true };
  kader({ titel: bestaand ? 'Klant bewerken' : 'Nieuwe klant', tab: 'klanten', terugKnop: true });

  view.innerHTML = `
    <form class="form kaart" id="kf" novalidate>
      <label><span class="verplicht">Klantnaam</span><input name="naam" value="${esc(k.naam)}" autocomplete="organization"></label>
      <label>Btw-nummer<input name="btw" value="${esc(fmtBtw(k.btw || ''))}" placeholder="BE 0123.456.789" autocapitalize="characters" autocomplete="off"></label>
      <label>Contactpersoon<input name="contactpersoon" value="${esc(k.contactpersoon)}" autocomplete="name"></label>
      <label>E-mailadres<input name="email" type="email" value="${esc(k.email)}" inputmode="email" autocomplete="email"></label>
      <label>Telefoonnummer<input name="telefoon" type="tel" value="${esc(k.telefoon)}" autocomplete="tel"></label>
      <label>Adres<input name="adres" value="${esc(k.adres || '')}" placeholder="Straat nr, postcode gemeente" autocomplete="street-address"></label>
      <div class="rij2">
        <label>Afstand (km heen + terug)<input name="afstandKm" inputmode="decimal" value="${getalVeld(k.afstandKm)}" placeholder="bv. 24"></label>
        <label>Vaste verplaatsingskost (€)<input name="verplaatsingskost" inputmode="decimal" value="${getalVeld(k.verplaatsingskost)}" placeholder="bv. 15"></label>
      </div>
      <p class="zacht klein" style="margin:-6px 0 14px">Wordt automatisch ingevuld bij een nieuwe registratie voor deze klant. Laat leeg als het niet van toepassing is.</p>
      <label>Algemene opmerkingen<textarea name="opmerkingen">${esc(k.opmerkingen)}</textarea></label>
      ${bestaand ? `<label class="schakel" style="color:var(--tekst)"><input type="checkbox" name="actief" ${k.actief ? 'checked' : ''} style="width:22px;min-height:0;margin:0"> Actieve klant</label>` : ''}
      <div class="melding fout" id="fout" hidden></div>
      <button class="knop primair vol">Opslaan</button>
    </form>`;

  $('#kf').onsubmit = e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const g = Object.fromEntries([...fd.entries()].map(([a, v]) => [a, String(v).trim()]));
    const fout = $('#fout');
    if (!g.naam) { fout.textContent = 'Vul een klantnaam in.'; fout.hidden = false; return; }
    if (g.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(g.email)) { fout.textContent = 'Het e-mailadres lijkt niet correct.'; fout.hidden = false; return; }
    g.btw = normBtw(g.btw);
    const btwFout = controleerBtw(g.btw);
    if (btwFout) { fout.textContent = btwFout; fout.hidden = false; return; }
    if (g.btw && db.klanten.some(x => x.id !== id && x.btw === g.btw)) {
      if (!confirm('Er bestaat al een klant met dit btw-nummer. Toch opslaan?')) return;
    }
    if (db.klanten.some(x => x.id !== id && x.naam.toLowerCase() === g.naam.toLowerCase())) {
      if (!confirm('Er bestaat al een klant met deze naam. Toch opslaan?')) return;
    }
    let doel;
    if (bestaand) {
      Object.assign(bestaand, { naam: g.naam, btw: g.btw, contactpersoon: g.contactpersoon, email: g.email, telefoon: g.telefoon, adres: g.adres, afstandKm: getalOf0(g.afstandKm), verplaatsingskost: getalOf0(g.verplaatsingskost), opmerkingen: g.opmerkingen, actief: fd.has('actief'), gewijzigdOp: nu() });
      doel = bestaand.id;
    } else {
      doel = nieuwId();
      db.klanten.push({ id: doel, naam: g.naam, btw: g.btw, contactpersoon: g.contactpersoon, email: g.email, telefoon: g.telefoon, adres: g.adres, afstandKm: getalOf0(g.afstandKm), verplaatsingskost: getalOf0(g.verplaatsingskost), opmerkingen: g.opmerkingen, actief: true, aangemaaktOp: nu(), gewijzigdOp: nu() });
    }
    bewaar();
    toast('Klant opgeslagen');
    stapel.pop();
    location.replace('#/klant/' + doel);
  };
}

/* ---------------- Uren ---------------- */
function weekNr(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dag = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dag);
  const jaarStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - jaarStart) / 86400000 + 1) / 7);
}

/* Overzicht per dag: één regel per dag met het totaal, gegroepeerd per week */
function dagOverzicht(regs, f) {
  if (!regs.length) return `<div class="kaart leeg" style="margin-top:12px">Geen registraties voor deze filters.</div>`;
  const perDag = {};
  for (const r of regs) (perDag[r.datum] ||= []).push(r);
  let [van, tot] = periodeBereik(f);
  const datums = Object.keys(perDag).sort();
  if (van < datums[0] && (f.periode === 'alles' || f.periode === 'aangepast')) van = datums[0];
  const laatste = datums[datums.length - 1] > vandaag() ? datums[datums.length - 1] : vandaag();
  if (tot > laatste) tot = laatste;
  const maxDag = Math.max(480, ...Object.values(perDag).map(rs => rs.reduce((s, r) => s + netto(r), 0)));

  let html = '', weekKey = null, weekRijen = [], weekSom = 0, weekLabel = '';
  const sluitWeek = () => {
    if (!weekRijen.length) return;
    html += `<div class="datum-kop"><span>${weekLabel}</span><span>${fmtUren(weekSom)}</span></div>
             <div class="lijst">${weekRijen.join('')}</div>`;
  };
  const d = new Date(tot + 'T00:00:00'), eind = new Date(van + 'T00:00:00');
  for (; d >= eind; d.setDate(d.getDate() - 1)) {
    const iso = isoDatum(d), rs = perDag[iso] || [];
    const weekend = d.getDay() === 0 || d.getDay() === 6;
    const ma = new Date(d); ma.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const key = isoDatum(ma);
    if (key !== weekKey) {
      sluitWeek();
      const zo = new Date(ma); zo.setDate(ma.getDate() + 6);
      weekKey = key; weekRijen = []; weekSom = 0;
      weekLabel = `Week ${weekNr(ma)} · ${ma.toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' })} – ${zo.toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' })}`;
    }
    if (!rs.length && weekend) continue;
    const som = rs.reduce((s, r) => s + netto(r), 0);
    const binnen = rs.filter(r => r.binnenOfferte).reduce((s, r) => s + netto(r), 0);
    weekSom += som;
    const klanten = [...new Set(rs.map(r => klantNaam(r.klantId)))];
    const km = rs.reduce((s, r) => s + (r.km || 0), 0);
    weekRijen.push(rs.length ? `
      <div class="item dag-rij" data-dag="${iso}">
        <div class="dag-datum"><b>${d.toLocaleDateString('nl-BE', { weekday: 'short' })}</b><span>${d.toLocaleDateString('nl-BE', { day: '2-digit', month: '2-digit' })}</span></div>
        <div class="item-hoofd">
          <div class="item-sub" style="color:var(--tekst)">${esc(klanten.join(', '))}</div>
          <div class="dag-balk"><i class="binnen" style="width:${binnen / maxDag * 100}%"></i><i class="buiten" style="width:${(som - binnen) / maxDag * 100}%"></i></div>
          <div class="item-sub">${rs.length} registratie${rs.length === 1 ? '' : 's'}${km ? ' · ' + fmtKm(km) : ''}</div>
        </div>
        <div class="item-rechts"><span class="uren">${fmtUren(som)}</span><span class="zacht klein">${fmtDec(som)}</span></div>
      </div>` : `
      <div class="item dag-rij leeg-dag">
        <div class="dag-datum"><b>${d.toLocaleDateString('nl-BE', { weekday: 'short' })}</b><span>${d.toLocaleDateString('nl-BE', { day: '2-digit', month: '2-digit' })}</span></div>
        <div class="item-hoofd"><div class="item-sub">Geen uren</div></div>
        <div class="item-rechts"><span class="uren zacht">–</span></div>
      </div>`);
  }
  sluitWeek();
  return html;
}

function toonUren() {
  kader({ titel: 'Urenregistratie', tab: 'uren', fab: true });
  const f = ui.uren;
  f.weergave ||= 'lijst';
  let regs = filterRegs(f);
  if (f.weergave === 'lijst' && f.dag) regs = regs.filter(r => r.datum === f.dag);
  const t = totalen(regs);
  const dagen = new Set(regs.map(r => r.datum)).size;
  const klantOpties = [...db.klanten].sort((a, b) => a.naam.localeCompare(b.naam, 'nl'))
    .map(k => `<option value="${k.id}" ${f.klant === k.id ? 'selected' : ''}>${esc(k.naam)}${k.actief ? '' : ' (inactief)'}</option>`).join('');

  view.innerHTML = `
    <div class="seg" style="margin:0 0 10px">
      <label><input type="radio" name="weergave" value="lijst" ${f.weergave === 'lijst' ? 'checked' : ''}><span>Registraties</span></label>
      <label><input type="radio" name="weergave" value="dag" ${f.weergave === 'dag' ? 'checked' : ''}><span>Per dag</span></label>
    </div>
    <div class="filters">
      <select id="f-klant"><option value="">Alle klanten</option>${klantOpties}</select>
      <select id="f-periode">${PERIODES.map(([k, l]) => `<option value="${k}" ${f.periode === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${f.periode === 'aangepast' ? `
        <input type="date" id="f-van" value="${f.van}" aria-label="Van">
        <input type="date" id="f-tot" value="${f.tot}" aria-label="Tot">` : ''}
      <select id="f-offerte">
        <option value="">Binnen + buiten offerte</option>
        <option value="binnen" ${f.offerte === 'binnen' ? 'selected' : ''}>Binnen offerte</option>
        <option value="buiten" ${f.offerte === 'buiten' ? 'selected' : ''}>Buiten offerte</option>
      </select>
      <select id="f-status"><option value="">Alle statussen</option>
        ${STATUSSEN.map(s => `<option value="${s}" ${f.status === s ? 'selected' : ''}>${STATUS_LABEL[s]}</option>`).join('')}
      </select>
    </div>
    ${f.weergave === 'lijst' && f.dag ? `
      <div class="melding info"><span>Enkel ${fmtDatum(f.dag, true)}</span><button type="button" id="dag-terug">Terug naar per dag</button></div>` : ''}
    <div class="samenvatting">
      ${f.weergave === 'dag'
        ? `<span>${dagen} gewerkte dag${dagen === 1 ? '' : 'en'}</span>
           <span>Totaal <b>${fmtUren(t.totaal)}</b> (${fmtDec(t.totaal)})</span>
           ${dagen ? `<span>Gemiddeld <b>${fmtUren(Math.round(t.totaal / dagen))}</b> per dag</span>` : ''}`
        : `<span>${t.aantal} registratie${t.aantal === 1 ? '' : 's'}</span>
           <span>Totaal <b>${fmtUren(t.totaal)}</b> (${fmtDec(t.totaal)})</span>
           <span>Buiten offerte <b>${fmtUren(t.buiten)}</b></span>`}
      ${t.km ? `<span>Km <b>${fmtKm(t.km)}</b></span>` : ''}
      ${t.verplaatsing ? `<span>Verplaatsing <b>${fmtEuro(t.verplaatsing)}</b></span>` : ''}
    </div>
    ${f.weergave === 'dag'
      ? dagOverzicht(regs, f)
      : (regs.length ? regLijstPerDag(regs) : `<div class="kaart leeg" style="margin-top:12px">Geen registraties voor deze filters.</div>`)}
    ${regs.length ? `<button class="knop vol" id="csv" style="margin-top:4px">Exporteer deze lijst (CSV voor Excel)</button>` : ''}
  `;
  const zet = (sel, sleutel) => { const el = $(sel); if (el) el.onchange = () => { f[sleutel] = el.value; f.dag = ''; toonUren(); }; };
  zet('#f-klant', 'klant'); zet('#f-periode', 'periode'); zet('#f-offerte', 'offerte');
  zet('#f-status', 'status'); zet('#f-van', 'van'); zet('#f-tot', 'tot');
  $$('input[name=weergave]').forEach(i => i.onchange = () => { f.weergave = i.value; f.dag = ''; toonUren(); window.scrollTo(0, 0); });
  if ($('#dag-terug')) $('#dag-terug').onclick = () => { f.dag = ''; f.weergave = 'dag'; toonUren(); };
  if ($('#csv')) $('#csv').onclick = () => exporteerCsv(regs, 'uren-selectie');
  bindRegKliks(view);
  if (f.weergave === 'dag') {
    view.onclick = e => {
      const rij = e.target.closest('[data-dag]');
      if (rij) { f.dag = rij.dataset.dag; f.weergave = 'lijst'; toonUren(); window.scrollTo(0, 0); }
    };
  }
}

function tijdOpties(van, tot, gekozen, fmt = minNaarTijd) {
  let s = '';
  for (let m = van; m <= tot; m += 15) s += `<option value="${m}" ${m === gekozen ? 'selected' : ''}>${fmt(m)}</option>`;
  if (gekozen != null && (gekozen % 15 || gekozen < van || gekozen > tot)) s = `<option value="${gekozen}" selected>${fmt(gekozen)}</option>` + s;
  return s;
}

function toonRegForm(id, presetKlant) {
  const bestaand = id ? db.registraties.find(r => r.id === id) : null;
  if (id && !bestaand) { view.innerHTML = '<div class="kaart leeg">Registratie niet gevonden.</div>'; return; }
  const inst = db.instellingen;
  const standaardKlant = presetKlant || (klantVan(inst.laatsteKlant)?.actief ? inst.laatsteKlant : '');
  const r = bestaand ? { ...bestaand } : {
    klantId: standaardKlant, datum: vandaag(),
    start: inst.laatsteStart ?? 480, einde: inst.laatsteEinde ?? 1020, pauze: 30,
    binnenOfferte: null, omschrijving: '', opmerkingen: '', status: 'niet_gefactureerd',
    factuurnummer: '', factuurdatum: '', betaaldatum: '',
    werfadres: klantVan(standaardKlant)?.adres || '',
    km: klantVan(standaardKlant)?.afstandKm || 0, verplaatsing: klantVan(standaardKlant)?.verplaatsingskost || 0,
  };
  if (!bestaand && ui.regPreset) { Object.assign(r, ui.regPreset); ui.regPreset = null; }
  kader({ titel: bestaand ? 'Registratie bewerken' : 'Nieuwe registratie', tab: 'uren', terugKnop: true });

  const klanten = actieveKlanten();
  if (r.klantId && !klanten.some(k => k.id === r.klantId) && klantVan(r.klantId)) klanten.unshift(klantVan(r.klantId));
  if (!klanten.length) {
    view.innerHTML = `<div class="kaart leeg">Maak eerst een klant aan voor je uren kan registreren.<br>
      <a class="knop primair" href="#/klant-bewerken/nieuw">Klant toevoegen</a></div>`;
    return;
  }

  let vergrendeld = !!bestaand && bestaand.status !== 'niet_gefactureerd';

  view.innerHTML = `
    <form class="form kaart" id="rf" novalidate>
      <div class="melding info" id="slot" ${vergrendeld ? '' : 'hidden'}>
        <span>Al ${STATUS_LABEL[r.status].toLowerCase()}: klant, datum en uren zijn vergrendeld.</span>
        <button type="button" id="ontgrendel">Ontgrendelen</button>
      </div>
      <label><span class="verplicht">Klant</span>
        <select name="klantId" data-slot>
          <option value="">Kies een klant…</option>
          ${klanten.map(k => `<option value="${k.id}" ${k.id === r.klantId ? 'selected' : ''}>${esc(k.naam)}${k.actief ? '' : ' (inactief)'}</option>`).join('')}
        </select>
      </label>
      <label><span class="verplicht">Datum</span><input type="date" name="datum" value="${r.datum}" data-slot></label>
      <div class="rij3">
        <label>Startuur<select name="start" data-slot>${tijdOpties(0, 1425, r.start)}</select></label>
        <label>Einduur<select name="einde" data-slot>${tijdOpties(15, 1440, r.einde)}</select></label>
        <label>Pauze<select name="pauze" data-slot>${tijdOpties(0, 240, r.pauze, fmtUren)}</select></label>
      </div>
      <div class="netto-box" id="netto"></div>

      <div class="veld"><span class="verplicht">Binnen offerte?</span>
        <div class="seg">
          <label><input type="radio" name="offerte" value="ja" ${r.binnenOfferte === true ? 'checked' : ''} data-slot><span class="ja">Ja</span></label>
          <label><input type="radio" name="offerte" value="nee" ${r.binnenOfferte === false ? 'checked' : ''} data-slot><span class="nee">Nee, buiten offerte</span></label>
        </div>
      </div>
      <label id="omschr-veld" hidden><span class="verplicht">Omschrijving werkzaamheden buiten offerte</span>
        <textarea name="omschrijving" placeholder="Welke bijkomende prestaties werden geleverd?">${esc(r.omschrijving)}</textarea>
      </label>
      <label>Opmerkingen<textarea name="opmerkingen" placeholder="Optioneel">${esc(r.opmerkingen)}</textarea></label>
      ${MATERIALEN ? `
      <div class="veld" id="mat-veld">Materialen
        <div id="mat-lijst"></div>
        <button type="button" class="knop vol mat-plus" id="mat-plus" data-slot>+ Materiaal toevoegen</button>
        <datalist id="art-lijst">${artikellijst().map(a => `<option value="${esc(a.naam)}">`).join('')}</datalist>
      </div>` : ''}

      <label>Werfadres<input name="werfadres" list="werf-lijst" value="${esc(r.werfadres || '')}" placeholder="Straat nr, postcode gemeente" autocomplete="off"></label>
      <datalist id="werf-lijst"></datalist>
      <div id="werf-nav" style="margin:-6px 0 14px"></div>
      <div class="rij2">
        <label>Kilometers<input name="km" inputmode="decimal" value="${getalVeld(r.km)}" placeholder="0" data-slot></label>
        <label>Verplaatsingskost (€)<input name="verplaatsing" inputmode="decimal" value="${getalVeld(r.verplaatsing)}" placeholder="0" data-slot></label>
      </div>

      <div class="veld">Facturatiestatus
        <div class="seg">
          ${STATUSSEN.map(s => `<label><input type="radio" name="status" value="${s}" ${r.status === s ? 'checked' : ''}><span>${STATUS_KORT[s]}</span></label>`).join('')}
        </div>
      </div>
      <div id="factuur-velden" hidden>
        <div class="rij2">
          <label>Factuurnummer<input name="factuurnummer" value="${esc(r.factuurnummer)}"></label>
          <label>Factuurdatum<input type="date" name="factuurdatum" value="${r.factuurdatum || ''}"></label>
        </div>
        <label id="betaal-veld">Betaaldatum<input type="date" name="betaaldatum" value="${r.betaaldatum || ''}"></label>
      </div>

      <div class="melding fout" id="fout" hidden></div>
      <button class="knop primair vol">Opslaan</button>
      ${bestaand ? `<button type="button" class="knop gevaar vol" id="verwijder" style="margin-top:10px">Registratie verwijderen</button>` : ''}
    </form>`;

  const form = $('#rf');
  const getal = n => parseInt(form.elements[n].value, 10);

  function zetSlot() {
    $$('[data-slot]', form).forEach(el => el.disabled = vergrendeld);
    $('#slot').hidden = !vergrendeld;
  }
  function bijwerken() {
    const n = getal('einde') - getal('start') - getal('pauze');
    const box = $('#netto');
    if (getal('einde') <= getal('start')) { box.className = 'netto-box fout'; box.innerHTML = 'Het einduur moet na het startuur liggen.'; }
    else if (n <= 0) { box.className = 'netto-box fout'; box.innerHTML = 'De pauze is langer dan de gewerkte tijd.'; }
    else { box.className = 'netto-box'; box.innerHTML = `<span>Netto gepresteerd<br><span class="zacht klein">${fmtDec(n)}</span></span><b>${fmtUren(n)}</b>`; }
    $('#omschr-veld').hidden = form.elements.offerte.value !== 'nee';
    const st = form.elements.status.value;
    $('#factuur-velden').hidden = st === 'niet_gefactureerd';
    $('#betaal-veld').hidden = st !== 'betaald';
  }
  form.addEventListener('change', bijwerken);
  form.addEventListener('input', bijwerken);
  $('#ontgrendel').onclick = () => { vergrendeld = false; zetSlot(); };
  zetSlot(); bijwerken();

  // Materialen (enkel als de functie aan staat in config.js)
  let mats = (r.materialen || []).map(m => ({ ...m }));
  function matLezen() {
    $$('.mat-regel', form).forEach((el, i) => {
      mats[i].naam = $('.mat-naam', el).value.trim();
      mats[i].aantal = getalOf0($('.mat-aantal', el).value);
      mats[i].opmerking = $('.mat-opm', el).value.trim();
    });
  }
  function matTekenen() {
    if (!MATERIALEN) return;
    $('#mat-lijst').innerHTML = mats.map((m, i) => `
      <div class="mat-regel" data-i="${i}">
        <div class="mat-rij">
          <input class="mat-naam" list="art-lijst" value="${esc(m.naam)}" placeholder="Artikel" autocomplete="off" data-slot>
          <input class="mat-aantal" inputmode="decimal" value="${getalVeld(m.aantal)}" placeholder="Aantal" data-slot>
          <span class="mat-eenheid">${esc(artikelVan(m.naam)?.eenheid || m.eenheid || '')}</span>
          <button type="button" class="mat-weg" data-weg="${i}" aria-label="Verwijderen" data-slot>×</button>
        </div>
        <input class="mat-opm" value="${esc(m.opmerking || '')}" placeholder="Opmerking (bv. RAL-kleur), optioneel" autocomplete="off" data-slot>
      </div>`).join('');
    $$('[data-weg]', form).forEach(b => b.onclick = () => { matLezen(); mats.splice(+b.dataset.weg, 1); matTekenen(); });
    $$('.mat-naam', form).forEach(inp => inp.addEventListener('change', () => {
      const a = artikelVan(inp.value);
      inp.closest('.mat-regel').querySelector('.mat-eenheid').textContent = a?.eenheid || '';
    }));
    zetSlot();
  }
  if (MATERIALEN) {
    $('#mat-plus').onclick = () => {
      matLezen(); mats.push({ naam: '', aantal: 0, opmerking: '' }); matTekenen();
      const l = $$('.mat-naam', form); l[l.length - 1].focus();
    };
    matTekenen();
  }

  // Werfadres: suggesties per klant + navigatieknoppen
  const aangeraakt = new Set();
  ['werfadres', 'km', 'verplaatsing'].forEach(n => form.elements[n].addEventListener('input', () => aangeraakt.add(n)));
  function werfBijwerken() {
    const kid = form.elements.klantId.value;
    $('#werf-lijst').innerHTML = werfadressenVan(kid).map(a => `<option value="${esc(a)}">`).join('');
    $('#werf-nav').innerHTML = navKnoppen(form.elements.werfadres.value.trim());
  }
  form.elements.werfadres.addEventListener('input', werfBijwerken);
  form.elements.klantId.addEventListener('change', () => {
    // Bij een andere klant: standaardwaarden van die klant invullen, tenzij je ze zelf al aanpaste
    const k = klantVan(form.elements.klantId.value);
    if (!bestaand && k) {
      if (!aangeraakt.has('werfadres')) form.elements.werfadres.value = k.adres || '';
      if (!aangeraakt.has('km')) form.elements.km.value = getalVeld(k.afstandKm);
      if (!aangeraakt.has('verplaatsing')) form.elements.verplaatsing.value = getalVeld(k.verplaatsingskost);
    }
    werfBijwerken();
  });
  werfBijwerken();

  form.onsubmit = e => {
    e.preventDefault();
    const el = form.elements;
    const fout = $('#fout');
    const toonFout = t => { fout.textContent = t; fout.hidden = false; fout.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
    const offerte = el.offerte.value;
    const status = el.status.value;
    const nieuw = {
      ...(bestaand || {}),
      klantId: el.klantId.value,
      datum: el.datum.value,
      start: getal('start'), einde: getal('einde'), pauze: getal('pauze'),
      binnenOfferte: offerte === 'ja',
      omschrijving: offerte === 'nee' ? el.omschrijving.value.trim() : '',
      opmerkingen: el.opmerkingen.value.trim(),
      werfadres: el.werfadres.value.trim(),
      km: getalOf0(el.km.value),
      verplaatsing: getalOf0(el.verplaatsing.value),
      ...(MATERIALEN ? { materialen: [] } : {}),
      status,
      factuurnummer: status === 'niet_gefactureerd' ? '' : el.factuurnummer.value.trim(),
      factuurdatum: status === 'niet_gefactureerd' ? '' : el.factuurdatum.value,
      betaaldatum: status === 'betaald' ? el.betaaldatum.value : '',
    };
    if (!nieuw.klantId) return toonFout('Kies een klant.');
    if (!nieuw.datum) return toonFout('Vul een datum in.');
    if (nieuw.einde <= nieuw.start) return toonFout('Het einduur moet na het startuur liggen.');
    if (netto(nieuw) <= 0) return toonFout('De pauze is langer dan de gewerkte tijd.');
    if (!offerte) return toonFout('Geef aan of de uren binnen de offerte vallen.');
    if (offerte === 'nee' && !nieuw.omschrijving) return toonFout('Omschrijf de werkzaamheden buiten offerte. Dit is de basis voor de facturatie.');
    if (MATERIALEN) {
      matLezen();
      const ingevuld = mats.filter(m => m.naam || m.aantal);
      const zonderAantal = ingevuld.find(m => m.naam && !m.aantal);
      if (zonderAantal) return toonFout(`Vul het aantal in voor "${zonderAantal.naam}".`);
      if (ingevuld.find(m => !m.naam)) return toonFout('Kies een artikel voor elk ingevuld aantal.');
      nieuw.materialen = ingevuld.map(m => {
        let a = artikelVan(m.naam);
        if (!a) { a = { id: nieuwId(), naam: m.naam, eenheid: '', prijs: 0 }; artikellijst().push(a); toast(`"${m.naam}" toegevoegd aan de artikellijst`); }
        return { naam: a.naam, aantal: m.aantal, eenheid: a.eenheid || '', prijs: a.prijs || 0, opmerking: m.opmerking };
      });
    }

    const overlap = overlappingen({ ...nieuw, id: bestaand?.id });
    if (overlap.length) {
      const o = overlap[0];
      if (!confirm(`Deze registratie overlapt met ${klantNaam(o.klantId)} (${minNaarTijd(o.start)}–${minNaarTijd(o.einde)}) op dezelfde dag. Toch opslaan?`)) return;
    }

    nieuw.gewijzigdOp = nu();
    if (bestaand) Object.assign(bestaand, nieuw);
    else db.registraties.push({ ...nieuw, id: nieuwId(), aangemaaktOp: nu() });
    if (!bestaand) Object.assign(db.instellingen, { laatsteKlant: nieuw.klantId, laatsteStart: nieuw.start, laatsteEinde: nieuw.einde });
    bewaar();
    toast(`Opgeslagen: ${fmtUren(netto(nieuw))} voor ${klantNaam(nieuw.klantId)}`);
    terug(presetKlant ? '#/klant/' + presetKlant : '#/uren');
  };

  if (bestaand) $('#verwijder').onclick = () => {
    if (!confirm('Deze registratie definitief verwijderen?')) return;
    db.registraties = db.registraties.filter(x => x.id !== bestaand.id);
    bewaar();
    toast('Registratie verwijderd');
    terug('#/uren');
  };
}

/* ---------------- Facturatie ---------------- */
function toonFacturatie() {
  kader({ titel: 'Facturatie', tab: 'facturatie' });
  const f = ui.fact;
  const basis = db.registraties.filter(r => !f.klant || r.klantId === f.klant);
  const regs = basis.filter(r => r.status === f.status).sort(sorteerRegs);
  for (const id of [...f.selectie]) if (!regs.some(r => r.id === id)) f.selectie.delete(id);

  const perKlant = {};
  for (const r of regs) (perKlant[r.klantId] ||= []).push(r);
  const groepen = Object.entries(perKlant).sort((a, b) => klantNaam(a[0]).localeCompare(klantNaam(b[0]), 'nl'));

  view.innerHTML = `
    <div class="seg" style="margin:0 0 10px">
      ${STATUSSEN.map(s => {
        const rs = basis.filter(r => r.status === s);
        return `<label><input type="radio" name="fs" value="${s}" ${f.status === s ? 'checked' : ''}>
          <span style="flex-direction:column;padding:6px 4px">${STATUS_KORT[s]}<small style="font-weight:500;opacity:.85">${fmtUren(rs.reduce((t, r) => t + netto(r), 0))}</small></span></label>`;
      }).join('')}
    </div>
    <div class="filters" style="grid-template-columns:1fr">
      <select id="f-klant"><option value="">Alle klanten</option>
        ${[...db.klanten].sort((a, b) => a.naam.localeCompare(b.naam, 'nl')).map(k => `<option value="${k.id}" ${f.klant === k.id ? 'selected' : ''}>${esc(k.naam)}</option>`).join('')}
      </select>
    </div>
    ${groepen.length ? groepen.map(([kid, rs]) => {
      const alle = rs.every(r => f.selectie.has(r.id));
      return `
        <div class="groep">
          <label class="groep-kop">
            <input type="checkbox" data-groep="${kid}" ${alle ? 'checked' : ''} aria-label="Selecteer alles van ${esc(klantNaam(kid))}">
            <span>${esc(klantNaam(kid))}</span>
            <span class="uren">${fmtUren(rs.reduce((t, r) => t + netto(r), 0))}</span>
          </label>
          ${rs.map(r => regItem(r, { metKlant: false, metDatum: true, checkbox: true })).join('')}
        </div>`;
    }).join('') : `<div class="kaart leeg">Geen prestaties met status “${STATUS_LABEL[f.status]}”.</div>`}
    <div id="actie"></div>
  `;

  $$('input[name=fs]').forEach(i => i.onchange = () => { f.status = i.value; f.selectie.clear(); toonFacturatie(); });
  $('#f-klant').onchange = e => { f.klant = e.target.value; f.selectie.clear(); toonFacturatie(); };
  view.onchange = e => {
    const s = e.target.dataset.sel, g = e.target.dataset.groep;
    if (s) { e.target.checked ? f.selectie.add(s) : f.selectie.delete(s); toonFacturatie(); }
    if (g) { perKlant[g].forEach(r => e.target.checked ? f.selectie.add(r.id) : f.selectie.delete(r.id)); toonFacturatie(); }
  };
  bindRegKliks(view);
  toonActiebalk(regs);
}

function toonActiebalk(regs) {
  const f = ui.fact;
  const sel = regs.filter(r => f.selectie.has(r.id));
  const doos = $('#actie');
  if (!sel.length) { doos.innerHTML = ''; return; }
  const som = sel.reduce((t, r) => t + netto(r), 0);
  const knoppen = {
    niet_gefactureerd: `<button class="knop primair" data-actie="factureer">Markeer als gefactureerd</button>`,
    gefactureerd: `<button class="knop" data-actie="terug-niet">Terug</button><button class="knop primair" data-actie="betaald">Markeer als betaald</button>`,
    betaald: `<button class="knop" data-actie="terug-gef">Terug naar gefactureerd</button>`,
  }[f.status];
  doos.innerHTML = `
    <div class="actiebalk"><div class="actiebalk-in">
      <div class="teller">${sel.length} geselecteerd · ${fmtUren(som)} (${fmtDec(som)})</div>
      <div class="knoppen">${knoppen}</div>
    </div></div>`;

  const pasToe = (wijzig, melding) => {
    sel.forEach(r => { wijzig(r); r.gewijzigdOp = nu(); });
    bewaar(); f.selectie.clear(); toast(melding); toonFacturatie();
  };

  $$('[data-actie]', doos).forEach(b => b.onclick = () => {
    const a = b.dataset.actie;
    if (a === 'factureer') {
      openModal(`
        <h3>Markeer als gefactureerd</h3>
        <p>${sel.length} registratie${sel.length === 1 ? '' : 's'} · ${fmtUren(som)}</p>
        <div class="form">
          <label>Factuurnummer (optioneel)<input name="nr" autocomplete="off"></label>
          <label>Factuurdatum<input type="date" name="dt" value="${vandaag()}"></label>
        </div>`, 'Bevestigen', m => pasToe(r => {
          r.status = 'gefactureerd'; r.factuurnummer = m.nr.value.trim(); r.factuurdatum = m.dt.value;
        }, 'Gemarkeerd als gefactureerd'));
    } else if (a === 'betaald') {
      openModal(`
        <h3>Markeer als betaald</h3>
        <p>${sel.length} registratie${sel.length === 1 ? '' : 's'} · ${fmtUren(som)}</p>
        <div class="form"><label>Betaaldatum<input type="date" name="dt" value="${vandaag()}"></label></div>`,
        'Bevestigen', m => pasToe(r => { r.status = 'betaald'; r.betaaldatum = m.dt.value; }, 'Gemarkeerd als betaald'));
    } else if (a === 'terug-niet') {
      if (confirm('Terugzetten naar "Niet gefactureerd"? Factuurnummer en -datum worden gewist.'))
        pasToe(r => { r.status = 'niet_gefactureerd'; r.factuurnummer = ''; r.factuurdatum = ''; }, 'Teruggezet');
    } else if (a === 'terug-gef') {
      if (confirm('Terugzetten naar "Gefactureerd"? De betaaldatum wordt gewist.'))
        pasToe(r => { r.status = 'gefactureerd'; r.betaaldatum = ''; }, 'Teruggezet');
    }
  });
}

/* ---------------- Modal ---------------- */
function openModal(inhoud, knopTekst, bijOk) {
  const m = $('#modal');
  m.innerHTML = `<form class="modal-in">${inhoud}
    <div class="knoppen"><button type="button" class="knop" data-annuleer>Annuleren</button>
    <button class="knop primair">${knopTekst}</button></div></form>`;
  m.hidden = false;
  const f = $('form', m);
  f.onsubmit = async e => { e.preventDefault(); if (await bijOk(f.elements) !== false) sluitModal(); };
  $('[data-annuleer]', m).onclick = sluitModal;
  m.onclick = e => { if (e.target === m) sluitModal(); };
}
function sluitModal() { const m = $('#modal'); m.hidden = true; m.innerHTML = ''; }

/* ---------------- Instellingen / back-up ---------------- */
function csvVeld(v) {
  const s = String(v ?? '');
  return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function exporteerCsv(regs, naam) {
  download(`${naam}-${vandaag()}.csv`, csvInhoud(regs), 'text/csv;charset=utf-8');
  toast('CSV-bestand aangemaakt');
}

/* ---------------- Back-up versturen ---------------- */
const BACKUP_DAGEN = 7;

function dagenSindsBackup() {
  const l = db.instellingen.laatsteBackup;
  return l ? Math.floor((Date.now() - new Date(l)) / 86400000) : null;
}
function backupNodig() {
  if (!db.registraties.length) return false;
  const d = dagenSindsBackup();
  return d === null || d >= BACKUP_DAGEN;
}

function csvInhoud(regs) {
  const kop = ['Datum', 'Klant', 'Startuur', 'Einduur', 'Pauze', 'Netto (u:mm)', 'Netto (uren)', 'Binnen offerte',
    'Omschrijving', 'Opmerkingen', 'Werfadres', 'Kilometers', 'Verplaatsingskost (EUR)',
    ...(MATERIALEN ? ['Materialen'] : []),
    'Facturatiestatus', 'Factuurnummer', 'Factuurdatum', 'Betaaldatum'];
  const rijen = [...regs].sort((a, b) => a.datum.localeCompare(b.datum) || a.start - b.start).map(r => [
    fmtDatum(r.datum), klantNaam(r.klantId), minNaarTijd(r.start), minNaarTijd(r.einde), fmtUren(r.pauze),
    fmtUren(netto(r)), (netto(r) / 60).toFixed(2).replace('.', ','), r.binnenOfferte ? 'Ja' : 'Nee',
    r.omschrijving, r.opmerkingen, r.werfadres || '', r.km ? String(r.km).replace('.', ',') : '',
    r.verplaatsing ? r.verplaatsing.toFixed(2).replace('.', ',') : '',
    ...(MATERIALEN ? [(r.materialen || []).map(m => `${m.naam} ${fmtAantal(m.aantal, m.eenheid)}${m.opmerking ? ' (' + m.opmerking + ')' : ''}`).join('; ')] : []),
    STATUS_LABEL[r.status], r.factuurnummer, fmtDatum(r.factuurdatum), fmtDatum(r.betaaldatum),
  ]);
  return '\uFEFF' + [kop, ...rijen].map(r => r.map(csvVeld).join(';')).join('\r\n');
}

/* Stuurt de back-up via het deelmenu van het toestel (Gmail, Outlook, ...).
   Twee bijlagen: .json om terug te zetten, .csv om te lezen in Excel.
   Lukt delen niet (bv. op de pc), dan worden beide bestanden gedownload. */
async function verstuurBackup() {
  // Stap 1 (deze tik): alles klaarzetten en een venster tonen.
  // Stap 2 (tik op "Versturen"): navigator.share() als allereerste actie,
  // met bestanden die al klaarstaan. Zo aanvaardt Chrome op Android het deelmenu
  // (getest op OnePlus/Chrome 158: .txt + .csv met titel en tekst werkt).
  const datum = vandaag();
  const jsonTekst = JSON.stringify(db, null, 2);
  const csvTekst = csvInhoud(db.registraties);
  const naamJson = `${APP.slug}-backup-${datum}`;
  const naamCsv = `${APP.slug}-uren-${datum}.csv`;
  const t = totalen(db.registraties);
  const onderwerp = `Back-up ${APP.naam} ${fmtDatum(datum)}`;
  const tekst = `Back-up ${APP.naam} van ${fmtDatum(datum)}\n` +
    `${db.klanten.length} klanten, ${db.registraties.length} registraties, ${fmtDec(t.totaal)} in totaal.\n` +
    `Nog te factureren: ${fmtDec(t.niet_gefactureerd)}.\n\n` +
    `Terugzetten: open de app > Instellingen > Back-up terugzetten en kies het back-upbestand (.txt of .json).`;
  const gelukt = () => { db.instellingen.laatsteBackup = nu(); bewaar(); };

  // Chrome op Android deelt geen .json, dus de back-up gaat als .txt (zelfde inhoud).
  const bijlagen = [
    new File([jsonTekst], naamJson + '.txt', { type: 'text/plain' }),
    new File([csvTekst], naamCsv, { type: 'text/csv' }),
  ];
  let kanDelen = false;
  try { kanDelen = !!(navigator.share && navigator.canShare && navigator.canShare({ files: bijlagen })); } catch { kanDelen = false; }

  const m = $('#modal');
  m.innerHTML = `<div class="modal-in">
      <h3>Back-up klaar</h3>
      <p>${db.klanten.length} klanten · ${db.registraties.length} registraties.<br>
      ${kanDelen ? 'Tik op <b>Versturen</b> en kies <b>Gmail</b> (of Outlook). Beide bestanden zitten er al als bijlage in.'
                 : 'Tik op <b>Downloaden + mail</b>: de bestanden komen in Downloads en je mail opent.'}</p>
      <div class="knoppen">
        <button type="button" class="knop" id="bk-annuleer">Annuleren</button>
        <button type="button" class="knop primair" id="bk-ga">${kanDelen ? 'Versturen' : 'Downloaden + mail'}</button>
      </div>
    </div>`;
  m.hidden = false;
  m.onclick = e => { if (e.target === m) sluitModal(); };

  return new Promise(klaar => {
    $('#bk-annuleer').onclick = () => { sluitModal(); klaar(false); };
    $('#bk-ga').onclick = () => {
      if (kanDelen) {
        navigator.share({ files: bijlagen, title: onderwerp, text: tekst })   // eerste actie na de tik
          .then(() => { gelukt(); sluitModal(); toast('Back-up verstuurd'); klaar(true); })
          .catch(e => {
            if (e.name === 'AbortError') { toast('Niet verstuurd'); return; }   // venster blijft open: opnieuw proberen kan
            console.warn('Delen mislukt', e);
            downloadEnMail(`${e.name}: ${e.message}`); klaar(true);
          });
      } else {
        downloadEnMail(''); klaar(true);
      }
    };
  });

  function downloadEnMail(reden) {
    download(naamJson + '.json', jsonTekst, 'application/json');
    setTimeout(() => download(naamCsv, csvTekst, 'text/csv;charset=utf-8'), 400);
    gelukt();
    const mailTekst = tekst + `\n\nBijlagen (staan in je map Downloads):\n- ${naamJson}.json\n- ${naamCsv}`;
    openModal(`
      <h3>Bestanden gedownload</h3>
      <p>De 2 bestanden staan in je map <b>Downloads</b>:</p>
      <p class="klein" style="color:var(--tekst)">• ${naamJson}.json<br>• ${naamCsv}</p>
      <p>Tik op <b>Mail openen</b> en voeg beide bestanden toe als bijlage (paperclip → Downloads).</p>
      ${reden ? `<p class="klein zacht" style="font-size:11px">Technische info: ${esc(reden)}</p>` : ''}`,
      'Mail openen', () => {
        location.href = `mailto:?subject=${encodeURIComponent(onderwerp)}&body=${encodeURIComponent(mailTekst)}`;
      });
  }
}

function backupHerinnering() {
  if (!backupNodig()) return '';
  const d = dagenSindsBackup();
  return `
    <section class="kaart herinnering">
      <div><b>Tijd voor je back-up</b><br>
      <span class="zacht klein">${d === null ? 'Je hebt nog geen back-up gemaakt.' : `Laatste back-up ${d} dagen geleden.`}
      Je gegevens staan enkel op deze gsm.</span></div>
      <button class="knop primair" id="bk-nu">Versturen</button>
    </section>`;
}

function toonInstellingen() {
  kader({ titel: 'Instellingen & back-up', terugKnop: true });
  const laatste = db.instellingen.laatsteBackup;
  view.innerHTML = `
    <section class="kaart">
      <h3 style="margin:0 0 4px">Back-up</h3>
      <p class="zacht klein" style="margin:0 0 14px">Alle gegevens staan enkel op dit toestel. Stuur elke week een back-up naar je eigen e-mailadres: tik op Back-up versturen, dan Versturen, en kies Gmail of Outlook. Na ${BACKUP_DAGEN} dagen krijg je een herinnering op het dashboard.
        ${laatste ? `<br>Laatste back-up: ${new Date(laatste).toLocaleString('nl-BE')}` : '<br><b style="color:var(--gevaar)">Nog geen back-up gemaakt.</b>'}</p>
      <button class="knop primair vol" id="bk-mail">Back-up versturen (mail)</button>
      <button class="knop vol" id="bk-exp" style="margin-top:10px">Enkel downloaden (.json)</button>
      <label class="knop vol" style="margin-top:10px">Back-up terugzetten…
        <input type="file" id="bk-imp" accept="application/json,.json,text/plain,.txt" hidden></label>
    </section>
    <section class="kaart">
      <h3 style="margin:0 0 4px">Export naar Excel</h3>
      <p class="zacht klein" style="margin:0 0 14px">Alle registraties als CSV-bestand (opent rechtstreeks in Excel).</p>
      <button class="knop vol" id="csv-all">Alle registraties exporteren</button>
      ${MATERIALEN ? '<button class="knop vol" id="csv-mat" style="margin-top:10px">Alle materialen exporteren</button>' : ''}
    </section>
    ${MATERIALEN ? artikellijstBlok() : ''}
    <section class="kaart">
      <h3 style="margin:0 0 4px">Account</h3>
      <p class="zacht klein" style="margin:0 0 14px">Ingelogd als <b>${esc(slotLaden()?.naam || '')}</b>.</p>
      <label class="veld-inline">Automatisch vergrendelen na
        <select id="slot-min">${SLOT_MINUTEN.map(m => `<option value="${m}" ${(slotLaden()?.minuten ?? 5) === m ? 'selected' : ''}>${m} min</option>`).join('')}</select>
      </label>
      <span class="zacht klein">buiten de app</span>
      <div class="knoppen" style="margin-top:12px">
        <button class="knop" id="ww-wijzig">Wachtwoord wijzigen</button>
        <button class="knop" id="nu-slot">Nu vergrendelen</button>
      </div>
    </section>
    <section class="kaart">
      <h3 style="margin:0 0 4px">Gegevens</h3>
      <p class="zacht klein" style="margin:0 0 14px">${db.klanten.length} klanten · ${db.registraties.length} registraties</p>
      <button class="knop vol" id="demo">Voorbeeldgegevens toevoegen</button>
      <button class="knop gevaar vol" id="wis" style="margin-top:10px">Alle gegevens wissen</button>
    </section>
    <p class="zacht klein" style="text-align:center">${esc(APP.naam)} – ${VERSIE}</p>
  `;
  $('#bk-mail').onclick = async () => { if (await verstuurBackup()) toonInstellingen(); };
  $('#bk-exp').onclick = () => {
    db.instellingen.laatsteBackup = nu(); bewaar();
    download(`${APP.slug}-backup-${vandaag()}.json`, JSON.stringify(db, null, 2), 'application/json');
    toonInstellingen();
  };
  $('#bk-imp').onchange = async e => {
    const bestand = e.target.files[0];
    if (!bestand) return;
    try {
      const data = JSON.parse(await bestand.text());
      if (!Array.isArray(data.klanten) || !Array.isArray(data.registraties)) throw new Error('Geen geldig back-upbestand.');
      if (!confirm(`Back-up met ${data.klanten.length} klanten en ${data.registraties.length} registraties terugzetten? De huidige gegevens worden vervangen.`)) return;
      db = Object.assign(legeDb(), data); bewaar(); await kluisOpenen(kluisWw); toast('Back-up teruggezet'); toonInstellingen();
    } catch (err) { alert('Terugzetten mislukt: ' + err.message); }
  };
  $('#csv-all').onclick = () => db.registraties.length ? exporteerCsv(db.registraties, 'uren-alle') : toast('Nog geen registraties');
  $('#demo').onclick = () => { laadDemo(); toast('Voorbeeldgegevens toegevoegd'); toonInstellingen(); };
  $('#slot-min').onchange = e => { const sl = slotLaden(); sl.minuten = +e.target.value; slotBewaren(sl); toast('Opgeslagen'); };
  $('#ww-wijzig').onclick = toonWachtwoordWijzigen;
  $('#nu-slot').onclick = vergrendelen;
  if (MATERIALEN) bindArtikellijst();
  $('#wis').onclick = () => {
    if (!confirm('ALLE klanten en registraties wissen? Dit kan niet ongedaan gemaakt worden.')) return;
    if (prompt('Typ WISSEN om te bevestigen') !== 'WISSEN') return;
    db = legeDb(); bewaar(); kluisItems = []; kluisFout = false; toast('Alle gegevens gewist'); toonInstellingen();
  };
}

/* ---------------- Voorbeeldgegevens ---------------- */
function laadDemo() {
  const k = (naam, btw, contactpersoon, email, telefoon, adres, afstandKm, verplaatsingskost, opmerkingen = '') =>
    ({ id: nieuwId(), naam, btw, contactpersoon, email, telefoon, adres, afstandKm, verplaatsingskost, opmerkingen, actief: true, aangemaaktOp: nu(), gewijzigdOp: nu() });
  const klanten = [
    k('Bakkerij Peeters', 'BE0401234560', 'Jan Peeters', 'jan@bakkerijpeeters.be', '+32 470 12 34 56', 'Kerkstraat 12, 9000 Gent', 24, 0, 'Offerte 2026-014: renovatie winkel.'),
    k('Garage Willems', 'BE0812345603', 'Sofie Willems', 'sofie@garagewillems.be', '+32 478 98 76 54', 'Industrieweg 5, 9800 Deinze', 36, 15),
    k('Gemeente Voorbeeld', 'BE0207654333', 'Dienst Patrimonium', 'patrimonium@voorbeeld.be', '+32 3 123 45 67', 'Marktplein 1, 9300 Aalst', 52, 0, 'Raamcontract onderhoud.'),
  ];
  db.klanten.push(...klanten);
  const extra = APP.demoWerk;
  const d = new Date();
  let i = 0;
  for (let dag = 45; dag >= 0; dag--) {
    const dt = new Date(d.getFullYear(), d.getMonth(), d.getDate() - dag);
    if (dt.getDay() === 0 || dt.getDay() === 6) continue;
    const kl = klanten[i % 3];
    const binnen = i % 4 !== 0;
    const start = [420, 450, 480][i % 3];
    const einde = start + [480, 510, 540, 240][i % 4];
    const leeftijd = dag;
    db.registraties.push({
      id: nieuwId(), klantId: kl.id, datum: isoDatum(dt), start, einde, pauze: einde - start > 300 ? 30 : 0,
      binnenOfferte: binnen, omschrijving: binnen ? '' : extra[i % extra.length], opmerkingen: '',
      werfadres: kl.adres, km: kl.afstandKm, verplaatsing: kl.verplaatsingskost,
      ...(MATERIALEN && i % 2 === 0 ? { materialen: [
        { naam: artikellijst()[i % artikellijst().length].naam, aantal: 2 + (i % 5) * 4, eenheid: artikellijst()[i % artikellijst().length].eenheid, prijs: 0, opmerking: '' },
        { naam: artikellijst()[(i + 7) % artikellijst().length].naam, aantal: 1 + (i % 3), eenheid: artikellijst()[(i + 7) % artikellijst().length].eenheid, prijs: 0, opmerking: '' },
      ] } : {}),
      status: leeftijd > 30 ? 'betaald' : leeftijd > 14 ? 'gefactureerd' : 'niet_gefactureerd',
      factuurnummer: leeftijd > 14 ? 'F2026-' + pad(10 + Math.floor(leeftijd / 15)) : '',
      factuurdatum: leeftijd > 14 ? isoDatum(new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + 3)) : '',
      betaaldatum: leeftijd > 30 ? isoDatum(new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + 20)) : '',
      aangemaaktOp: nu(), gewijzigdOp: nu(),
    });
    i++;
  }
  bewaar();
}


/* =====================================================================
   Slot: account (naam + wachtwoord) dat lokaal op het toestel bewaard wordt.
   Het wachtwoord wordt nooit zelf opgeslagen, enkel een gezouten hash
   (PBKDF2-SHA256). Er is geen server: wachtwoord vergeten = gegevens
   wissen en een back-up terugzetten.
   ===================================================================== */
const SLOT_SLEUTEL = APP.opslag + '.slot';
const SLOT_MINUTEN = [1, 5, 15, 60];
let ontgrendeld = false;
let verborgenSinds = null;
let foutPogingen = 0, wachtTot = 0;

function slotLaden() { try { return JSON.parse(localStorage.getItem(SLOT_SLEUTEL)); } catch { return null; } }
function slotBewaren(s) { localStorage.setItem(SLOT_SLEUTEL, JSON.stringify(s)); }
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

async function hashWachtwoord(ww, zout) {
  if (window.crypto && crypto.subtle) {
    const sleutel = await crypto.subtle.importKey('raw', new TextEncoder().encode(ww), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(zout), iterations: 150000, hash: 'SHA-256' }, sleutel, 256);
    return 'pbkdf2:' + hex(bits);
  }
  // Noodoplossing als WebCrypto ontbreekt (bv. bepaalde lokale testsituaties)
  let h = 2166136261 >>> 0;
  const t = zout + '|' + ww;
  for (let r = 0; r < 5000; r++) for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i) + r; h = Math.imul(h, 16777619) >>> 0; }
  return 'fnv:' + h.toString(16);
}

function slotScherm(inhoud) {
  const el = $('#slot-scherm');
  el.innerHTML = `<div class="slot-in">
      <img src="icons/icon-512.png" alt="${esc(APP.naam)}" class="slot-logo">
      ${inhoud}
    </div>`;
  el.hidden = false;
  document.body.classList.add('vergrendeld');
  view.innerHTML = '';
}

function toonAccountAanmaken() {
  slotScherm(`
    <h2>Account aanmaken</h2>
    <p class="zacht">Kies een naam en een wachtwoord. De app vraagt dit wachtwoord telkens je ze opent.</p>
    <form id="slot-form" class="form" novalidate>
      <label>Je naam<input name="naam" autocomplete="username" autocapitalize="words"></label>
      <label>Wachtwoord<input name="ww" type="password" autocomplete="new-password"></label>
      <label>Herhaal wachtwoord<input name="ww2" type="password" autocomplete="new-password"></label>
      <div class="melding fout" id="slot-fout" hidden></div>
      <button class="knop primair vol">Account aanmaken</button>
      <p class="zacht klein" style="margin-top:14px">Minstens 4 tekens. Onthoud het goed: wie het wachtwoord vergeet,
      kan enkel opnieuw beginnen en een back-up terugzetten.</p>
    </form>`);
  const f = $('#slot-form');
  f.naam.focus();
  f.onsubmit = async e => {
    e.preventDefault();
    const fout = t => { const el = $('#slot-fout'); el.textContent = t; el.hidden = false; };
    const naam = f.naam.value.trim(), ww = f.ww.value;
    if (!naam) return fout('Vul je naam in.');
    if (ww.length < 4) return fout('Het wachtwoord moet minstens 4 tekens hebben.');
    if (ww !== f.ww2.value) return fout('De twee wachtwoorden zijn niet gelijk.');
    const zout = nieuwId() + nieuwId();
    slotBewaren({ naam, zout, hash: await hashWachtwoord(ww, zout), minuten: 5, aangemaaktOp: nu() });
    await ontgrendelen(ww);
    toast('Welkom, ' + naam + '!');
  };
}

function toonInloggen() {
  const s = slotLaden();
  slotScherm(`
    <h2>Welkom terug${s.naam ? ', ' + esc(s.naam) : ''}</h2>
    <p class="zacht">Geef je wachtwoord in om verder te gaan.</p>
    <form id="slot-form" class="form" novalidate>
      <input type="text" name="naam" value="${esc(s.naam)}" autocomplete="username" hidden>
      <label>Wachtwoord<input name="ww" type="password" autocomplete="current-password"></label>
      <div class="melding fout" id="slot-fout" hidden></div>
      <button class="knop primair vol">Inloggen</button>
    </form>
    <button class="link-knop" id="vergeten">Wachtwoord vergeten?</button>`);
  const f = $('#slot-form');
  setTimeout(() => f.ww.focus(), 50);
  f.onsubmit = async e => {
    e.preventDefault();
    const el = $('#slot-fout');
    if (Date.now() < wachtTot) { el.textContent = `Te veel pogingen. Wacht nog ${Math.ceil((wachtTot - Date.now()) / 1000)} seconden.`; el.hidden = false; return; }
    if (await hashWachtwoord(f.ww.value, s.zout) === s.hash) { foutPogingen = 0; await ontgrendelen(f.ww.value); return; }
    foutPogingen++;
    if (foutPogingen >= 5) { wachtTot = Date.now() + 30000; foutPogingen = 0; }
    el.textContent = 'Wachtwoord niet correct.'; el.hidden = false;
    f.ww.value = ''; f.ww.focus();
  };
  $('#vergeten').onclick = () => {
    slotScherm(`
      <h2>Wachtwoord vergeten</h2>
      <p class="zacht">Het wachtwoord kan niet hersteld worden, want het staat nergens anders dan op dit toestel.</p>
      <p class="zacht">Wat wel kan: alle gegevens op dit toestel wissen, een nieuw account aanmaken en daarna je laatste
      back-up uit je mail terugzetten via ⚙ &gt; <b>Back-up terugzetten</b>.</p>
      <form id="slot-form" class="form" novalidate>
        <label>Typ WISSEN om alles te wissen<input name="bev" autocomplete="off" autocapitalize="characters"></label>
        <div class="melding fout" id="slot-fout" hidden></div>
        <button class="knop gevaar vol">Alles wissen en opnieuw beginnen</button>
      </form>
      <button class="link-knop" id="annuleer">Terug naar inloggen</button>`);
    $('#annuleer').onclick = toonInloggen;
    $('#slot-form').onsubmit = e => {
      e.preventDefault();
      if (e.target.bev.value.trim().toUpperCase() !== 'WISSEN') { const el = $('#slot-fout'); el.textContent = 'Typ WISSEN om te bevestigen.'; el.hidden = false; return; }
      localStorage.removeItem(SLOT_SLEUTEL);
      db = legeDb(); bewaar();
      toonAccountAanmaken();
    };
  };
}

async function ontgrendelen(ww) {
  if (ww) await kluisOpenen(ww);
  ontgrendeld = true;
  const el = $('#slot-scherm');
  el.hidden = true; el.innerHTML = '';
  document.body.classList.remove('vergrendeld');
  route();
}

function vergrendelen() {
  ontgrendeld = false;
  kluisWw = null; kluisItems = null;
  sluitModal();
  slotLaden() ? toonInloggen() : toonAccountAanmaken();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { verborgenSinds = Date.now(); return; }
  const s = slotLaden();
  if (ontgrendeld && s && verborgenSinds && Date.now() - verborgenSinds >= (s.minuten ?? 5) * 60000) vergrendelen();
  verborgenSinds = null;
});

function toonWachtwoordWijzigen() {
  openModal(`
    <h3>Wachtwoord wijzigen</h3>
    <div class="form">
      <label>Huidig wachtwoord<input name="oud" type="password" autocomplete="current-password"></label>
      <label>Nieuw wachtwoord<input name="ww" type="password" autocomplete="new-password"></label>
      <label>Herhaal nieuw wachtwoord<input name="ww2" type="password" autocomplete="new-password"></label>
      <div class="melding fout" id="ww-fout" hidden></div>
    </div>`, 'Wijzigen', async m => {
      const s = slotLaden();
      const fout = t => { const el = $('#ww-fout'); el.textContent = t; el.hidden = false; return false; };
      if (await hashWachtwoord(m.oud.value, s.zout) !== s.hash) return fout('Het huidige wachtwoord is niet correct.');
      if (m.ww.value.length < 4) return fout('Het nieuwe wachtwoord moet minstens 4 tekens hebben.');
      if (m.ww.value !== m.ww2.value) return fout('De twee nieuwe wachtwoorden zijn niet gelijk.');
      s.zout = nieuwId() + nieuwId();
      s.hash = await hashWachtwoord(m.ww.value, s.zout);
      slotBewaren(s);
      if (kluisItems && kluisMogelijk()) await kluisBewaren(kluisItems, m.ww.value);
      kluisWw = m.ww.value;
      toast('Wachtwoord gewijzigd');
    });
}


/* =====================================================================
   Kluis: logins en wachtwoorden per klant, versleuteld (AES-GCM) met een
   sleutel die afgeleid wordt van het app-wachtwoord (PBKDF2-SHA256).
   In de opslag en in de back-up staat enkel onleesbare tekst.
   ===================================================================== */
let kluisWw = null, kluisItems = null, kluisFout = false;
const kluisMogelijk = () => !!(window.crypto && crypto.subtle);
function naarB64(buf) { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); }
const vanB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function kluisSleutel(ww, zout) {
  const basis = await crypto.subtle.importKey('raw', new TextEncoder().encode(ww), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: new TextEncoder().encode(zout), iterations: 200000, hash: 'SHA-256' },
    basis, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function kluisOntsleutel(ww, kluis = db.kluis) {
  if (!kluis || !kluis.data) return [];
  const sleutel = await kluisSleutel(ww, kluis.zout);
  const tekst = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: vanB64(kluis.iv) }, sleutel, vanB64(kluis.data));
  return JSON.parse(new TextDecoder().decode(tekst));
}
async function kluisBewaren(items = kluisItems, ww = kluisWw) {
  const zout = nieuwId() + nieuwId();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sleutel = await kluisSleutel(ww, zout);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, sleutel, new TextEncoder().encode(JSON.stringify(items)));
  db.kluis = { versie: 1, zout, iv: naarB64(iv), data: naarB64(data) };
  bewaar();
}
async function kluisOpenen(ww) {
  kluisWw = ww;
  if (!kluisMogelijk()) { kluisItems = null; kluisFout = false; return; }
  try { kluisItems = await kluisOntsleutel(ww); kluisFout = false; }
  catch { kluisItems = null; kluisFout = true; }
}

function kluisBlok(k) {
  if (!kluisMogelijk()) return `<section class="kaart"><h3 style="margin:0 0 4px">🔒 Logins & wachtwoorden</h3>
    <p class="zacht klein" style="margin:0">Enkel beschikbaar in de geïnstalleerde app (beveiligde verbinding).</p></section>`;
  if (kluisFout) return `<section class="kaart"><h3 style="margin:0 0 4px">🔒 Logins & wachtwoorden</h3>
    <p class="zacht klein" style="margin:0 0 10px">De logins komen uit een back-up die met een ander app-wachtwoord gemaakt werd.
    Geef dat wachtwoord om ze te openen; daarna worden ze met je huidige wachtwoord beveiligd.</p>
    <form id="kluis-oud" class="form" style="display:flex;gap:8px;align-items:flex-end">
      <label style="flex:1;margin:0">Wachtwoord van de back-up<input name="ww" type="password" autocomplete="off"></label>
      <button class="knop primair">Openen</button></form></section>`;
  const items = (kluisItems || []).filter(i => i.klantId === k.id).sort((a, b) => a.titel.localeCompare(b.titel, 'nl'));
  return `<section class="kaart">
    <h3 style="margin:0 0 4px">🔒 Logins & wachtwoorden</h3>
    <p class="zacht klein" style="margin:0 0 10px">Versleuteld bewaard met je app-wachtwoord.${kluisWw && kluisWw.length < 8 ? ' <b style="color:var(--gevaar)">Je app-wachtwoord is kort: kies er een van minstens 8 tekens (⚙ → Wachtwoord wijzigen) om deze gegevens goed te beschermen.</b>' : ''}</p>
    ${items.length ? `<div class="lijst" style="margin-bottom:10px">${items.map(i => `
      <div class="login-item">
        <div class="login-kop"><b>${esc(i.titel)}</b><button class="link-knop" data-login-bewerk="${i.id}">Bewerken</button></div>
        ${i.gebruiker ? `<div class="login-rij"><span class="zacht">Gebruiker</span><code>${esc(i.gebruiker)}</code><button class="mini" data-kopieer="g:${i.id}">Kopieer</button></div>` : ''}
        ${i.wachtwoord ? `<div class="login-rij"><span class="zacht">Wachtwoord</span><code data-ww="${i.id}">••••••••</code>
          <button class="mini" data-toon="${i.id}">Toon</button><button class="mini" data-kopieer="w:${i.id}">Kopieer</button></div>` : ''}
        ${i.url ? `<div class="login-rij"><span class="zacht">Adres</span><a href="${esc(/^https?:\/\//i.test(i.url) ? i.url : 'https://' + i.url)}" target="_blank" rel="noopener">${esc(i.url)}</a></div>` : ''}
        ${i.notitie ? `<div class="opm" style="margin-top:6px">${esc(i.notitie)}</div>` : ''}
      </div>`).join('')}</div>` : `<p class="zacht klein" style="margin:0 0 10px">Nog geen logins voor deze klant.</p>`}
    <button class="knop vol" id="login-nieuw">+ Login toevoegen</button>
  </section>`;
}

function bindKluis(k) {
  const oud = $('#kluis-oud');
  if (oud) oud.onsubmit = async e => {
    e.preventDefault();
    try {
      const items = await kluisOntsleutel(e.target.ww.value);
      kluisItems = items; kluisFout = false;
      await kluisBewaren();
      toast('Logins geopend en opnieuw beveiligd');
      toonKlant(k.id);
    } catch { toast('Wachtwoord niet correct'); }
  };
  if ($('#login-nieuw')) $('#login-nieuw').onclick = () => loginForm(k, null);
  $$('[data-login-bewerk]').forEach(b => b.onclick = () => loginForm(k, kluisItems.find(i => i.id === b.dataset.loginBewerk)));
  $$('[data-toon]').forEach(b => b.onclick = () => {
    const el = $(`[data-ww="${b.dataset.toon}"]`), item = kluisItems.find(i => i.id === b.dataset.toon);
    const zichtbaar = b.textContent === 'Verberg';
    el.textContent = zichtbaar ? '••••••••' : item.wachtwoord;
    b.textContent = zichtbaar ? 'Toon' : 'Verberg';
    if (!zichtbaar) setTimeout(() => { if (el.isConnected) { el.textContent = '••••••••'; b.textContent = 'Toon'; } }, 30000);
  });
  $$('[data-kopieer]').forEach(b => b.onclick = async () => {
    const [soort, id] = b.dataset.kopieer.split(':');
    const item = kluisItems.find(i => i.id === id);
    try { await navigator.clipboard.writeText(soort === 'w' ? item.wachtwoord : item.gebruiker); toast('Gekopieerd'); }
    catch { toast('Kopiëren lukt niet op dit toestel'); }
  });
}

function loginForm(k, item) {
  const i = item || { titel: '', gebruiker: '', wachtwoord: '', url: '', notitie: '' };
  const m = $('#modal');
  m.innerHTML = `<form class="modal-in" id="lf" novalidate>
      <h3>${item ? 'Login bewerken' : 'Login toevoegen'}</h3>
      <p>${esc(k.naam)}</p>
      <div class="form">
        <label><span class="verplicht">Waarvoor</span><input name="titel" value="${esc(i.titel)}" placeholder="bv. Alarmcentrale, Wifi, Fluvius-portaal" autocomplete="off"></label>
        <label>Gebruikersnaam<input name="gebruiker" value="${esc(i.gebruiker)}" autocomplete="off" autocapitalize="off"></label>
        <label>Wachtwoord / code<input name="wachtwoord" value="${esc(i.wachtwoord)}" autocomplete="new-password" autocapitalize="off" spellcheck="false"></label>
        <label>Adres (website of IP)<input name="url" value="${esc(i.url)}" autocomplete="off" autocapitalize="off" placeholder="optioneel"></label>
        <label>Notitie<textarea name="notitie" placeholder="optioneel">${esc(i.notitie)}</textarea></label>
        <div class="melding fout" id="lf-fout" hidden></div>
      </div>
      <div class="knoppen">
        ${item ? '<button type="button" class="knop gevaar" id="lf-weg">Verwijderen</button>' : ''}
        <button type="button" class="knop" data-annuleer>Annuleren</button>
        <button class="knop primair">Opslaan</button>
      </div></form>`;
  m.hidden = false;
  m.onclick = e => { if (e.target === m) sluitModal(); };
  $('[data-annuleer]', m).onclick = sluitModal;
  if ($('#lf-weg')) $('#lf-weg').onclick = async () => {
    if (!confirm(`Login "${i.titel}" verwijderen?`)) return;
    kluisItems = kluisItems.filter(x => x.id !== item.id);
    await kluisBewaren(); sluitModal(); toast('Login verwijderd'); toonKlant(k.id);
  };
  $('#lf').onsubmit = async e => {
    e.preventDefault();
    const f = e.target.elements;
    if (!f.titel.value.trim()) { const el = $('#lf-fout'); el.textContent = 'Vul in waarvoor deze login dient.'; el.hidden = false; return; }
    const nieuw = { titel: f.titel.value.trim(), gebruiker: f.gebruiker.value.trim(), wachtwoord: f.wachtwoord.value,
      url: f.url.value.trim(), notitie: f.notitie.value.trim(), gewijzigdOp: nu() };
    if (item) Object.assign(item, nieuw);
    else (kluisItems ||= []).push({ id: nieuwId(), klantId: k.id, ...nieuw });
    await kluisBewaren(); sluitModal(); toast('Login opgeslagen'); toonKlant(k.id);
  };
}

/* =====================================================================
   Planning: grove planning per maand voor toekomstige projecten
   ===================================================================== */
const PLAN_STATUS = { idee: 'Idee', gepland: 'Gepland', bevestigd: 'Bevestigd', afgerond: 'Afgerond' };
const maandKey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1);
const maandNaam = key => { const [y, m] = key.split('-').map(Number); const t = new Date(y, m - 1, 1).toLocaleDateString('nl-BE', { month: 'long', year: 'numeric' }); return t.charAt(0).toUpperCase() + t.slice(1); };
function werkdagenIn(key) { const [y, m] = key.split('-').map(Number); let n = 0; for (let d = new Date(y, m - 1, 1); d.getMonth() === m - 1; d.setDate(d.getDate() + 1)) if (d.getDay() % 6) n++; return n; }
const fmtDagen = d => d.toLocaleString('nl-BE', { maximumFractionDigits: 1 }) + (d === 1 ? ' dag' : ' dagen');

const planWissel = modus => `<div class="seg" style="margin:0 0 10px">
      <label><input type="radio" name="planmodus" value="week" ${modus === 'week' ? 'checked' : ''}><span>Dagplanning</span></label>
      <label><input type="radio" name="planmodus" value="maand" ${modus === 'maand' ? 'checked' : ''}><span>Grove planning</span></label>
    </div>`;
function bindPlanWissel() {
  $$('[name=planmodus]').forEach(r => r.onchange = () => { ui.plan.modus = r.value; toonPlanning(); });
}

function toonPlanning() {
  ui.plan ||= { aantal: 6, verleden: false };
  ui.plan.modus ||= 'week';
  if (ui.plan.modus === 'week') return toonDagplanning();
  kader({ titel: 'Planning', tab: 'planning' });
  const p = ui.plan;
  const nuKey = maandKey(new Date());
  const maanden = [];
  for (let i = p.verleden ? -3 : 0; i < p.aantal; i++) { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + i); maanden.push(maandKey(d)); }
  for (const it of db.planning) if (!maanden.includes(it.maand) && (it.maand > nuKey || p.verleden)) maanden.push(it.maand);
  maanden.sort();

  view.innerHTML = `
    ${planWissel('maand')}
    <div class="chips">
      ${[[6, '6 maanden'], [12, '12 maanden']].map(([n, l]) => `<button class="chip ${p.aantal === n ? 'aan' : ''}" data-aantal="${n}">${l}</button>`).join('')}
      <button class="chip ${p.verleden ? 'aan' : ''}" id="plan-verleden">Ook voorbije maanden</button>
    </div>
    ${maanden.map(key => {
      const items = db.planning.filter(i => i.maand === key).sort((a, b) => a.titel.localeCompare(b.titel, 'nl'));
      const actief = items.filter(i => i.status !== 'afgerond' && i.status !== 'idee');
      const dagen = actief.reduce((s, i) => s + (i.dagen || 0), 0);
      const wd = werkdagenIn(key);
      const pct = Math.min(100, dagen / wd * 100);
      return `<section class="kaart maand ${key === nuKey ? 'huidig' : ''} ${key < nuKey ? 'voorbij' : ''}">
        <div class="maand-kop"><h3>${maandNaam(key)}${key === nuKey ? ' <span class="label binnen">nu</span>' : ''}</h3>
          <span class="zacht klein">${fmtDagen(dagen)} / ${wd} werkdagen</span></div>
        <div class="balk" style="margin:8px 0 10px"><i class="${dagen > wd ? 'buiten' : 'binnen'}" style="width:${pct}%"></i></div>
        ${items.map(i => {
          const k = klantVan(i.klantId);
          const ingepland = dagplanning().filter(d => d.planId === i.id).length;
          const gepresteerd = i.klantId ? db.registraties.filter(r => r.klantId === i.klantId && r.datum.startsWith(key)).reduce((s, r) => s + netto(r), 0) : 0;
          return `<div class="plan-item st-${i.status}" data-plan="${i.id}">
            <div class="item-hoofd">
              <div class="item-titel">${esc(i.titel)}</div>
              <div class="item-sub">${[k ? esc(k.naam) : '', i.notitie ? esc(i.notitie) : '', ingepland ? `${ingepland} ${ingepland === 1 ? 'dag' : 'dagen'} ingepland` : '', gepresteerd ? `al ${fmtUren(gepresteerd)} gepresteerd` : ''].filter(Boolean).join(' · ') || '&nbsp;'}</div>
            </div>
            <div class="item-rechts"><span class="uren">${i.dagen ? fmtDagen(i.dagen) : '–'}</span><span class="label plan-${i.status}">${PLAN_STATUS[i.status]}</span></div>
          </div>`;
        }).join('')}
        <button class="knop vol plan-nieuw" data-maand="${key}">+ Project voor ${maandNaam(key).split(' ')[0].toLowerCase()}</button>
      </section>`;
    }).join('')}
    ${db.planning.length ? `<button class="knop vol" id="plan-csv">Exporteer planning (CSV voor Excel)</button>` : ''}
    <p class="zacht klein" style="text-align:center;margin-top:10px">De balk telt projecten met status Gepland en Bevestigd, in werkdagen (ma–vr).</p>
  `;
  bindPlanWissel();
  $$('[data-aantal]').forEach(b => b.onclick = () => { p.aantal = +b.dataset.aantal; toonPlanning(); });
  $('#plan-verleden').onclick = () => { p.verleden = !p.verleden; toonPlanning(); };
  $$('.plan-nieuw').forEach(b => b.onclick = () => planForm(null, b.dataset.maand));
  $$('[data-plan]').forEach(el => el.onclick = () => planForm(db.planning.find(i => i.id === el.dataset.plan)));
  if ($('#plan-csv')) $('#plan-csv').onclick = () => {
    const kop = ['Maand', 'Project', 'Klant', 'Geschatte dagen', 'Status', 'Notitie'];
    const rijen = [...db.planning].sort((a, b) => a.maand.localeCompare(b.maand)).map(i =>
      [maandNaam(i.maand), i.titel, i.klantId ? klantNaam(i.klantId) : '', i.dagen ? String(i.dagen).replace('.', ',') : '', PLAN_STATUS[i.status], i.notitie]);
    download(`planning-${vandaag()}.csv`, '\uFEFF' + [kop, ...rijen].map(r => r.map(csvVeld).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
    toast('CSV-bestand aangemaakt');
  };
}

function planForm(item, maand) {
  const i = item || { maand, klantId: '', titel: '', dagen: 0, status: 'gepland', notitie: '' };
  const klanten = actieveKlanten();
  if (i.klantId && !klanten.some(k => k.id === i.klantId) && klantVan(i.klantId)) klanten.unshift(klantVan(i.klantId));
  const m = $('#modal');
  m.innerHTML = `<form class="modal-in" id="pf" novalidate>
      <h3>${item ? 'Project bewerken' : 'Project plannen'}</h3>
      <div class="form">
        <label><span class="verplicht">Project / omschrijving</span><input name="titel" value="${esc(i.titel)}" placeholder="bv. Renovatie keuken, nieuwbouw Janssens"></label>
        <div class="rij2">
          <label>Maand<input name="maand" type="month" value="${i.maand}"></label>
          <label>Geschatte dagen<input name="dagen" inputmode="decimal" value="${getalVeld(i.dagen)}" placeholder="bv. 5"></label>
        </div>
        <label>Klant<select name="klantId"><option value="">— (nog) geen klant —</option>
          ${klanten.map(k => `<option value="${k.id}" ${k.id === i.klantId ? 'selected' : ''}>${esc(k.naam)}</option>`).join('')}</select></label>
        <div class="veld">Status<div class="seg">
          ${Object.entries(PLAN_STATUS).map(([k, l]) => `<label><input type="radio" name="status" value="${k}" ${i.status === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}
        </div></div>
        <label>Notitie<textarea name="notitie" placeholder="optioneel: materiaal, afspraken, ...">${esc(i.notitie)}</textarea></label>
        <div class="melding fout" id="pf-fout" hidden></div>
      </div>
      <div class="knoppen">
        ${item ? '<button type="button" class="knop gevaar" id="pf-weg">Verwijderen</button>' : ''}
        <button type="button" class="knop" data-annuleer>Annuleren</button>
        <button class="knop primair">Opslaan</button>
      </div></form>`;
  m.hidden = false;
  m.onclick = e => { if (e.target === m) sluitModal(); };
  $('[data-annuleer]', m).onclick = sluitModal;
  if ($('#pf-weg')) $('#pf-weg').onclick = () => {
    if (!confirm(`Project "${i.titel}" uit de planning verwijderen?`)) return;
    db.planning = db.planning.filter(x => x.id !== item.id);
    dagplanning().forEach(d => { if (d.planId === item.id) d.planId = ''; }); bewaar(); sluitModal(); toast('Verwijderd'); toonPlanning();
  };
  $('#pf').onsubmit = e => {
    e.preventDefault();
    const f = e.target.elements;
    const fout = t => { const el = $('#pf-fout'); el.textContent = t; el.hidden = false; };
    if (!f.titel.value.trim()) return fout('Vul een project of omschrijving in.');
    if (!/^\d{4}-\d{2}$/.test(f.maand.value)) return fout('Kies een maand.');
    const nieuw = { maand: f.maand.value, titel: f.titel.value.trim(), dagen: getalOf0(f.dagen.value), klantId: f.klantId.value,
      status: f.status.value || 'gepland', notitie: f.notitie.value.trim(), gewijzigdOp: nu() };
    if (item) Object.assign(item, nieuw);
    else db.planning.push({ id: nieuwId(), aangemaaktOp: nu(), ...nieuw });
    bewaar(); sluitModal(); toast('Planning opgeslagen'); toonPlanning();
  };
}

function planningKaart() {
  const d = new Date(); d.setDate(1);
  const keys = [0, 1, 2].map(i => { const x = new Date(d); x.setMonth(d.getMonth() + i); return maandKey(x); });
  if (!db.planning.some(i => keys.includes(i.maand))) return '';
  return `<div class="sectie-titel"><span>Planning</span><a href="#/planning">Bekijken</a></div>
    <div class="stats3">${keys.map(k => {
      const dagen = db.planning.filter(i => i.maand === k && (i.status === 'gepland' || i.status === 'bevestigd')).reduce((s, i) => s + (i.dagen || 0), 0);
      return `<a class="stat" href="#/planning" style="border-top-color:var(--accent)"><div class="stat-l">${maandNaam(k).split(' ')[0]}</div><div class="stat-v">${fmtDagen(dagen)}</div><div class="stat-l">van ${werkdagenIn(k)}</div></a>`;
    }).join('')}</div>`;
}

/* =====================================================================
   Dagplanning: per dag welke klus waar, in een weekoverzicht
   ===================================================================== */
function dagplanning() { if (!Array.isArray(db.dagplanning)) db.dagplanning = []; return db.dagplanning; }
const DAGNAMEN = ['Zondag', 'Maandag', 'Dinsdag', 'Woensdag', 'Donderdag', 'Vrijdag', 'Zaterdag'];
const sorteerDag = (a, b) => (a.start ?? -1) - (b.start ?? -1) || (a.omschrijving || '').localeCompare(b.omschrijving || '', 'nl');
function maandagVan(d) { const x = new Date(d); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; }
const tijdTekst = d => d.start == null ? 'Hele dag' : minNaarTijd(d.start) + (d.einde != null ? '–' + minNaarTijd(d.einde) : '');
const kortDatum = iso => new Date(iso + 'T12:00').toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' });

function dagItemHtml(d) {
  const k = klantVan(d.klantId), proj = db.planning.find(p => p.id === d.planId);
  return `<div class="dag-item" data-dag="${d.id}">
    <div class="dag-tijd">${tijdTekst(d)}</div>
    <div class="item-hoofd">
      <div class="item-titel">${esc(d.omschrijving || (k ? k.naam : 'Klus'))}</div>
      <div class="item-sub">${[d.omschrijving && k ? esc(k.naam) : '', proj ? '📋 ' + esc(proj.titel) : ''].filter(Boolean).join(' · ') || '&nbsp;'}</div>
      ${d.werfadres ? `<div class="item-sub">📍 ${esc(d.werfadres)}</div>` : ''}
    </div>
  </div>`;
}

function toonDagplanning() {
  kader({ titel: 'Planning', tab: 'planning' });
  const p = ui.plan;
  p.week ??= 0;
  const ma = maandagVan(new Date()); ma.setDate(ma.getDate() + p.week * 7);
  const zo = new Date(ma); zo.setDate(zo.getDate() + 6);
  const vandaagIso = vandaag();
  const dagen = [...Array(7)].map((_, i) => { const d = new Date(ma); d.setDate(d.getDate() + i); return isoDatum(d); });
  const titel = ma.getMonth() === zo.getMonth()
    ? `${ma.getDate()}–${zo.getDate()} ${zo.toLocaleDateString('nl-BE', { month: 'long', year: 'numeric' })}`
    : `${kortDatum(dagen[0])} – ${kortDatum(dagen[6])} ${zo.getFullYear()}`;
  const aantal = dagplanning().filter(d => d.datum >= dagen[0] && d.datum <= dagen[6]).length;

  view.innerHTML = `
    ${planWissel('week')}
    <div class="week-kop kaart">
      <button class="knop" id="wk-vorige" aria-label="Vorige week">‹</button>
      <div class="week-titel"><b>Week ${weekNr(ma)}</b><span class="zacht klein">${titel}</span></div>
      <button class="knop" id="wk-volgende" aria-label="Volgende week">›</button>
    </div>
    ${p.week ? `<button class="chip" id="wk-nu" style="margin:0 0 10px">Naar deze week</button>` : ''}
    ${dagen.map((iso, i) => {
      const items = dagplanning().filter(d => d.datum === iso).sort(sorteerDag);
      const weekend = i >= 5;
      if (weekend && !items.length) return `<div class="dag-weekend"><span>${DAGNAMEN[(i + 1) % 7]} ${kortDatum(iso)}</span><button class="mini dag-nieuw" data-datum="${iso}">+ Klus</button></div>`;
      return `<section class="kaart dag-blok ${iso === vandaagIso ? 'huidig' : ''} ${iso < vandaagIso ? 'voorbij' : ''}">
        <div class="maand-kop"><h3>${DAGNAMEN[(i + 1) % 7]} ${kortDatum(iso)}${iso === vandaagIso ? ' <span class="label binnen">vandaag</span>' : ''}</h3>
          <button class="mini dag-nieuw" data-datum="${iso}">+ Klus</button></div>
        ${items.length ? items.map(dagItemHtml).join('') : '<div class="zacht klein" style="padding:4px 0 2px">Niets gepland</div>'}
      </section>`;
    }).join('')}
    ${aantal ? `<button class="knop vol" id="dag-csv">Exporteer deze week (CSV voor Excel)</button>` : ''}
  `;
  bindPlanWissel();
  $('#wk-vorige').onclick = () => { p.week--; toonDagplanning(); };
  $('#wk-volgende').onclick = () => { p.week++; toonDagplanning(); };
  if ($('#wk-nu')) $('#wk-nu').onclick = () => { p.week = 0; toonDagplanning(); };
  $$('.dag-nieuw').forEach(b => b.onclick = () => dagForm(null, b.dataset.datum));
  $$('[data-dag]').forEach(el => el.onclick = () => dagForm(dagplanning().find(d => d.id === el.dataset.dag)));
  if ($('#dag-csv')) $('#dag-csv').onclick = () => {
    const kop = ['Datum', 'Dag', 'Van', 'Tot', 'Klant', 'Omschrijving', 'Werfadres', 'Project (grove planning)', 'Notitie'];
    const rijen = dagplanning().filter(d => d.datum >= dagen[0] && d.datum <= dagen[6]).sort((a, b) => a.datum.localeCompare(b.datum) || sorteerDag(a, b)).map(d =>
      [fmtDatum(d.datum), DAGNAMEN[new Date(d.datum + 'T12:00').getDay()], d.start != null ? minNaarTijd(d.start) : '', d.einde != null ? minNaarTijd(d.einde) : '',
       d.klantId ? klantNaam(d.klantId) : '', d.omschrijving, d.werfadres, db.planning.find(x => x.id === d.planId)?.titel || '', d.notitie]);
    download(`dagplanning-week${weekNr(ma)}-${dagen[0]}.csv`, '\uFEFF' + [kop, ...rijen].map(r => r.map(csvVeld).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
    toast('CSV-bestand aangemaakt');
  };
}

function projectOpties(datum, gekozen) {
  const mk = datum.slice(0, 7);
  const lijst = db.planning.filter(p => p.id === gekozen || (p.maand >= mk.slice(0, 4) + '-01' && p.status !== 'afgerond'))
    .sort((a, b) => (a.maand === mk ? -1 : 0) - (b.maand === mk ? -1 : 0) || a.maand.localeCompare(b.maand) || a.titel.localeCompare(b.titel, 'nl'));
  return `<option value="">— geen —</option>` + lijst.map(p => `<option value="${p.id}" ${p.id === gekozen ? 'selected' : ''}>${esc(p.titel)} (${maandNaam(p.maand).split(' ')[0].toLowerCase()})</option>`).join('');
}

function dagForm(item, datum) {
  const vorige = item ? null : dagplanning().filter(d => d.datum === datum).sort(sorteerDag).pop();
  const d = item || { datum, start: vorige?.einde ?? 480, einde: vorige?.einde != null ? Math.min(1440, vorige.einde + 120) : 960, klantId: '', werfadres: '', omschrijving: '', notitie: '', planId: '' };
  const klanten = actieveKlanten();
  if (d.klantId && !klanten.some(k => k.id === d.klantId) && klantVan(d.klantId)) klanten.unshift(klantVan(d.klantId));
  const heleDag = d.start == null;
  const m = $('#modal');
  m.innerHTML = `<form class="modal-in" id="df" novalidate>
      <h3>${item ? 'Klus bewerken' : 'Klus inplannen'}</h3>
      <div class="form">
        <label><span class="verplicht">Dag</span><input name="datum" type="date" value="${d.datum}"></label>
        <label class="vink"><input type="checkbox" name="heledag" ${heleDag ? 'checked' : ''}> Hele dag (geen uren)</label>
        <div class="rij2" id="df-uren" ${heleDag ? 'hidden' : ''}>
          <label>Van<select name="start">${tijdOpties(0, 1425, heleDag ? 480 : d.start)}</select></label>
          <label>Tot<select name="einde">${tijdOpties(15, 1440, heleDag ? 960 : (d.einde ?? 960))}</select></label>
        </div>
        <label>Klant<select name="klantId"><option value="">— (nog) geen klant —</option>
          ${klanten.map(k => `<option value="${k.id}" ${k.id === d.klantId ? 'selected' : ''}>${esc(k.naam)}</option>`).join('')}</select></label>
        <label>Omschrijving<input name="omschrijving" value="${esc(d.omschrijving)}" placeholder="bv. dakrand plaatsen, offerte opmeten"></label>
        <label>Werfadres<input name="werfadres" list="df-werf" value="${esc(d.werfadres || '')}" placeholder="Straat nr, postcode gemeente" autocomplete="off"></label>
        <datalist id="df-werf"></datalist>
        <div id="df-nav" style="margin:-6px 0 10px"></div>
        <label>Project uit grove planning<select name="planId">${projectOpties(d.datum, d.planId)}</select></label>
        <label>Notitie<textarea name="notitie" placeholder="optioneel: materiaal meenemen, contact ter plaatse, ...">${esc(d.notitie)}</textarea></label>
        <div class="melding fout" id="df-fout" hidden></div>
      </div>
      <div class="knoppen">
        ${item ? '<button type="button" class="knop gevaar" id="df-weg">Verwijderen</button>' : ''}
        <button type="button" class="knop" data-annuleer>Annuleren</button>
        <button class="knop primair">Opslaan</button>
      </div>
      ${item ? `<div class="knoppen" style="margin-top:8px">
        <button type="button" class="knop" id="df-kopie">Kopieer naar volgende werkdag</button>
        ${d.klantId ? '<button type="button" class="knop" id="df-reg">Uren registreren</button>' : ''}
      </div>` : ''}
    </form>`;
  m.hidden = false;
  m.onclick = e => { if (e.target === m) sluitModal(); };
  $('[data-annuleer]', m).onclick = sluitModal;
  const f = $('#df').elements;
  const werfBij = () => {
    $('#df-werf').innerHTML = [...new Set([...werfadressenVan(f.klantId.value), ...dagplanning().filter(x => x.klantId === f.klantId.value).map(x => x.werfadres)].filter(Boolean))]
      .map(a => `<option value="${esc(a)}">`).join('');
    $('#df-nav').innerHTML = navKnoppen(f.werfadres.value.trim());
  };
  werfBij();
  f.heledag.onchange = () => { $('#df-uren').hidden = f.heledag.checked; };
  f.werfadres.oninput = () => { $('#df-nav').innerHTML = navKnoppen(f.werfadres.value.trim()); };
  f.klantId.onchange = () => {
    const k = klantVan(f.klantId.value);
    if (k && !f.werfadres.value.trim()) f.werfadres.value = werfadressenVan(k.id)[0] || '';
    werfBij();
  };
  f.planId.onchange = () => {
    const pr = db.planning.find(x => x.id === f.planId.value);
    if (pr) {
      if (pr.klantId && !f.klantId.value && [...f.klantId.options].some(o => o.value === pr.klantId)) { f.klantId.value = pr.klantId; f.klantId.onchange(); }
      if (!f.omschrijving.value.trim()) f.omschrijving.value = pr.titel;
    }
  };
  f.datum.onchange = () => { if (f.datum.value) { const keuze = f.planId.value; f.planId.innerHTML = projectOpties(f.datum.value, keuze); } };
  if ($('#df-weg')) $('#df-weg').onclick = () => {
    if (!confirm('Deze klus uit de dagplanning verwijderen?')) return;
    db.dagplanning = dagplanning().filter(x => x.id !== item.id); bewaar(); sluitModal(); toast('Verwijderd'); toonDagplanning();
  };
  if ($('#df-kopie')) $('#df-kopie').onclick = () => {
    const x = new Date(item.datum + 'T12:00'); do x.setDate(x.getDate() + 1); while (!(x.getDay() % 6));
    const nieuw = { ...item, id: nieuwId(), datum: isoDatum(x), aangemaaktOp: nu(), gewijzigdOp: nu() };
    dagplanning().push(nieuw); bewaar(); sluitModal();
    ui.plan.week = Math.round((maandagVan(x) - maandagVan(new Date())) / (7 * 864e5));
    toast(`Gekopieerd naar ${DAGNAMEN[x.getDay()].toLowerCase()} ${kortDatum(nieuw.datum)}`); toonDagplanning();
  };
  if ($('#df-reg')) $('#df-reg').onclick = () => {
    const k = klantVan(item.klantId);
    ui.regPreset = { datum: item.datum, werfadres: item.werfadres || k?.adres || '',
      ...(item.start != null ? { start: item.start, einde: item.einde ?? item.start + 60 } : {}),
      opmerkingen: [item.omschrijving, item.notitie].filter(Boolean).join(' – ') };
    sluitModal(); navigeer('#/registratie/nieuw/' + item.klantId);
  };
  $('#df').onsubmit = e => {
    e.preventDefault();
    const fout = t => { const el = $('#df-fout'); el.textContent = t; el.hidden = false; };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.datum.value)) return fout('Kies een dag.');
    if (!f.klantId.value && !f.omschrijving.value.trim()) return fout('Kies een klant of vul een omschrijving in.');
    const hele = f.heledag.checked, start = +f.start.value, einde = +f.einde.value;
    if (!hele && einde <= start) return fout('Het einduur moet na het beginuur liggen.');
    const nieuw = { datum: f.datum.value, start: hele ? null : start, einde: hele ? null : einde, klantId: f.klantId.value,
      omschrijving: f.omschrijving.value.trim(), werfadres: f.werfadres.value.trim(), planId: f.planId.value, notitie: f.notitie.value.trim(), gewijzigdOp: nu() };
    if (item) Object.assign(item, nieuw);
    else dagplanning().push({ id: nieuwId(), aangemaaktOp: nu(), ...nieuw });
    ui.plan.week = Math.round((maandagVan(new Date(nieuw.datum + 'T12:00')) - maandagVan(new Date())) / (7 * 864e5));
    bewaar(); sluitModal(); toast('Klus ingepland'); toonDagplanning();
  };
}

function vandaagGepland() {
  const items = dagplanning().filter(d => d.datum === vandaag()).sort(sorteerDag);
  if (!items.length) return '';
  return `<div class="sectie-titel"><span>Vandaag gepland</span><a href="#/planning/dag">Dagplanning</a></div>
    <a class="kaart dag-blok" href="#/planning/dag" style="display:block;color:inherit;text-decoration:none">${items.map(dagItemHtml).join('')}</a>`;
}

/* =====================================================================
   Materialen per registratie (aan/uit per klant via config.js: functies.materialen)
   ===================================================================== */
function artikellijst() {
  if (!Array.isArray(db.artikels)) db.artikels = [];
  if (!db.artikels.length && (APP.artikels || []).length && !db.instellingen.artikelsGevuld) {
    db.artikels = APP.artikels.map(a => typeof a === 'string' ? { id: nieuwId(), naam: a, eenheid: '', prijs: 0 } : { id: nieuwId(), prijs: 0, eenheid: '', ...a });
    db.instellingen.artikelsGevuld = true;
    bewaar();
  }
  return db.artikels;
}
const artikelVan = naam => { const n = String(naam || '').trim().toLowerCase(); return n ? artikellijst().find(a => a.naam.toLowerCase() === n) : null; };
const fmtAantal = (a, e) => a.toLocaleString('nl-BE', { maximumFractionDigits: 2 }) + (e ? ' ' + e : '');

function materiaalTotalen(regs) {
  const per = {};
  for (const r of regs) for (const m of r.materialen || []) {
    const key = m.naam.toLowerCase() + '|' + (m.eenheid || '');
    const t = per[key] ||= { naam: m.naam, eenheid: m.eenheid || '', aantal: 0, bedrag: 0, open: 0, openBedrag: 0 };
    t.aantal += m.aantal; t.bedrag += m.aantal * (m.prijs || 0);
    if (r.status === 'niet_gefactureerd') { t.open += m.aantal; t.openBedrag += m.aantal * (m.prijs || 0); }
  }
  return Object.values(per).sort((a, b) => a.naam.localeCompare(b.naam, 'nl'));
}

function materiaalBlok(regs) {
  const tot = materiaalTotalen(regs);
  if (!tot.length) return '';
  const metPrijs = tot.some(t => t.bedrag);
  return `<section class="kaart">
    <h3 style="margin:0 0 4px">🧱 Materialen</h3>
    <p class="zacht klein" style="margin:0 0 8px">Totaal gebruikt bij deze klant, en hoeveel daarvan nog te factureren is.</p>
    <table class="mat-tabel"><thead><tr><th>Artikel</th><th>Totaal</th><th>Te factureren</th></tr></thead><tbody>
      ${tot.map(t => `<tr><td>${esc(t.naam)}</td><td>${fmtAantal(t.aantal, t.eenheid)}${metPrijs && t.bedrag ? `<br><span class="zacht">${fmtEuro(t.bedrag)}</span>` : ''}</td>
        <td>${t.open ? fmtAantal(t.open, t.eenheid) : '–'}${metPrijs && t.openBedrag ? `<br><span class="zacht">${fmtEuro(t.openBedrag)}</span>` : ''}</td></tr>`).join('')}
    </tbody>${metPrijs ? `<tfoot><tr><td>Totaal</td><td>${fmtEuro(tot.reduce((s, t) => s + t.bedrag, 0))}</td><td>${fmtEuro(tot.reduce((s, t) => s + t.openBedrag, 0))}</td></tr></tfoot>` : ''}</table>
  </section>`;
}

function artikellijstBlok() {
  const lijst = [...artikellijst()].sort((a, b) => a.naam.localeCompare(b.naam, 'nl'));
  return `<section class="kaart">
    <h3 style="margin:0 0 4px">🧱 Artikellijst</h3>
    <p class="zacht klein" style="margin:0 0 10px">Artikels om te kiezen bij Materialen. Eenheid en prijs zijn optioneel; wijzigingen gelden voor nieuwe registraties.</p>
    <div class="art-tabel">
      <div class="art-rij art-kop"><span>Artikel</span><span>Eenheid</span><span>Prijs (€)</span><span></span></div>
      ${lijst.map(a => `<div class="art-rij" data-art="${a.id}">
        <input class="art-naam" value="${esc(a.naam)}" aria-label="Artikel">
        <input class="art-eenheid" value="${esc(a.eenheid || '')}" placeholder="m²" aria-label="Eenheid">
        <input class="art-prijs" inputmode="decimal" value="${getalVeld(a.prijs)}" placeholder="–" aria-label="Prijs">
        <button type="button" class="mat-weg" data-art-weg="${a.id}" aria-label="Verwijderen">×</button>
      </div>`).join('')}
    </div>
    <button class="knop vol" id="art-nieuw" style="margin-top:10px">+ Artikel toevoegen</button>
  </section>`;
}

function bindArtikellijst() {
  $$('[data-art]').forEach(rij => rij.addEventListener('change', () => {
    const a = artikellijst().find(x => x.id === rij.dataset.art);
    const naam = $('.art-naam', rij).value.trim();
    if (!naam) { toast('Een artikel heeft een naam nodig'); $('.art-naam', rij).value = a.naam; return; }
    Object.assign(a, { naam, eenheid: $('.art-eenheid', rij).value.trim(), prijs: getalOf0($('.art-prijs', rij).value) });
    bewaar(); toast('Artikel opgeslagen');
  }));
  $$('[data-art-weg]').forEach(b => b.onclick = () => {
    const a = artikellijst().find(x => x.id === b.dataset.artWeg);
    if (!confirm(`"${a.naam}" uit de artikellijst verwijderen? Bestaande registraties blijven ongewijzigd.`)) return;
    db.artikels = artikellijst().filter(x => x !== a); bewaar(); toonInstellingen();
  });
  $('#art-nieuw').onclick = () => {
    const naam = (prompt('Naam van het nieuwe artikel:') || '').trim();
    if (!naam) return;
    if (artikelVan(naam)) { toast('Dit artikel bestaat al'); return; }
    artikellijst().push({ id: nieuwId(), naam, eenheid: '', prijs: 0 }); bewaar(); toonInstellingen();
  };
  if ($('#csv-mat')) $('#csv-mat').onclick = () => {
    const kop = ['Datum', 'Klant', 'Werfadres', 'Artikel', 'Aantal', 'Eenheid', 'Prijs (EUR)', 'Totaal (EUR)', 'Opmerking', 'Facturatiestatus'];
    const rijen = [];
    for (const r of [...db.registraties].sort((a, b) => a.datum.localeCompare(b.datum)))
      for (const m of r.materialen || []) rijen.push([fmtDatum(r.datum), klantNaam(r.klantId), r.werfadres || '', m.naam,
        String(m.aantal).replace('.', ','), m.eenheid, m.prijs ? m.prijs.toFixed(2).replace('.', ',') : '',
        m.prijs ? (m.prijs * m.aantal).toFixed(2).replace('.', ',') : '', m.opmerking, STATUS_LABEL[r.status]]);
    if (!rijen.length) { toast('Nog geen materialen geregistreerd'); return; }
    download(`${APP.slug}-materialen-${vandaag()}.csv`, '\uFEFF' + [kop, ...rijen].map(r => r.map(csvVeld).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
    toast('CSV-bestand aangemaakt');
  };
}

/* ---------------- Start ---------------- */
$('#back').onclick = () => terug();
$('#fab').onclick = () => navigeer(fabDoel);
$$('.tabbar a').forEach(a => a.addEventListener('click', () => { stapel.length = 0; }));
window.addEventListener('hashchange', route);
vergrendelen();

/* Web-app: offline werken en opslag zo goed mogelijk beschermen */
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('Service worker niet geregistreerd', e));
}
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}
