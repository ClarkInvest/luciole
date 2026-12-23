// Moteur de comparaison : aucun accès à l'écran, au son ni au MIDI.
// Il est prévu pour être repris tel quel dans l'application finale (src/moteur/).

const NOMS = ['Do', 'Do♯', 'Ré', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'Si♭', 'Si'];

/** Convention franco-belge : 60 = Do3. */
export const nomNote = midi => NOMS[midi % 12] + (Math.floor(midi / 12) - 2);

/** Traduit un message MIDI brut ; null pour tout ce qui n'est pas une touche. */
export function decoderMidi([statut = 0, midi, force]) {
  const commande = statut & 0xf0;
  if (commande !== 0x90 && commande !== 0x80) return null;
  // Le LK-110 signale une touche relâchée par « enfoncée, force 0 ».
  const type = commande === 0x90 && force > 0 ? 'enfoncee' : 'relachee';
  return { type, midi, force, canal: (statut & 0x0f) + 1 };
}

/** Heure de réception donnée par le système, ou l'heure actuelle si elle est aberrante. */
export function instantMessage(horodatage, maintenant) {
  const age = maintenant - horodatage;
  return horodatage > 0 && age >= -5 && age <= 1000 ? horodatage : maintenant;
}

/** Convertit un instant audio (secondes) dans l'horloge des messages MIDI (ms). */
export function instantAudio(temps, horodatage, secours) {
  const repere = horodatage?.performanceTime > 0 ? horodatage : secours;
  return repere.performanceTime + (temps - repere.contextTime) * 1000;
}

/**
 * Rapport entre l'horloge du son et celle du clavier, réévalué en continu :
 * un raté du son retarde tous les clics suivants, donc une mesure figée deviendrait fausse.
 */
export function creerSuiviHorloge(taille = 15) {
  const recentes = [];
  let valeur = null, repere = null, sauts = 0;
  return {
    ajouter(mesure) {
      recentes.push(mesure);
      if (recentes.length > taille) recentes.shift();
      if (recentes.length < 5) return;
      valeur = mediane(recentes);
      repere ??= valeur;
      if (Math.abs(valeur - repere) > 5) { sauts++; repere = valeur; }
    },
    get valeur() { return valeur; },
    get sauts() { return sauts; },
  };
}

/** La touche la plus à gauche doit donner 36. Seul un décalage d'octave est corrigé. */
export function verifierPremiereTouche(midi, attendue = 36) {
  const decalage = attendue - midi;
  if (decalage === 0) return { etat: 'ok', decalage: 0 };
  if (Math.abs(decalage) === 12) return { etat: 'octave', decalage };
  return { etat: 'inattendue', decalage: 0 };
}

/** Suit les touches reçues, les accords de 4 notes et les messages incohérents. */
export function creerSuiviTouches(min = 36, max = 96) {
  const vues = new Set(), hors = new Set(), enfoncees = new Set();
  const accords = { complets: 0, incomplets: 0 };
  let geste = 0, anomalies = 0;
  return {
    enfoncer(midi) {
      (midi >= min && midi <= max ? vues : hors).add(midi);
      if (enfoncees.has(midi)) anomalies++;
      enfoncees.add(midi);
      geste = Math.max(geste, enfoncees.size);
    },
    relacher(midi) {
      enfoncees.delete(midi);
      if (enfoncees.size > 0) return;
      if (geste >= 4) accords.complets++;
      else if (geste > 1) accords.incomplets++;
      geste = 0;
    },
    toutRelacher() { enfoncees.clear(); geste = 0; },
    get vues() { return vues.size; },
    get manquantes() {
      return Array.from({ length: max - min + 1 }, (_, i) => min + i).filter(n => !vues.has(n));
    },
    get horsEtendue() { return [...hors]; },
    get enfoncees() { return [...enfoncees]; },
    get accords() { return { ...accords }; },
    get anomalies() { return anomalies; },
  };
}

/** Écart signé avec le temps de métronome le plus proche. */
export function ecartAuTemps(instant, depart, periode) {
  const delta = instant - depart;
  return delta - Math.round(delta / periode) * periode;
}

const mediane = valeurs => {
  const v = [...valeurs].sort((a, b) => a - b), m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

/** Décalage habituel, et dispersion médiane autour de lui. */
export function estimerLatence(ecarts) {
  if (!ecarts.length) return null;
  const latence_ms = mediane(ecarts);
  return { latence_ms, dispersion_ms: mediane(ecarts.map(e => Math.abs(e - latence_ms))) };
}

/**
 * Compare les touches jouées aux notes attendues.
 * notes : [{ id, midi, debut_ms }] ; mode : 'temps_reel' ou 'attente'.
 */
export function creerComparaison({ notes, mode, tolerance_ms, fenetre_ms, latence_ms }) {
  const liste = [...notes].sort((a, b) => a.debut_ms - b.debut_ms).map(n => ({ ...n, etat: 'attendue' }));
  const ecarts = [];
  let fausses = 0;

  // Entre deux notes identiques, la fenêtre s'arrête à mi-chemin.
  for (const n of liste) {
    const autres = liste.filter(x => x !== n && x.midi === n.midi).map(x => x.debut_ms - n.debut_ms);
    n.avant = Math.min(fenetre_ms, ...autres.filter(d => d < 0).map(d => -d / 2));
    n.apres = Math.min(fenetre_ms, ...autres.filter(d => d > 0).map(d => d / 2));
  }

  const restantes = () => liste.filter(n => n.etat === 'attendue');
  const etape = () => { const r = restantes(); return r.filter(n => n.debut_ms === r[0].debut_ms); };
  const fausse = () => { fausses++; return { verdict: 'fausse', id: null, ecart_ms: null }; };

  return {
    jouer(midi, instant) {
      if (mode === 'attente') {
        const n = etape().find(x => x.midi === midi);
        if (!n) return fausse();
        n.etat = 'parfaite';
        return { verdict: 'parfaite', id: n.id, ecart_ms: null };
      }
      const t = instant - latence_ms;
      const ecart = n => t - n.debut_ms;
      const [n] = restantes()
        .filter(x => x.midi === midi && ecart(x) >= -x.avant && ecart(x) <= x.apres)
        .sort((a, b) => Math.abs(ecart(a)) - Math.abs(ecart(b)));
      if (!n) return fausse();
      const ecart_ms = ecart(n);
      n.etat = Math.abs(ecart_ms) <= tolerance_ms ? 'parfaite' : 'decalee';
      ecarts.push(ecart_ms);
      return { verdict: n.etat, id: n.id, ecart_ms };
    },
    /** Signale les notes dont la fenêtre est passée. */
    avancer(instant) {
      if (mode === 'attente') return [];
      const perdues = restantes().filter(n => instant - latence_ms > n.debut_ms + n.apres);
      perdues.forEach(n => { n.etat = 'manquee'; });
      return perdues.map(n => n.id);
    },
    get attendues() { return etape().map(n => n.id); },
    get terminee() { return restantes().length === 0; },
    bilan() {
      const compte = etat => liste.filter(n => n.etat === etat).length;
      const parfaites = compte('parfaite'), decalees = compte('decalee');
      const credit = e => Math.max(0, Math.min(1, (fenetre_ms - Math.abs(e)) / (fenetre_ms - tolerance_ms)));
      const moyenne = ecarts.reduce((s, e) => s + credit(e), 0) / ecarts.length;
      return {
        attendues: liste.length, parfaites, decalees, manquees: compte('manquee'), fausses,
        justesse: Math.round(100 * (parfaites + decalees) / (liste.length + fausses)),
        rythme: ecarts.length ? Math.round(100 * moyenne) : null,
      };
    },
  };
}
