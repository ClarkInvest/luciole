import * as M from '../moteur.js';

const lignes = [];
let echecs = 0;
const egal = (recu, attendu) => {
  const texte = v => JSON.stringify(v, (_, x) => x === undefined ? 'INDÉFINI' : x);
  const [r, a] = [texte(recu), texte(attendu)];
  if (r !== a) throw new Error(`attendu ${a}, reçu ${r}`);
};
const test = (nom, fn) => {
  try { fn(); lignes.push(`ok     ${nom}`); }
  catch (e) { echecs++; lignes.push(`ÉCHEC  ${nom} : ${e.message}`); }
};

// Notes et messages MIDI
test('60 s\'appelle Do3', () => egal(M.nomNote(60), 'Do3'));
test('les 61 touches vont de Do1 à Do6', () => egal([M.nomNote(36), M.nomNote(96)], ['Do1', 'Do6']));
test('les altérations sont nommées', () => egal(M.nomNote(66), 'Fa♯3'));
test('une touche enfoncée est décodée', () =>
  egal(M.decoderMidi([0x90, 60, 100]), { type: 'enfoncee', midi: 60, force: 100, canal: 1 }));
test('une force de 0 veut dire relâchée (cas du LK-110)', () =>
  egal(M.decoderMidi([0x90, 60, 0]), { type: 'relachee', midi: 60, force: 0, canal: 1 }));
test('un vrai message de relâchement est décodé', () =>
  egal(M.decoderMidi([0x83, 60, 64]), { type: 'relachee', midi: 60, force: 64, canal: 4 }));
test('changement de son, horloge et message vide sont ignorés', () =>
  egal([M.decoderMidi([0xc0, 5]), M.decoderMidi([0xf8]), M.decoderMidi([])], [null, null, null]));

// Horloges
test('l\'heure du message est gardée quand elle est plausible', () => egal(M.instantMessage(1000, 1008), 1000));
test('une heure absente, future ou trop ancienne est remplacée', () =>
  egal([M.instantMessage(0, 5000), M.instantMessage(9000, 5000), M.instantMessage(100, 5000)], [5000, 5000, 5000]));
test('un instant audio est converti dans l\'horloge des messages', () =>
  egal(M.instantAudio(2.5, { contextTime: 2, performanceTime: 10000 }, { contextTime: 2.1, performanceTime: 1 }), 10500));
test('sans horodatage audio, l\'estimation de secours est utilisée', () =>
  egal(M.instantAudio(2.5, { contextTime: 0, performanceTime: 0 }, { contextTime: 2, performanceTime: 7000 }), 7500));

// Suivi de l'horloge audio
const horloge = (...v) => { const h = M.creerSuiviHorloge(); v.flat().forEach(x => h.ajouter(x)); return h; };
const fois = (n, x) => Array(n).fill(x);
test('pas de valeur avant 5 mesures', () => egal([horloge(fois(4, 100)).valeur, horloge(fois(5, 100)).valeur], [null, 100]));
test('une mesure aberrante isolée est ignorée', () => egal(horloge(fois(10, 100), 900, fois(3, 100)).valeur, 100));
test('un raté du son de 20 ms est suivi et compté', () => {
  const h = horloge(fois(30, 100), fois(15, 120));
  egal([h.valeur, h.sauts], [120, 1]);
});
test('une variation de 1 ms n\'est pas comptée comme un raté', () =>
  egal(horloge(fois(30, 100), fois(15, 101)).sauts, 0));

// Première touche du clavier
test('36 reçu : rien à corriger', () => egal(M.verifierPremiereTouche(36), { etat: 'ok', decalage: 0 }));
test('48 reçu : octave corrigée', () => egal(M.verifierPremiereTouche(48), { etat: 'octave', decalage: -12 }));
test('24 reçu : octave corrigée', () => egal(M.verifierPremiereTouche(24), { etat: 'octave', decalage: 12 }));
test('38 reçu : signalé, sans correction silencieuse', () =>
  egal(M.verifierPremiereTouche(38), { etat: 'inattendue', decalage: 0 }));

test('60 reçu : un Do central n\'est pas pris pour la touche la plus à gauche', () =>
  egal(M.verifierPremiereTouche(60), { etat: 'inattendue', decalage: 0 }));

// Suivi des touches
test('les touches jamais reçues sont listées', () => {
  const s = M.creerSuiviTouches(36, 38);
  s.enfoncer(36); s.relacher(36); s.enfoncer(38); s.relacher(38);
  egal([s.vues, s.manquantes], [2, [37]]);
});
test('une touche hors étendue ne compte pas parmi les 61', () => {
  const s = M.creerSuiviTouches(36, 38);
  s.enfoncer(50);
  egal([s.vues, s.horsEtendue], [0, [50]]);
});
test('une touche réenfoncée sans relâchement est une anomalie', () => {
  const s = M.creerSuiviTouches(36, 96);
  s.enfoncer(60); s.enfoncer(60);
  egal(s.anomalies, 1);
});
test('un accord de 4 notes complet est compté au relâchement', () => {
  const s = M.creerSuiviTouches(36, 96);
  [60, 64, 67, 72].forEach(n => s.enfoncer(n));
  egal(s.accords, { complets: 0, incomplets: 0 });
  [60, 64, 67, 72].forEach(n => s.relacher(n));
  egal(s.accords, { complets: 1, incomplets: 0 });
});
test('un accord de 3 notes est incomplet, une note seule est ignorée', () => {
  const s = M.creerSuiviTouches(36, 96);
  [60, 64, 67].forEach(n => s.enfoncer(n)); [60, 64, 67].forEach(n => s.relacher(n));
  s.enfoncer(60); s.relacher(60);
  egal(s.accords, { complets: 0, incomplets: 1 });
});
test('au débranchement, plus aucune touche ne reste enfoncée', () => {
  const s = M.creerSuiviTouches(36, 96);
  s.enfoncer(60); s.toutRelacher();
  egal([s.enfoncees, s.accords], [[], { complets: 0, incomplets: 0 }]);
});

// Calibration
test('l\'écart au temps le plus proche est signé', () =>
  egal([M.ecartAuTemps(1040, 1000, 750), M.ecartAuTemps(1720, 1000, 750)], [40, -30]));
test('la latence est la médiane, insensible à une frappe ratée', () =>
  egal(M.estimerLatence([40, 42, 38, 41, 300]), { latence_ms: 41, dispersion_ms: 1 }));
test('sans frappe, pas de latence', () => egal(M.estimerLatence([]), null));

// Comparaison en temps réel
const notes = [
  { id: 'a', midi: 60, debut_ms: 1000 },
  { id: 'b', midi: 62, debut_ms: 2000 },
];
const reel = (n = notes, o = {}) =>
  M.creerComparaison({ notes: n, mode: 'temps_reel', tolerance_ms: 50, fenetre_ms: 200, latence_ms: 0, ...o });

test('à 30 ms près : parfaite', () => egal(reel().jouer(60, 1030), { verdict: 'parfaite', id: 'a', ecart_ms: 30 }));
test('limite de tolérance incluse', () => egal(reel().jouer(60, 1050).verdict, 'parfaite'));
test('en avance de 85 ms : décalée', () => egal(reel().jouer(60, 915), { verdict: 'decalee', id: 'a', ecart_ms: -85 }));
test('mauvaise hauteur : fausse', () => egal(reel().jouer(61, 1000), { verdict: 'fausse', id: null, ecart_ms: null }));
test('hors fenêtre : fausse', () => egal(reel().jouer(60, 1201).verdict, 'fausse'));
test('la même note attendue ne sert qu\'une fois', () => {
  const c = reel(); c.jouer(60, 1000);
  egal(c.jouer(60, 1020).verdict, 'fausse');
});
test('la latence est retirée', () => egal(reel(notes, { latence_ms: 40 }).jouer(60, 1040).ecart_ms, 0));
test('notes répétées : la frappe va à la plus proche, sans déborder', () => {
  const c = reel([{ id: 'a', midi: 60, debut_ms: 1000 }, { id: 'b', midi: 60, debut_ms: 1200 }]);
  egal([c.jouer(60, 1090).id, c.jouer(60, 1110).id], ['a', 'b']);
});
test('note oubliée : manquée une fois la fenêtre passée, pas avant', () => {
  const c = reel();
  egal([c.avancer(1200), c.avancer(1201), c.avancer(1300)], [[], ['a'], []]);
});
test('une note manquée ne peut plus être jouée', () => {
  const c = reel(); c.avancer(1300);
  egal(c.jouer(60, 1200).verdict, 'fausse');
});
test('un accord arpégé est jugé note par note', () => {
  const c = reel([60, 64, 67].map(m => ({ id: 'n' + m, midi: m, debut_ms: 1000 })));
  egal([c.jouer(60, 990), c.jouer(64, 1005), c.jouer(67, 1020)].map(r => r.verdict), ['parfaite', 'parfaite', 'parfaite']);
});
test('le passage est terminé quand toutes les notes sont réglées', () => {
  const c = reel(); c.jouer(60, 1000);
  const avant = c.terminee; c.avancer(2300);
  egal([avant, c.terminee], [false, true]);
});
test('Justesse : 18 justes sur 20 et 1 fausse donnent 86 %', () => {
  const n = Array.from({ length: 20 }, (_, i) => ({ id: i, midi: 60 + i, debut_ms: 1000 * (i + 1) }));
  const c = reel(n);
  n.slice(0, 18).forEach(x => c.jouer(x.midi, x.debut_ms));
  c.jouer(40, 18500); c.avancer(99999);
  const b = c.bilan();
  egal([b.attendues, b.parfaites, b.manquees, b.fausses, b.justesse, b.rythme], [20, 18, 2, 1, 86, 100]);
});
test('Rythme : 100 dans la tolérance, 50 à mi-chemin', () => {
  const c = reel(); c.jouer(60, 1000); c.jouer(62, 2125); // 125 ms = milieu entre 50 et 200
  egal([c.bilan().justesse, c.bilan().rythme, c.bilan().decalees], [100, 75, 1]);
});
test('rien de joué : 0 % de Justesse, Rythme absent', () => {
  const c = reel(); c.avancer(9999);
  egal([c.bilan().justesse, c.bilan().rythme], [0, null]);
});

// Attendre la bonne note
const attente = n => M.creerComparaison({ notes: n, mode: 'attente', tolerance_ms: 50, fenetre_ms: 200, latence_ms: 0 });
test('attente : une fausse note ne fait pas avancer', () => {
  const c = attente(notes);
  egal([c.jouer(62, 0).verdict, c.attendues], ['fausse', ['a']]);
});
test('attente : la bonne note fait avancer, quel que soit le temps', () => {
  const c = attente(notes);
  egal([c.jouer(60, 99999), c.attendues], [{ verdict: 'parfaite', id: 'a', ecart_ms: null }, ['b']]);
});
test('attente : un accord exige toutes ses notes, dans n\'importe quel ordre', () => {
  const c = attente([{ id: 'x', midi: 60, debut_ms: 0 }, { id: 'y', midi: 64, debut_ms: 0 }, { id: 'z', midi: 65, debut_ms: 500 }]);
  c.jouer(64, 0); const milieu = c.attendues; c.jouer(60, 0);
  egal([milieu, c.attendues], [['x'], ['z']]);
});
test('attente : le temps qui passe ne fait rien manquer', () => {
  const c = attente(notes); egal([c.avancer(99999), c.terminee], [[], false]);
});
test('attente : bilan sans Rythme', () => {
  const c = attente(notes); c.jouer(61, 0); c.jouer(60, 0); c.jouer(62, 0);
  egal([c.terminee, c.bilan().justesse, c.bilan().rythme], [true, 67, null]);
});

document.getElementById('sortie').textContent =
  `${lignes.join('\n')}\n\n${lignes.length} tests, ${echecs} échec(s)\nFIN`;
