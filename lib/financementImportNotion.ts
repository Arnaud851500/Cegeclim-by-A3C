// Import du suivi Notion des dossiers d'aides CEE (30/11/2026).
//
// Transforme l'export CSV de la base Notion « Dossiers Aides » en liste de
// dossiers pour le RPC cee_import_dossiers : une ligne = un dossier, colonnes
// Notion → caractéristiques du registre cee_champs (source « saisie »),
// « Statut dossier » → statut CEGECLIM, pièces jointes → pièces « reçues ».
// Les lignes de test (« test … ») sont écartées.

import Papa from 'papaparse'

export type DossierImport = {
  cree_le: string | null
  statut_cee: string
  etape: string | null
  cloture: boolean
  commentaire: string | null
  lien_formulaire: string | null
  pro_raison_sociale: string
  numero_tiers: string | null
  beneficiaire_nom: string
  champs: Record<string, string>
  pieces: Array<{ code: string; fichiers: string }>
}

export type ResultatLecture = { dossiers: DossierImport[]; ignores: Array<{ ligne: number; nom: string; raison: string }>; statutsInconnus: string[] }

const MOIS: Record<string, number> = {
  janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12,
}

function sansAccents(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '')
}

function propre(v: unknown): string {
  return String(v ?? '').replace(/\s+/g, ' ').trim()
}

// « 23 avril 2026 » / « 10 avril 2026 11:11 » / 23/04/2026 → 2026-04-23
export function dateNotion(v: unknown): string {
  const s = sansAccents(propre(v)).toLowerCase()
  if (!s) return ''
  const m = /^(\d{1,2})\s+([a-z]+)\s+(\d{4})/.exec(s)
  if (m && MOIS[m[2]]) return `${m[3]}-${String(MOIS[m[2]]).padStart(2, '0')}-${m[1].padStart(2, '0')}`
  const fr = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s)
  if (fr) return `${fr[3]}-${fr[2].padStart(2, '0')}-${fr[1].padStart(2, '0')}`
  return ''
}

function horodateNotion(v: unknown): string | null {
  const d = dateNotion(v)
  if (!d) return null
  const h = /(\d{1,2}):(\d{2})\s*$/.exec(propre(v))
  // Heure de Paris : approximation été (avril → octobre) / hiver
  const mois = Number(d.slice(5, 7))
  const tz = mois >= 4 && mois <= 10 ? '+02:00' : '+01:00'
  return h ? `${d}T${h[1].padStart(2, '0')}:${h[2]}:00${tz}` : `${d}T12:00:00${tz}`
}

// « 2 417,94 € » / « 14KW » / « 8.5 kw » / « 116,8 » → nombre au format SQL
export function nombreNotion(v: unknown): string {
  const s = propre(v).replace(/[\s  €]/g, '').replace(/kw$/i, '').replace(',', '.')
  const m = /^-?\d+(\.\d+)?/.exec(s)
  return m ? m[0] : ''
}

function ouiNon(v: unknown): string {
  const s = sansAccents(propre(v)).toLowerCase()
  if (['yes', 'oui', 'true'].includes(s)) return 'true'
  if (['no', 'non', 'false'].includes(s)) return 'false'
  return ''
}

const CATEGORIES: Record<string, string> = { 'tres modeste': 'Très modeste', modeste: 'Modeste', intermediaire: 'Intermédiaire', superieur: 'Supérieur' }

function categorie(v: unknown): string {
  return CATEGORIES[sansAccents(propre(v)).toLowerCase()] || propre(v)
}

function typeLogement(v: unknown): string {
  const s = propre(v)
  return /^maison$/i.test(s) ? 'Maison individuelle' : s
}

function systemeChauffage(v: unknown): string {
  const s = propre(v)
  return /^autre/i.test(s) ? 'Autre' : s
}

function offre(v: unknown): string {
  const premier = propre(v).split(',')[0].trim()
  if (/premium/i.test(premier)) return 'Offre premium'
  if (/admin/i.test(premier)) return 'Offre admin'
  return premier
}

function priorisation(v: unknown): string {
  const s = propre(v)
  if (!s) return ''
  return /urgent/i.test(s) ? 'Urgente' : s
}

// « Statut dossier » Notion → statut CEGECLIM (cee_statuts)
const STATUTS: Array<[RegExp, string]> = [
  [/^cadre de contribution a generer/, 's00'],
  [/^cadre de contribution envoye/, 's01'],
  [/^avant travaux.*completer/, 's02'],
  [/^dossier avant travaux depose/, 's03'],
  [/^avant travaux.*retours/, 's04'],
  [/^avant travaux.*corrections/, 's05'],
  [/^validation dossier avant travaux/, 's06'],
  [/^apres travaux.*completer/, 's07'],
  [/^dossier apres travaux depose/, 's08'],
  [/^apres travaux.*retours/, 's09'],
  [/^apres travaux.*corrections/, 's10'],
  [/^en attente signature ah/, 's11'],
  [/(en attente visite cofrac|attente visite cofrac)/, 's12'],
  [/^cofrac insatisfaisant/, 's13'],
  [/^cofrac valide/, 's14'],
  [/^prime versee/, 's15'],
  [/^devis ko/, 'devis_ko'],
  [/^prime rejetee/, 'prime_rejetee'],
  [/^abandon/, 'devis_ko'],
]

// « Etape 5 - Controles » → drapo_5
function etapeDrapo(v: unknown): string | null {
  const m = /etape\s*(\d)/i.exec(sansAccents(propre(v)))
  return m ? `drapo_${m[1]}` : null
}

// Adresse du bénéficiaire (si différente) : texte libre Notion, parfois
// suffixé « United States » par le formulaire → adresse, code postal, ville.
function adresseBeneficiaire(v: unknown): { adresse: string; cp: string; ville: string } {
  const lignes = String(v ?? '')
    .split(/\n/)
    .map((l) => l.trim().replace(/^,\s*/, '').replace(/,\s*$/, '').trim())
    .filter((l) => l && !/^united states$/i.test(l) && l !== ',')
  const texte = lignes.join(', ').replace(/\s+/g, ' ').trim()
  if (!texte) return { adresse: '', cp: '', ville: '' }
  // « ... 47230 LAVARDAC » ou « LAVARDAC, 47230 »
  let m = /^(.*?)[,\s]+(\d{5})\s+([^,\d][^,]*)$/.exec(texte)
  if (m) return { adresse: m[1].replace(/,\s*$/, '').trim(), cp: m[2], ville: m[3].trim() }
  m = /^(.*?),\s*([^,\d][^,]*?),\s*(\d{5})$/.exec(texte)
  if (m) return { adresse: m[1].trim(), cp: m[3], ville: m[2].trim() }
  return { adresse: texte, cp: '', ville: '' }
}

// « ID installateur » porte le nom saisi (« Moulinié ») ; « Installateur » est
// la relation Notion (« Moulinie (https://app.notion.com/…) »).
function nomPro(installateur: unknown, idInstallateur: unknown): string {
  const sansLien = (v: unknown) => propre(v).replace(/\s*\(https?:[^)]*\)\s*$/, '').trim()
  return sansLien(idInstallateur) || sansLien(installateur)
}

function fichiers(v: unknown): string {
  return propre(v)
    .split(/,\s*(?=https?:|[^,]+\.[a-z0-9]{2,5}\b)/i)
    .map((f) => decodeURIComponent(f.trim().split('/').pop() || '').trim())
    .filter(Boolean)
    .join(', ')
}

// En-têtes Notion (espaces de fin parfois présents) → clé normalisée
function cle(h: string): string {
  return sansAccents(h).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

export function lireCsvNotion(texte: string): ResultatLecture {
  const res = Papa.parse<Record<string, string>>(texte.replace(/^﻿/, ''), { header: true, skipEmptyLines: 'greedy', transformHeader: cle })
  const dossiers: DossierImport[] = []
  const ignores: ResultatLecture['ignores'] = []
  const statutsInconnus = new Set<string>()

  res.data.forEach((r, i) => {
    const g = (k: string) => r[cle(k)] ?? ''
    const nom = propre(g('Prénom & Nom Client final'))
    if (!nom) {
      ignores.push({ ligne: i + 2, nom: '', raison: 'Nom du client final vide' })
      return
    }
    if (/^test\b/i.test(nom)) {
      ignores.push({ ligne: i + 2, nom, raison: 'Ligne de test' })
      return
    }

    const statutNotion = sansAccents(propre(g('Statut dossier'))).toLowerCase()
    const trouve = STATUTS.find(([re]) => re.test(statutNotion))
    if (!trouve && statutNotion) statutsInconnus.add(propre(g('Statut dossier')))
    const statut = trouve ? trouve[1] : 's00'
    const abandon = /^abandon/.test(statutNotion)
    const ferme = abandon || statut === 'devis_ko' || statut === 'prime_rejetee' || statut === 's15'

    const benef = adresseBeneficiaire(g('Adresse du bénéficiaire (si différente des travaux)'))
    const pro = nomPro(g('Installateur'), g('ID installateur'))

    const champs: Record<string, string> = {
      pro_raison_sociale: pro,
      numero_tiers: propre(g('N° pro CEGECLIM')),
      pro_email: propre(g('Email pro')),
      numero_devis: propre(g('N° devis CEGECLIM')),
      beneficiaire_nom: nom,
      beneficiaire_email: propre(g('Email bénéficiaire')),
      beneficiaire_telephone: propre(g('Téléphone bénéficiaire')),
      beneficiaire_adresse: benef.adresse,
      beneficiaire_code_postal: benef.cp,
      beneficiaire_ville: benef.ville,
      chantier_adresse: propre(g('Adresse Travaux')),
      chantier_code_postal: propre(g('Code postal')),
      chantier_ville: propre(g('Ville')),
      type_proprietaire: propre(g('Type de propriétaire')),
      type_logement: typeLogement(g('Type de logement')),
      age_logement: propre(g('Age du logement')),
      residence_principale: ouiNon(g('Résidence principale ?')),
      nb_personnes: nombreNotion(g('Nombre de personnes dans le ménage')),
      categorie_revenus: categorie(g('Catégorie de revenus')),
      equipement: propre(g('Matériel installé')),
      puissance_kw: nombreNotion(g('Puissance (en kw)')),
      surface_chauffee: nombreNotion(g('Surface chauffée par PAC')),
      regime_temperature: propre(g('Régime température')),
      emetteurs: propre(g('Emetteurs liés à la PAC')),
      usage_pac: propre(g('Usage PAC')),
      etas: nombreNotion(g('ETAS')),
      systeme_chauffage_initial: systemeChauffage(g('Système de chauffage initial')),
      depose_cuve_fioul: ouiNon(g('Dépose cuve à fioul ?')),
      fiches_cee: propre(g('Fiches CEE valorisées')),
      offre_aides: offre(g('Offre Aides')),
      prime_gardee_pro: nombreNotion(g('Prime gardée par pro')),
      prime_cee_beneficiaire: nombreNotion(g('Prime CEE bénéficiaire')),
      coup_de_pouce: ouiNon(g('Coup de pouce chauffage ?')),
      delegataire: propre(g('Délégataire')),
      date_previsionnelle_travaux: dateNotion(g('Date prévisionnelle de début')),
      date_cadre_contribution: dateNotion(g('Date cadre de contribution')),
      date_signature_devis: dateNotion(g('Signature devis ménage')),
      date_facture_travaux: dateNotion(g('Date facture travaux')),
      priorisation: priorisation(g('Priorisation')),
      lien_drapo: propre(g('Dossier délégataire')),
      date_ouverture_prime: dateNotion(g('Ouverture prime')),
      date_validation_avant_travaux: dateNotion(g('Validation avant travaux')),
      date_cloture_prime: dateNotion(g('Clôture prime')),
      date_envoi_ah: dateNotion(g('Demande signature AH')),
      date_validation_cofrac: dateNotion(g('Validation COFRAC')),
      mention_cee_sage: ouiNon(g('Mention CEE Sage ?')),
      numero_commande: propre(g('N° Commande Client CEGECLIM')),
      numero_bl: propre(g('N° BL CEGECLIM')),
      date_livraison_cegeclim: dateNotion(g('Date livraison CEGECLIM')),
      numero_facture_cegeclim: propre(g('No Facture CEGECLIM')),
      date_emission_facture: dateNotion(g('Date émission facture CEGECLIM')),
      date_echeance_facture: dateNotion(g('Date échéance facture CEGECLIM')),
      facturation_frais: ouiNon(g('Facturation frais service ?')),
      date_virement_prime: dateNotion(g('Date virement prime au pro')),
      date_reception_paiement: dateNotion(g('Réception paiement CEGECLIM')),
    }
    for (const k of Object.keys(champs)) if (!champs[k]) delete champs[k]

    const pieces: DossierImport['pieces'] = []
    const ajouter = (code: string, col: string) => {
      const f = fichiers(g(col))
      if (f) pieces.push({ code, fichiers: f })
    }
    ajouter('cadre_contribution', 'Cadre de contribution')
    ajouter('justificatif_revenus', 'Avis imposition')
    ajouter('note_dimensionnement', 'Note de dimensionnement')
    ajouter('devis_initial', 'Devis initial')
    ajouter('devis_signe', 'Devis final')
    ajouter('facture_acquittee', 'Facture finale')
    ajouter('photos_chantier', 'Autres documents')

    const notes = [
      propre(g('Commentaire pro')),
      abandon ? 'Abandon (statut Notion)' : '',
      propre(g('Air-air aussi ?')) ? `Air-air aussi : ${propre(g('Air-air aussi ?'))}` : '',
      propre(g('Système déporté ?')) ? `Système déporté : ${propre(g('Système déporté ?'))}` : '',
      propre(g('Offre Aides')).includes(',') ? `Offre Notion : ${propre(g('Offre Aides'))}` : '',
    ].filter(Boolean)

    dossiers.push({
      cree_le: horodateNotion(g('Date de création')),
      statut_cee: statut,
      etape: etapeDrapo(g('Etape DRAPO')),
      cloture: ferme,
      commentaire: notes.length ? notes.join('\n') : null,
      lien_formulaire: propre(g('Lien demande ouverture demande')) || null,
      pro_raison_sociale: pro,
      numero_tiers: champs.numero_tiers || null,
      beneficiaire_nom: nom,
      champs,
      pieces,
    })
  })

  return { dossiers, ignores, statutsInconnus: Array.from(statutsInconnus) }
}
