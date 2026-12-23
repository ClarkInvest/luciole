'use strict';
const NS = 'http://www.w3.org/2000/svg';
const petit = matchMedia('(max-height: 500px)');
const NOMS = ['Do','Do♯','Ré','Ré♯','Mi','Fa','Fa♯','Sol','Sol♯','La','La♯','Si'];
const nom = m => NOMS[m % 12];
const nomOctave = m => nom(m) + (Math.floor(m / 12) - 2); // Do3 = 60
const estNoire = m => [1,3,6,8,10].includes(m % 12);
const MARGE = 8; // laisse la place à l'anneau de verdict sur les touches extrêmes

/* Géométrie unique, partagée par la piste et le clavier. */
function geometrie(min, max, largeur) {
  let nb = 0;
  for (let m = min; m <= max; m++) if (!estNoire(m)) nb++;
  const lb = (largeur - 2 * MARGE) / nb;
  const decal = {1:-.1, 3:.1, 6:-.13, 8:0, 10:.13};
  const touches = {};
  let i = 0;
  for (let m = min; m <= max; m++) {
    if (estNoire(m)) {
      const w = Math.round(lb * .6);
      touches[m] = { x: Math.round(MARGE + i * lb + decal[m % 12] * lb - w / 2), w, noire: true };
    } else {
      const x = Math.round(MARGE + i * lb);
      touches[m] = { x, w: Math.round(MARGE + (i + 1) * lb) - x, noire: false };
      i++;
    }
  }
  return { touches, min, max };
}

function el(parent, type, attrs = {}, texte) {
  const e = document.createElementNS(NS, type);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (texte !== undefined) e.textContent = texte;
  parent.appendChild(e);
  return e;
}
function toile(boite, label) {
  const w = boite.clientWidth, h = boite.clientHeight;
  boite.replaceChildren();
  const s = el(boite, 'svg', { class: 'dessin', width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': label });
  return { s, w, h };
}

/* Au clair de la lune : [midi, début en noires, durée, doigt] */
function suite(midis, durees, doigts, depart) {
  let t = depart;
  return midis.map((m, i) => { const n = [m, t, durees[i], doigts[i]]; t += durees[i]; return n; });
}
const DUREES = [1,1,1,1,2,2,1,1,1,1,4];
const A = [60,60,60,62,64,62,60,64,62,62,60], DA = [1,1,1,2,3,2,1,3,2,2,1];
const B = [62,62,62,62,57,57,62,60,59,57,55], DB = [2,2,2,2,1,1,4,3,2,1,1];
const DROITE = [...suite(A, DUREES, DA, 0), ...suite(A, DUREES, DA, 16), ...suite(B, DUREES, DB, 32), ...suite(A, DUREES, DA, 48)];
const GAUCHE = [0, 16, 32, 48].flatMap(t => [[48,t,4,5],[55,t+4,2,1],[55,t+6,2,1],[48,t+8,2,5],[55,t+10,2,1],[48,t+12,4,5]]);
// Instantané technique : le Sol de la main gauche est tenu depuis le temps 4.
const GAUCHE_JEU = [[48,0,4,5],[55,4,4,1],[48,8,2,5]];

const MAINTENANT = 4.2;

/* ---------- piste ---------- */
function note(s, geo, n, main, yLigne, ppb, maintenant, aides) {
  const [midi, debut, duree, doigt] = n;
  const t = geo.touches[midi];
  if (!t) return null;
  const bas = yLigne - (debut - maintenant) * ppb - 6;
  const h = duree * ppb - 12;
  const y = bas - h, x = t.x + 2, w = t.w - 4;
  if (bas < 0 || y > s.viewBox.baseVal.height) return null;
  el(s, 'rect', { class: `note ${main}`, x, y, width: w, height: h });
  if (aides) {
    const cx = x + w / 2;
    const rond = (rx, ry) => {
      el(s, 'circle', { class: `rond ${main}`, cx: rx, cy: ry, r: 11 });
      el(s, 'text', { class: `chiffre ${main}`, x: rx, y: ry }, doigt);
    };
    const haut = Math.max(y, 0), visible = bas - haut;
    if (visible >= 48) {
      el(s, 'text', { class: `dans ${main}`, x: cx, y: haut + 17 }, nom(midi));
      rond(cx, bas - 15);
    } else if (w >= 60 && visible >= 24) {
      el(s, 'text', { class: `dans ${main}`, x: cx - 14, y: haut + visible / 2 }, nom(midi));
      rond(cx + 18, haut + visible / 2);
    } else if (visible >= 18) {
      el(s, 'text', { class: `dans ${main}`, x: cx, y: haut + visible / 2 }, nom(midi));
    }
  }
  return { x, y, w, h };
}
function verdict(s, boite, main, type, texte, cote) {
  if (!boite) return;
  const { x, y, w, h } = boite;
  el(s, 'rect', { class: `anneau ${type} ${main}`, x: x - 4.5, y: y - 4.5, width: w + 9, height: h + 9 });
  const gauche = cote === 'gauche';
  const haut = Math.max(y, 0), bas = Math.min(y + h, s.viewBox.baseVal.height); // centre de la partie visible
  el(s, 'text', { class: `verdict ${type} ${gauche ? 'fin' : 'debut'}`, x: gauche ? x - 12 : x + w + 12, y: (haut + bas) / 2 }, texte);
}

function dessinerJeu(ecran) {
  const jeu = ecran.querySelector('.jeu');
  const guide = jeu.dataset.jeu === 'guide';
  const aides = jeu.querySelector('.aides').getAttribute('aria-pressed') === 'true';
  const piste = jeu.querySelector('.piste'), clav = jeu.querySelector('.clavier');
  if (!piste.clientWidth) return;
  const [min, max] = guide ? [60, 79] : petit.matches ? [48, 67] : [36, 96];
  const geo = geometrie(min, max, piste.clientWidth);
  const { s, w, h } = toile(piste, guide
    ? 'Notes qui descendent : Do, Do, Do déjà joués, puis Ré à jouer maintenant avec le doigt 2.'
    : 'Piste à deux mains, avec les verdicts des dernières notes jouées.');
  const maintenant = guide ? 3 : MAINTENANT;
  const passe = guide ? 1.1 : 2.3; // temps déjà joués, gardés visibles sous la ligne
  const ppb = h / (guide ? (petit.matches ? 4.2 : 5.5) : (petit.matches ? 7 : 9.5));
  const yLigne = Math.round(h - passe * ppb);
  for (let m = min; m <= max; m++) {
    if (m % 12 === 0 || m % 12 === 5) el(s, 'line', { class: 'grille', x1: geo.touches[m].x, x2: geo.touches[m].x, y1: 0, y2: h });
  }
  el(s, 'line', { class: 'ligne-jeu', x1: 0, x2: w, y1: yLigne, y2: yLigne });

  const boites = {};
  DROITE.forEach((n, i) => {
    if (n[1] > 15 || (guide && n[1] < 2)) return;
    boites['d' + i] = note(s, geo, n, 'd', yLigne, ppb, maintenant, aides);
  });
  if (guide) {
    verdict(s, boites.d2, 'd', 'juste', '✓ Oui !', 'droite');
  } else {
    const g = GAUCHE_JEU.map(n => note(s, geo, n, 'g', yLigne, ppb, maintenant, aides));
    verdict(s, g[0], 'g', 'juste', '✓ Juste', petit.matches ? 'droite' : 'gauche');
    verdict(s, g[1], 'g', 'retard', '→ +85 ms', 'gauche');
    verdict(s, boites.d2, 'd', 'manquee', '○ Manquée', 'gauche');
    verdict(s, boites.d3, 'd', 'avance', '← −85 ms', 'droite');
    verdict(s, boites.d4, 'd', 'juste', '✓ Juste', 'droite');
  }
  dessinerClavier(clav, geo, guide
    ? { aides, attendue: { 62: ['d', 2] } }
    : { aides, enfoncee: { 64: 'd', 55: 'g' }, fausse: 65 });
}

/* ---------- clavier ---------- */
function dessinerClavier(boite, geo, etat = {}) {
  const { s, h } = toile(boite, etat.fausse ? `Clavier : ${nomOctave(etat.fausse)} est une fausse note.` : 'Clavier de piano');
  const hb = h - 2, hn = Math.round(hb * .6);
  const liste = Object.keys(geo.touches).map(Number);
  for (const noires of [false, true]) {
    for (const m of liste) {
      const t = geo.touches[m];
      if (t.noire !== noires) continue;
      const haut = noires ? hn : hb;
      const main = etat.enfoncee && etat.enfoncee[m];
      el(s, 'rect', { class: (noires ? 'noire' : 'blanche') + (main ? ` enfoncee ${main}` : ''), x: t.x, y: 1, width: t.w, height: haut, rx: 3 });
      if (main && noires) el(s, 'rect', { class: 'filet', x: t.x + 2, y: 3, width: t.w - 4, height: haut - 4 });
      const cx = t.x + t.w / 2;
      const att = etat.attendue && etat.attendue[m];
      if (att) el(s, 'rect', { class: `attendue ${att[0]}`, x: t.x + 3, y: 4, width: t.w - 6, height: haut - 6, rx: 3 });
      if (etat.aides && !noires && t.w >= 26) el(s, 'text', { class: 'nom' + (main ? ' sur' : ''), x: cx, y: haut - 18 }, nom(m));
      if (att && etat.aides) {
        el(s, 'circle', { class: `note ${att[0]}`, cx, cy: haut - 46, r: 13 });
        el(s, 'text', { class: `dans ${att[0]}`, x: cx, y: haut - 46 }, att[1]);
      }
      if (etat.fausse === m) {
        el(s, 'rect', { class: 'faux', x: t.x + 2, y: 3, width: t.w - 4, height: haut - 4, rx: 3 });
        const cy = haut - (etat.aides ? 46 : 38);
        el(s, 'circle', { class: 'disque', cx, cy, r: 10 });
        el(s, 'text', { class: 'croix', x: cx, y: cy }, '✕');
        if (!etat.aides) el(s, 'text', { class: 'nom', x: cx, y: haut - 16 }, nomOctave(m));
      }
    }
  }
}

/* ---------- mini-carte ---------- */
function dessinerCarte(boite) {
  if (!boite.clientWidth) return;
  const { s, w, h } = toile(boite, 'Mini-carte : mesure 2 sur 16');
  el(s, 'rect', { class: 'carte-fond', width: w, height: h, rx: 3 });
  const px = w / 64;
  for (let t = 16; t < 64; t += 16) el(s, 'line', { class: 'grille', x1: t * px, x2: t * px, y1: 0, y2: h });
  for (const [liste, main] of [[DROITE, 'd'], [GAUCHE, 'g']]) {
    for (const [m, t, d] of liste) el(s, 'rect', { class: `carte-note ${main}`, x: t * px + 1, width: Math.max(d * px - 2, 1), y: 2 + (64 - m) / 16 * (h - 7), height: 3 });
  }
  el(s, 'line', { class: 'position', x1: MAINTENANT * px, x2: MAINTENANT * px, y1: 0, y2: h });
}

/* ---------- boucle ---------- */
function preparerBoucle() {
  const zone = document.querySelector('.mesures');
  const resume = document.getElementById('boucle-resume');
  let a = 5, b = 8, attenteFin = false;
  for (let i = 1; i <= 16; i++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-label', `Mesure ${i}`);
    const s = el(btn, 'svg', { viewBox: '0 0 40 20', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    const t0 = (i - 1) * 4;
    for (const [m, t, d] of DROITE) if (t >= t0 && t < t0 + 4) el(s, 'rect', { class: 'carte-note d', x: (t - t0) * 10 + 1, width: d * 10 - 2, y: (64 - m) * 1.6 + 1, height: 3 });
    btn.append(String(i));
    btn.onclick = () => {
      if (attenteFin) { b = Math.max(a, i); a = Math.min(a, i); } else { a = b = i; }
      attenteFin = !attenteFin;
      maj();
    };
    zone.appendChild(btn);
  }
  const maj = () => {
    [...zone.children].forEach((btn, i) => btn.setAttribute('aria-pressed', i + 1 >= a && i + 1 <= b));
    resume.textContent = a === b ? `Mesure ${a}` : `Mesures ${a} à ${b}`;
  };
  maj();
  const r = document.getElementById('tempo'), out = document.getElementById('tempo-val');
  const majT = () => { out.textContent = `${r.value} %`; r.setAttribute('aria-valuetext', `${r.value} %`); };
  r.oninput = majT;
  r.closest('.curseur').querySelectorAll('[data-pas]').forEach(btn => btn.onclick = () => { r.value = +r.value + +btn.dataset.pas; majT(); });
}

/* ---------- planche des composants ---------- */
const ic = n => `<svg class="ic" aria-hidden="true"><use href="#i-${n}"/></svg>`;
function planche(theme) {
  const p = theme === 'ebene' ? 'e' : 'i';
  const v = theme === 'ebene'
    ? ['✓ Juste', '← −85 ms', '→ +85 ms', '✕ Fa3', '○ Manquée']
    : ['✓ Oui !', '← Un peu tôt', '→ Un peu tard', '✕ Essaie encore', '○'];
  const ligne = (nomB, cl) => `<div class="ligne"><button type="button" class="btn ${cl}">${nomB}</button><button type="button" class="btn ${cl} is-focus">Focus</button><button type="button" class="btn ${cl}" disabled>Inactif</button><button type="button" class="btn ${cl}" aria-busy="true">${ic('charge')}Envoi</button></div>`;
  const etoiles = n => `<div class="etoiles" role="img" aria-label="${n} étoiles sur 3">${[0,1,2].map(i => `<svg class="ic ${i < n ? 'gagnee' : 'vide'}" aria-hidden="true"><use href="#i-etoile"/></svg>`).join('')}</div>`;
  return `<div data-theme="${theme}">
<h2>Thème ${theme === 'ebene' ? 'Ébène' : 'Ivoire'}</h2>
<section><h3>Boutons</h3><div class="ligne" style="row-gap:var(--esp-3)">${ligne('Principal','principal')}${ligne('Secondaire','secondaire')}${ligne('Discret','discret')}${ligne('Supprimer','danger')}</div></section>
<section><h3>Aides</h3><div class="ligne"><button type="button" class="btn aides" aria-pressed="true">${ic('oeil')}Aides</button><button type="button" class="btn aides" aria-pressed="false">${ic('oeil')}Aides</button></div></section>
<section><h3>Onglets</h3><div class="onglets" role="tablist" aria-label="Onglets d’exemple">${['Leçons','Morceaux','Progrès'].map((t,i) => `<button type="button" role="tab" id="${p}-t${i}" aria-controls="${p}-panneau" aria-selected="${!i}" tabindex="${i ? -1 : 0}">${t}</button>`).join('')}</div><p role="tabpanel" id="${p}-panneau" aria-labelledby="${p}-t0">Contenu : Leçons</p></section>
<section><fieldset class="segment"><legend>Choix segmenté</legend><div>${['Droite','Gauche','Les deux'].map((t,i) => `<label><input type="radio" name="${p}-main"${i ? '' : ' checked'}><span>${t}</span></label>`).join('')}</div></fieldset></section>
<section><h3 id="${p}-vol">Curseur</h3><div class="curseur"><button type="button" class="btn icone" data-pas="-5" aria-label="Diminuer">−</button><input type="range" min="0" max="100" step="5" value="60" aria-labelledby="${p}-vol"><button type="button" class="btn icone" data-pas="5" aria-label="Augmenter">+</button></div></section>
<section><h3>Interrupteur</h3><div class="ligne"><button type="button" role="switch" class="inter" aria-checked="true" aria-label="Touches lumineuses"><i></i></button><button type="button" role="switch" class="inter" aria-checked="false" aria-label="Métronome"><i></i></button><button type="button" role="switch" class="inter" aria-checked="false" aria-label="Indisponible" disabled><i></i></button></div></section>
<section><h3>Champ</h3><div class="ligne" style="align-items:flex-start"><div class="champ"><label for="${p}-c1">Nom du morceau</label><input id="${p}-c1" value="Au clair de la lune"></div><div class="champ"><label for="${p}-c2">Tempo en bpm</label><input id="${p}-c2" inputmode="numeric" value="400" aria-invalid="true" aria-describedby="${p}-err"><span class="erreur" id="${p}-err">Choisis un nombre entre 20 et 240.</span></div></div></section>
<section><h3>Verdicts</h3><div class="ligne">${['juste','decalee','decalee','fausse','fausse'].map((c,i) => `<span class="puce ${c}">${v[i]}</span>`).join('')}</div></section>
<section><h3>États de touche</h3><div class="etats">${['Repos','Attendue','Enfoncée D','Enfoncée G','Noire','Fausse'].map(t => `<figure><div class="touche-ex" style="width:var(--cible);height:calc(var(--cible) * 2)" data-etat="${t}"></div><figcaption>${t}</figcaption></figure>`).join('')}</div></section>
<section><h3>Étoiles</h3><div class="ligne">${etoiles(0)}${etoiles(2)}</div></section>
<section><h3>Message</h3><p class="message" role="status">${ic('info')}Morceau enregistré.</p><p class="message err" style="margin-top:var(--esp-2)">${ic('alerte')}Casio débranché. Rebranche le câble pour continuer.</p></section>
<section class="vide-etat"><h3>État vide</h3><p>Aucun morceau importé pour le moment.</p><button type="button" class="btn secondaire">Importer un morceau</button></section>
</div>`;
}
function dessinerTouches() {
  document.querySelectorAll('.touche-ex').forEach(b => {
    if (!b.clientWidth) return;
    const e = b.dataset.etat, m = e === 'Noire' ? 61 : 60;
    const geo = { touches: { [m]: { x: 2, w: b.clientWidth - 4, noire: e === 'Noire' } } };
    const etat = e === 'Attendue' ? { attendue: { 60: ['d', 1] }, aides: true }
      : e === 'Enfoncée D' ? { enfoncee: { 60: 'd' } }
      : e === 'Enfoncée G' ? { enfoncee: { 60: 'g' } }
      : e === 'Noire' ? { enfoncee: { 61: 'd' } }
      : e === 'Fausse' ? { fausse: 60 } : {};
    dessinerClavier(b, geo, etat);
  });
}

/* ---------- navigation et commandes ---------- */
function dessiner() {
  const ecran = document.querySelector('.ecran:not([hidden])');
  if (ecran.querySelector('.jeu')) dessinerJeu(ecran);
  ecran.querySelectorAll('[data-carte]').forEach(dessinerCarte);
  const o = ecran.querySelector('[data-clavier="oreille"]');
  if (o && o.clientWidth) {
    const aides = ecran.querySelector('.aides').getAttribute('aria-pressed') === 'true';
    dessinerClavier(o, geometrie(60, 72, o.clientWidth), { aides });
  }
  if (ecran.id === 'composants') dessinerTouches();
}
function afficher() {
  const ecrans = [...document.querySelectorAll('.ecran')];
  const cible = ecrans.find(e => e.id === location.hash.slice(1)) || ecrans[0];
  ecrans.forEach(e => { e.hidden = e !== cible; });
  document.querySelectorAll('.barre a').forEach(a => {
    if (a.hash === '#' + cible.id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  dessiner();
}

document.documentElement.classList.toggle('nu', new URLSearchParams(location.search).has('nu'));
document.querySelector('.planche').innerHTML = planche('ebene') + planche('ivoire');
preparerBoucle();
document.querySelectorAll('.planche [data-pas]').forEach(btn => btn.onclick = () => {
  const r = btn.parentElement.querySelector('input'); r.value = +r.value + +btn.dataset.pas;
});

document.addEventListener('click', ev => {
  const aides = ev.target.closest('.aides');
  if (aides) { aides.setAttribute('aria-pressed', aides.getAttribute('aria-pressed') !== 'true'); dessiner(); return; }
  const inter = ev.target.closest('[role="switch"]');
  if (inter) { inter.setAttribute('aria-checked', inter.getAttribute('aria-checked') !== 'true'); return; }
  const onglet = ev.target.closest('[role="tab"]');
  if (onglet) choisirOnglet(onglet);
});
function choisirOnglet(o) {
  o.parentElement.querySelectorAll('[role="tab"]').forEach(t => { t.setAttribute('aria-selected', t === o); t.tabIndex = t === o ? 0 : -1; });
  const panneau = document.getElementById(o.getAttribute('aria-controls'));
  panneau.setAttribute('aria-labelledby', o.id);
  panneau.textContent = `Contenu : ${o.textContent}`;
}
document.addEventListener('keydown', ev => {
  const o = ev.target.closest('[role="tab"]');
  const sens = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
  if (!o || !sens) return;
  const tous = [...o.parentElement.children];
  const suivant = tous[(tous.indexOf(o) + sens + tous.length) % tous.length];
  choisirOnglet(suivant); suivant.focus(); ev.preventDefault();
});

addEventListener('hashchange', afficher);
let attente;
addEventListener('resize', () => { cancelAnimationFrame(attente); attente = requestAnimationFrame(dessiner); });
afficher();
document.fonts.ready.then(dessiner);
