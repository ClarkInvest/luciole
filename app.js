import {
  nomNote, decoderMidi, instantMessage, instantAudio, creerSuiviHorloge, verifierPremiereTouche,
  creerSuiviTouches, estimerLatence, ecartAuTemps, creerComparaison,
} from './moteur.js';

const $ = id => document.getElementById(id);
const dire = (id, texte, classe = '') => { $(id).textContent = texte; $(id).className = `etat ${classe}`; };
const signe = ms => { const n = Math.round(ms); return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)} ms`; };

const REGLAGES = { tolerance_ms: 50, fenetre_ms: 200 };

// « Au clair de la lune » (domaine public), avec un accord final : [midi ou accord, temps, doigt]
const PHRASE = [[60, 1, 1], [60, 1, 1], [60, 1, 1], [62, 1, 2], [64, 2, 3], [62, 2, 2],
  [60, 1, 1], [64, 1, 3], [62, 1, 2], [62, 1, 2]];
const MELODIE = [...PHRASE, [60, 4, 1], ...PHRASE, [[60, 64, 67], 4, [1, 3, 5]]];

let acces = null, audio = null, exercice = null;
let suivi = creerSuiviTouches();
let decalage = 0, premiere = null, attendPremiere = false, latence = 0, calibration = null, testAccords = null;
let coupures = 0, attendReprise = false, reprises = 0;
const ports = new Set(), delais = [], passages = [], journal = [];
let horlogeAudio = 'non testée';

// ---------- Journal et rapport ----------
function noter(texte) {
  journal.push(texte);
  if (journal.length > 200) journal.shift();
  $('journal').textContent = journal.slice(-60).reverse().join('\n');
}

function ecrireRapport() {
  const delai = estimerLatence(delais);
  const a = testAccords;
  $('rapport').value = [
    'RAPPORT DU PROTOTYPE MIDI',
    `Navigateur : ${navigator.userAgent}`,
    `Clavier : ${[...ports].join(', ') || 'jamais connecté'}`,
    `Délai de traitement : ${delai ? `${delai.latence_ms.toFixed(1)} ms (médiane, ${delais.length} messages)` : 'aucun message'}`,
    '',
    `Première touche : ${premiere === null ? 'non testée' : `${premiere} (${verifierPremiereTouche(premiere).etat})`}`,
    `Touches reçues : ${suivi.vues} / 61${suivi.vues ? ` ; manquantes : ${suivi.manquantes.map(nomNote).join(' ') || 'aucune'}` : ''}`,
    `Hors étendue : ${suivi.horsEtendue.join(' ') || 'aucune'} ; messages incohérents : ${suivi.anomalies} ; encore enfoncées : ${suivi.enfoncees.map(nomNote).join(' ') || 'aucune'}`,
    `Accords : ${a ? `${a.accords.complets} complets, ${a.accords.incomplets} incomplets` : 'non testés'}`,
    `Décalage du son : ${calibration ? `${signe(calibration.latence_ms)}, dispersion ${calibration.dispersion_ms.toFixed(0)} ms, ${calibration.frappes} frappes [${calibration.detail}]` : 'non testé'}`,
    `Horloge audio : ${horlogeAudio}`,
    `Touches allumées : ${$('reponse-lumieres').value}`,
    `Débranchements : ${coupures} ; reprises : ${reprises}`,
    '',
    ...(passages.length ? passages : ['Aucun passage joué']),
  ].join('\n');
}

// ---------- Clavier ----------
/** Jouer du piano ne compte pas comme toucher l'écran : on empêche la mise en veille. */
const garderEcranAllume = () => {
  if (acces && document.visibilityState === 'visible') navigator.wakeLock?.request('screen').catch(() => {});
};
document.addEventListener('visibilitychange', garderEcranAllume);

function brancher() {
  const entrees = [...acces.inputs.values()].filter(p => p.state === 'connected');
  for (const p of entrees) { p.onmidimessage = recevoir; ports.add(p.name || 'clavier sans nom'); }
  if (entrees.length) {
    dire('etat-clavier', `Connecté : ${entrees.map(p => p.name || 'clavier').join(', ')}`, 'bon');
    dire('msg-connexion', 'Joue une note : son nom doit apparaître en haut.', 'bon');
    $('suite').hidden = false;
  } else {
    dire('etat-clavier', 'Clavier non connecté', 'mauvais');
    dire('msg-connexion', 'Autorisation accordée, mais aucun clavier visible. Vérifie le câble USB-C et que le Casio est allumé : la page le détectera seule.', 'moyen');
  }
  return entrees.length;
}

async function connecter() {
  if (!window.isSecureContext) return dire('msg-connexion', 'Cette adresse n\'est pas sécurisée (HTTPS) : le navigateur bloque le MIDI.', 'mauvais');
  if (!navigator.requestMIDIAccess) return dire('msg-connexion', 'Ce navigateur ne gère pas le MIDI. Ouvre cette page dans Chrome.', 'mauvais');
  try {
    acces = await navigator.requestMIDIAccess();
  } catch (e) {
    noter(`Accès refusé : ${e.name}`);
    return dire('msg-connexion', 'Accès refusé. Dans Chrome, touche l\'icône à gauche de l\'adresse, puis Autorisations, et autorise les appareils MIDI.', 'mauvais');
  }
  garderEcranAllume();
  let present = brancher() > 0;
  acces.onstatechange = () => {
    const maintenant = brancher() > 0;
    if (present && !maintenant) {
      coupures++; attendReprise = true;
      suivi.toutRelacher(); testAccords?.toutRelacher();
      arreter('Clavier débranché : passage arrêté.');
      dire('msg-rebranchement', 'Clavier débranché. Rebranche-le et joue une note.', 'moyen');
      noter('Clavier débranché');
    }
    present = maintenant;
    ecrireRapport();
  };
  ecrireRapport();
}

function recevoir(evenement) {
  const maintenant = performance.now();
  const m = decoderMidi(evenement.data);
  if (!m) return;
  const instant = instantMessage(evenement.timeStamp, maintenant);
  if (delais.length < 2000) delais.push(maintenant - instant);

  if (attendReprise) {
    attendReprise = false; reprises++;
    dire('msg-rebranchement', 'Le clavier a repris sans recharger la page.', 'bon');
  }

  // L'étape 2 travaille sur les numéros bruts pour le contrôle de la première touche.
  if (m.type === 'enfoncee' && attendPremiere) controlerPremiere(m.midi);
  const midi = m.midi + decalage;
  const geste = m.type === 'enfoncee' ? 'enfoncer' : 'relacher';
  suivi[geste](midi);
  if (testAccords?.actif) testAccords[geste](midi);
  noter(`${geste === 'enfoncer' ? '▼' : '△'} ${nomNote(midi)} (${m.midi})  force ${m.force}  canal ${m.canal}`);

  if (m.type === 'enfoncee') {
    $('derniere').textContent = `Dernière note : ${nomNote(midi)}`;
    exercice?.jouer?.(midi, instant);
  }
  afficherTouches(); afficherAccords(); ecrireRapport();
}

// ---------- Étape 2 : touches ----------
function demarrerTouches() {
  suivi = creerSuiviTouches();
  premiere = null; decalage = 0; attendPremiere = true;
  $('touches').textContent = 'Recommencer';
  afficherTouches(); ecrireRapport();
}

function controlerPremiere(midi) {
  attendPremiere = false;
  premiere = midi;
  const v = verifierPremiereTouche(midi);
  decalage = v.decalage;
}

function afficherTouches() {
  if (attendPremiere) { $('manquantes').textContent = ''; return dire('msg-touches', 'Appuie sur la touche la plus à gauche.'); }
  if (premiere === null) return dire('msg-touches', '');
  const etat = premiere === null ? '' : verifierPremiereTouche(premiere).etat;
  const alerte = etat === 'inattendue'
    ? ` La première touche a donné ${premiere} au lieu de 36 : soit ce n'était pas la plus à gauche, soit TRANSPOSE n'est pas à 0 sur le Casio.`
    : etat === 'octave' ? ` Le clavier est décalé d'une octave : c'est corrigé.` : '';
  const fini = suivi.manquantes.length === 0;
  dire('msg-touches', `Touches reçues : ${suivi.vues} sur 61.${alerte}`, alerte && etat === 'inattendue' ? 'moyen' : fini ? 'bon' : '');
  $('manquantes').textContent = fini ? 'Toutes les touches sont reçues.' : suivi.vues > 30 ? `Restent : ${suivi.manquantes.map(nomNote).join(', ')}` : '';
}

// ---------- Étape 3 : accords ----------
function demarrerAccords() {
  testAccords = Object.assign(Object.create(creerSuiviTouches()), { actif: true });
  $('accords').textContent = 'Recommencer';
  afficherAccords();
}
function afficherAccords() {
  if (!testAccords) return;
  const { complets, incomplets } = testAccords.accords;
  if (complets + incomplets >= 20) testAccords.actif = false;
  dire('msg-accords', `${complets} accords complets, ${incomplets} incomplets, sur 20.`, testAccords.actif ? '' : incomplets ? 'moyen' : 'bon');
}

// ---------- Son et métronome ----------
/** Programme les clics et suit le rapport entre l'horloge du son et celle du clavier. */
async function metronome(bpm, temps, surTemps) {
  audio ??= new AudioContext({ latencyHint: 'interactive' });
  await audio.resume();
  const periode = 60 / bpm, depart = audio.currentTime + 0.3;
  const sortie = new GainNode(audio, { gain: 0.6 });
  sortie.connect(audio.destination);
  for (let i = 0; i < temps; i++) {
    const quand = depart + i * periode;
    const osc = new OscillatorNode(audio, { frequency: i % 4 ? 900 : 1400 });
    const env = new GainNode(audio, { gain: 0 });
    env.gain.setValueAtTime(1, quand);
    env.gain.exponentialRampToValueAtTime(0.001, quand + 0.05);
    osc.connect(env).connect(sortie);
    osc.start(quand); osc.stop(quand + 0.06);
  }
  const horloge = creerSuiviHorloge();
  let dernier = -1, actif = true;
  const boucle = () => {
    if (!actif) return;
    const horodatage = audio.getOutputTimestamp?.();
    const secours = {
      contextTime: audio.currentTime,
      performanceTime: performance.now() + (audio.outputLatency || audio.baseLatency || 0) * 1000,
    };
    // Les premières valeurs, avant que le son soit lancé, ne veulent rien dire.
    if (audio.currentTime > depart + 0.3) {
      horloge.ajouter(instantAudio(0, horodatage, secours));
      horlogeAudio = `${horodatage?.performanceTime > 0 ? 'directe' : 'de secours'}, écart avec l'estimation ${signe(instantAudio(0, horodatage, secours) - instantAudio(0, null, secours))}, ratés du son au dernier passage : ${horloge.sauts}`;
    }
    const ecoule = (audio.currentTime - depart) * 1000;
    const n = Math.floor(ecoule / (periode * 1000));
    if (n !== dernier && n >= 0 && n < temps) { dernier = n; surTemps(n); }
    if (horloge.valeur !== null) exercice?.avancer?.(relatif(performance.now()));
    requestAnimationFrame(boucle);
  };
  /** Heure d'un message, en ms depuis le premier clic. */
  const relatif = instant => instant - horloge.valeur - depart * 1000;
  requestAnimationFrame(boucle);
  return {
    periode_ms: periode * 1000,
    relatif: instant => (horloge.valeur === null ? null : relatif(instant)),
    arreter() { actif = false; sortie.disconnect(); },
  };
}

const BOUTONS = ['calibrer', 'attente', 'reel', 'lumieres', 'tempo'];
function occuper(oui) {
  BOUTONS.forEach(b => { $(b).disabled = oui; });
  $('arreter').hidden = !oui;
}
function arreter(message) {
  if (!exercice) return;
  exercice.metronome?.arreter();
  const zone = exercice.zone;
  exercice = null;
  occuper(false);
  $('temps-jeu').textContent = $('temps-calib').textContent = '';
  if (message) dire(zone, message, 'moyen');
}

// ---------- Étape 4 : décalage du son ----------
async function calibrer() {
  occuper(true);
  dire('msg-calib', 'Écoute…');
  const ecarts = [];
  const moi = exercice = { zone: 'msg-calib' };
  const m = await metronome(80, 17, n => {
    $('temps-calib').textContent = n < 4 ? n + 1 : n < 16 ? `${n - 3} / 12` : '';
    if (n === 4) dire('msg-calib', 'À toi : une touche sur chaque clic.');
    if (n === 16) finir();
  });
  if (exercice !== moi) return m.arreter();
  moi.metronome = m;
  moi.jouer = (_, instant) => {
    const t = m.relatif(instant);
    if (t !== null && t > 3.5 * m.periode_ms) ecarts.push(ecartAuTemps(t, 0, m.periode_ms));
  };
  function finir() {
    arreter();
    const r = estimerLatence(ecarts);
    if (ecarts.length < 8) return dire('msg-calib', `Seulement ${ecarts.length} frappes reçues : recommence.`, 'moyen');
    calibration = { ...r, frappes: ecarts.length, detail: ecarts.map(e => Math.round(e)).join(' ') };
    const stable = r.dispersion_ms <= 25;
    if (stable) latence = r.latence_ms;
    dire('msg-calib', stable
      ? `Décalage habituel : ${signe(r.latence_ms)}, régulier à ${r.dispersion_ms.toFixed(0)} ms près. Il est maintenant corrigé.`
      : `Frappes trop irrégulières (${r.dispersion_ms.toFixed(0)} ms) : décalage non corrigé, recommence.`, stable ? 'bon' : 'moyen');
    ecrireRapport();
  }
}

// ---------- Étape 5 : mélodie ----------
function partition(bpm) {
  const temps_ms = 60000 / bpm, notes = [];
  let t = 4; // une mesure de décompte
  for (const [hauteurs, duree, doigts] of MELODIE) {
    [hauteurs].flat().forEach((midi, i) => notes.push({ id: notes.length, midi, doigt: [doigts].flat()[i], debut_ms: t * temps_ms }));
    t += duree;
  }
  return { notes, temps: t };
}

function dessiner(notes) {
  $('notes').replaceChildren(...notes.map(n => {
    const e = document.createElement('div'), d = document.createElement('small');
    e.className = 'note'; e.id = `n${n.id}`;
    e.append(nomNote(n.midi).replace(/\d+$/, ''), d);
    d.textContent = n.doigt;
    return e;
  }));
}
function marquer(id, verdict, texte) {
  const e = $(`n${id}`);
  e.classList.remove('courante'); e.classList.add(verdict);
  e.querySelector('small').textContent = texte;
}
function pointer(ids) {
  document.querySelectorAll('.note.courante').forEach(e => e.classList.remove('courante'));
  ids.forEach(id => $(`n${id}`).classList.add('courante'));
}

async function jouerMelodie(mode) {
  const bpm = Number($('tempo').value);
  const { notes, temps } = partition(bpm);
  const comparaison = creerComparaison({ notes, mode, ...REGLAGES, latence_ms: latence });
  const lignes = [];
  occuper(true); dessiner(notes);
  dire('msg-jeu', mode === 'attente' ? 'Joue la note encadrée.' : 'Une mesure de décompte, puis à toi.');
  const moi = exercice = { zone: 'msg-jeu' };

  const juger = (midi, t) => {
    const r = comparaison.jouer(midi, t);
    if (r.verdict === 'fausse') {
      lignes.push(`  ✕ ${nomNote(midi)} en trop${mode === 'attente' ? '' : ` à ${(t / 1000).toFixed(2)} s`}`);
      dire('msg-jeu', `✕ ${nomNote(midi)} : ce n'est pas la note attendue.`, 'mauvais');
    } else {
      const ecart = r.ecart_ms === null ? '' : signe(r.ecart_ms);
      const symbole = r.verdict === 'parfaite' ? '✓' : r.ecart_ms < 0 ? '←' : '→';
      marquer(r.id, r.verdict, `${symbole} ${ecart}`);
      lignes.push(`  ${symbole} ${nomNote(midi)} ${ecart}`);
      dire('msg-jeu', r.verdict === 'parfaite' ? '✓ Juste' : `${symbole} Juste, mais ${r.ecart_ms < 0 ? 'en avance' : 'en retard'} (${ecart})`, r.verdict === 'parfaite' ? 'bon' : 'moyen');
    }
    if (mode === 'attente') pointer(comparaison.attendues);
    if (comparaison.terminee) finir();
  };
  function finir() {
    if (exercice !== moi) return;
    arreter();
    const b = comparaison.bilan();
    const texte = `Justesse ${b.justesse} %${b.rythme === null ? '' : `, Rythme ${b.rythme} %`} : ${b.parfaites} ${mode === 'attente' ? 'justes' : 'parfaites'}${mode === 'attente' ? '' : `, ${b.decalees} décalées, ${b.manquees} manquées`}, ${b.fausses} en trop.`;
    dire('msg-jeu', texte, b.justesse > 90 ? 'bon' : 'moyen');
    passages.push(`PASSAGE ${passages.length + 1} ${mode === 'attente' ? '(attendre la bonne note)' : `(métronome ${bpm}, correction ${signe(latence)})`}`, `  ${texte}`, ...lignes);
    ecrireRapport();
  }

  if (mode === 'attente') { moi.jouer = midi => juger(midi, 0); pointer(comparaison.attendues); return; }

  const m = await metronome(bpm, temps, n => {
    $('temps-jeu').textContent = n < 4 ? 4 - n : '';
    const debut = n * 60000 / bpm;
    const ids = notes.filter(x => Math.abs(x.debut_ms - debut) < 1).map(x => x.id);
    if (ids.length) pointer(ids);
  });
  if (exercice !== moi) return m.arreter();
  moi.metronome = m;
  moi.jouer = (midi, instant) => {
    const t = m.relatif(instant);
    if (t !== null && t > notes[0].debut_ms - 500) juger(midi, t);
  };
  // 100 ms de marge pour les messages encore en route.
  moi.avancer = t => {
    for (const id of comparaison.avancer(t - 100)) {
      marquer(id, 'manquee', '○');
      lignes.push(`  ○ ${nomNote(notes[id].midi)} manquée`);
    }
    if (comparaison.terminee) finir();
  };
}

// ---------- Étape 6 : touches lumineuses ----------
function envoyerLumieres() {
  const sorties = [...acces.outputs.values()].filter(p => p.state === 'connected');
  if (!sorties.length) return dire('msg-lumieres', 'Aucune sortie MIDI : la fiche noire est-elle branchée sur MIDI IN ?', 'moyen');
  const t = performance.now() + 200;
  [60, 62, 64, 65].forEach((midi, canal) => sorties.forEach(s => {
    s.send([0x90 | canal, midi, 90], t + canal * 1000);
    s.send([0x90 | canal, midi, 0], t + canal * 1000 + 800);
  }));
  dire('msg-lumieres', 'Envoyé : Do (canal 1), Ré (2), Mi (3), Fa (4).');
}

// ---------- Commandes ----------
$('connecter').onclick = connecter;
$('touches').onclick = demarrerTouches;
$('accords').onclick = demarrerAccords;
$('calibrer').onclick = calibrer;
$('attente').onclick = () => jouerMelodie('attente');
$('reel').onclick = () => jouerMelodie('temps_reel');
$('arreter').onclick = () => arreter('Passage arrêté.');
$('lumieres').onclick = envoyerLumieres;
$('reponse-lumieres').onchange = ecrireRapport;
$('copier').onclick = async () => {
  ecrireRapport();
  try { await navigator.clipboard.writeText($('rapport').value); $('msg-copie').textContent = 'Copié.'; }
  catch { $('rapport').select(); $('msg-copie').textContent = 'Copie bloquée : le texte est sélectionné, copie-le à la main.'; }
};
dessiner(partition(80).notes);
afficherTouches();
ecrireRapport();
