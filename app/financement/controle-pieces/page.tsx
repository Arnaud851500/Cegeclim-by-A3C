'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Script from 'next/script'
import { supabase } from '@/lib/supabaseClient'
import { useAccess } from '@/components/AccessContext'
import { afficherValeur, valeurEnTexte, valeursEgales, VERDICT_STYLE, type ChampType } from '@/lib/financementCee'

// Relecteur de pièces CEE : reprend l'outil autonome (Artifact HTML
// "Relecteur de pièces CEE") sous forme de page intégrée à l'application,
// réservée aux personnes ayant can_financement. La checklist par type de
// pièce est partagée (table cee_controle_checklists, éditable via "Modifier
// la checklist") ; la relecture par IA et la rédaction du mail passent par
// /api/financement/controle-pieces/* (clé OpenAI côté serveur uniquement).
//
// Le contrôle peut être rattaché à un dossier CEE ouvert (appairage
// automatique sur le nom du bénéficiaire, liste déroulante en secours) puis
// capitalisé : ligne dans cee_controles, statut de la pièce dans
// cee_dossier_pieces, note dans cee_notes_dimensionnement le cas échéant,
// état / points bloquants du dossier mis à jour. L'avancement d'étape reste
// une décision humaine sur la fiche dossier.
//
// Facture (29/09/2026) : checklist par défaut alignée sur celle du devis
// (installateur, bénéficiaire, mentions BAR-TH-171, montants, mention CEE),
// avec les dates propres à la facture (visite préalable, travaux, facture).
// Une facture arrive en fin de parcours : elle se rattache obligatoirement à
// un dossier déjà existant. Le lien « Créer un nouveau dossier » n'est pas
// proposé pour ce type de pièce et les messages le rappellent.
//
// Sélecteur de fichiers (23/09/2026) : l'ouverture de la fenêtre système fait
// perdre le focus à l'onglet ; au retour, la session Supabase se rafraîchit et
// AccessContext repasse brièvement en "loading". La page remplaçait alors tout
// son contenu par un écran vide, ce qui détruisait le champ fichier : le choix
// du fichier arrivait sur un élément supprimé et rien ne se passait (le
// glisser-déposer, sans perte de focus, n'était pas touché). Désormais, une
// fois l'accès confirmé, la page reste affichée pendant ces rechargements, et
// la zone de dépôt est un <label> natif relié au champ fichier.
//
// Parcours DRAPO (16/10/2026) :
// * nouveau type de pièce « Cadre de contribution » ;
// * la relecture IA relève aussi les caractéristiques du dossier présentes sur
//   la pièce (registre cee_champs) : elles sont affichées, modifiables, et
//   comparées aux valeurs du dossier avant enregistrement ; à l'enregistrement
//   elles sont tracées comme source « <type de pièce> » (RPC cee_maj_champs),
//   ce qui alimente le contrôle de cohérence de la fiche dossier ;
// * chaque contrôle est numéroté par type de pièce (trigger en base) : un
//   nouveau contrôle d'une pièce corrigée remplace le précédent, l'historique
//   des contrôles précédents du dossier est affiché ;
// * ouverture directe depuis la fiche : ?dossier=<id>&type=<type de pièce>.
//
// 30/11/2026 : clé de rattachement « client final + pro » (nom du pro lu sur la
// pièce) ; au contrôle d'un devis ou d'une note de dimensionnement, si aucun
// dossier non clôturé ne porte cette clé, le dossier est créé automatiquement
// (RPC cee_dossier_depuis_piece) et rempli avec toutes les caractéristiques
// lues sur la pièce.
//
// 30/11/2026 (soir) : le contrôle est enregistré automatiquement dans le
// dossier dès la fin de la relecture IA (un dossier doit être rattaché ou
// créable) — sans ce clic, rien ne remontait dans la cohérence du dossier.
// Après chaque enregistrement, les écarts bloquants du dossier (dont l'adresse
// de l'avis d'imposition vs ND / devis / facture) sont affichés ici.

type TypePieceId = 'cadre_contribution' | 'avis_imposition' | 'note_dimensionnement' | 'devis' | 'facture'

type TypeMeta = { id: TypePieceId; label: string; code: string; art: string; the: string; of: string }

const TYPES: TypeMeta[] = [
  { id: 'cadre_contribution', label: 'Cadre de contribution', code: 'CC', art: 'un cadre de contribution', the: 'Le cadre de contribution', of: 'du cadre de contribution' },
  { id: 'avis_imposition', label: "Avis d'imposition", code: 'AVIS', art: "un avis d'imposition", the: "L'avis d'imposition", of: "de l'avis d'imposition" },
  { id: 'note_dimensionnement', label: 'Note de dimensionnement', code: 'NOTE', art: 'une note de dimensionnement', the: 'La note de dimensionnement', of: 'de la note de dimensionnement' },
  { id: 'devis', label: 'Devis', code: 'DEVIS', art: 'un devis', the: 'Le devis', of: 'du devis' },
  { id: 'facture', label: 'Facture', code: 'FACT', art: 'une facture', the: 'La facture', of: 'de la facture' },
]

// Types de pièce qui ne peuvent être contrôlés que sur un dossier existant
// (pas de création de dossier proposée depuis le contrôle).
const DOSSIER_EXISTANT_OBLIGATOIRE: ReadonlySet<TypePieceId> = new Set<TypePieceId>(['facture', 'cadre_contribution'])

// Types de pièce qui créent le dossier automatiquement quand la clé
// « client final + pro » n'existe dans aucun dossier non clôturé.
const CREATION_AUTOMATIQUE: ReadonlySet<TypePieceId> = new Set<TypePieceId>(['devis', 'note_dimensionnement'])

const STATUS_LABEL: Record<'c' | 'nc' | 'na', string> = { c: 'Conforme', nc: 'Non conforme', na: 'N/A' }

// Étape du dossier à laquelle se rattache chaque type de pièce, utilisée si
// aucune ligne de cee_pieces_types ne correspond (voir pieceTypeFor).
const ETAPE_PAR_TYPE: Record<TypePieceId, string> = {
  cadre_contribution: 'drapo_1',
  avis_imposition: 'drapo_1',
  note_dimensionnement: 'drapo_1',
  devis: 'drapo_1',
  facture: 'drapo_3',
}

// Pièce du dossier (cee_pieces_types) mise à jour par le contrôle. Le devis
// contrôlé avant la validation avant travaux (statut 6) est le devis avant
// travaux ; ensuite, c'est le devis signé.
const STATUTS_APRES_VALIDATION = new Set(['s06', 's07', 's08', 's09', 's10', 's11', 's12', 's13', 's14', 's15'])
function codePiecePour(t: TypePieceId, statutCee: string | null | undefined): string {
  switch (t) {
    case 'cadre_contribution':
      return 'cadre_contribution'
    case 'avis_imposition':
      return 'justificatif_revenus'
    case 'note_dimensionnement':
      return 'note_dimensionnement'
    case 'devis':
      return statutCee && STATUTS_APRES_VALIDATION.has(statutCee) ? 'devis_signe' : 'devis_initial'
    case 'facture':
      return 'facture_acquittee'
  }
}

// Mots-clés pour retrouver la ligne de cee_pieces_types (code ou libellé)
// correspondant au type de pièce contrôlé.
const MOTS_CLES_PIECE: Record<TypePieceId, string[][]> = {
  cadre_contribution: [['cadre', 'contribution']],
  avis_imposition: [['avis', 'imposition'], ['avis']],
  note_dimensionnement: [['dimensionnement']],
  devis: [['devis']],
  facture: [['facture']],
}

const SOURCE_LABEL_COURT: Record<string, string> = {
  saisie: 'Saisie',
  avis_imposition: 'Avis',
  note_dimensionnement: 'ND',
  devis: 'Devis',
  facture: 'Facture',
  cadre_contribution: 'CC',
  sage: 'SAGE',
}

const ETAT_LABEL: Record<string, string> = { pret: 'Prêt', a_corriger: 'À corriger', bloque: 'Bloqué' }

const FILE_INPUT_ID = 'controle-pieces-fichier'

type ChecklistItem = { id: string; label: string; hint?: string }

// Texte intégral de la mention CEE Drapo attendue sur les devis et factures
// (transmis à l'IA via la précision du point « Encadré mention CEE »).
const MENTION_CEE_DRAPO =
  'En acceptant le présent document, j’atteste sur l’honneur avoir reçu du professionnel partenaire de DRAPO (810 694 398), les conseils adaptés à mes besoins d’économies d’énergie et délègue l’exclusivité de l’obtention des Certificats d’Économies d’Énergie à DRAPO en contrepartie d’une Prime Bénéficiaire dont le montant est indiqué sur ce document. Le montant de la Prime Bénéficiaire est déduit du montant total TTC. J’atteste également que le professionnel a réalisé une visite préalable du bâtiment et avoir reçu le document Cadre Contribution signé par le professionnel.'

// Checklists par défaut : utilisées tant que personne n'a personnalisé la
// checklist partagée pour ce type de pièce, et comme base de pré-remplissage
// à l'ouverture de l'éditeur. Jamais écrites automatiquement en base : elles
// ne deviennent la checklist "officielle" que si un humain clique sur
// Enregistrer.
const DEFAULT_CHECKLISTS: Record<TypePieceId, { items: ChecklistItem[]; exempleMail: string }> = {
  cadre_contribution: {
    items: [
      { id: 'cc_delegataire', label: 'Délégataire identifié', hint: 'Raison sociale du délégataire (ex. DRAPO) et son SIREN.' },
      { id: 'cc_professionnel', label: 'Professionnel identifié', hint: "Raison sociale et SIRET de l'installateur." },
      { id: 'cc_beneficiaire', label: 'Bénéficiaire et adresse', hint: "Nom du bénéficiaire et adresse identiques à ceux du devis et de l'avis d'imposition." },
      { id: 'cc_date', label: 'Date du cadre de contribution', hint: 'Lisible : le devis doit être signé au plus tard 14 jours après cette date.' },
      { id: 'cc_operation', label: "Fiche d'opération et coup de pouce", hint: 'Ex. BAR-TH-171, mention « Coup de pouce chauffage » le cas échéant.' },
      { id: 'cc_prime', label: 'Montant de la prime CEE bénéficiaire', hint: 'Montant en euros, cohérent avec la catégorie de revenus du ménage.' },
      { id: 'cc_signature', label: 'Signature du professionnel', hint: '' },
    ],
    exempleMail: '',
  },
  avis_imposition: {
    items: [
      { id: 'identite_foyer', label: 'Identité et adresse du foyer fiscal', hint: 'Doit correspondre au bénéficiaire du dossier (nom, prénom, adresse).' },
      { id: 'annee_revenus', label: "Année des revenus / de l'avis", hint: "Avis le plus récent disponible (en général n-2 par rapport à la date de la demande, n-1 en fin d'année)." },
      { id: 'rfr', label: 'Revenu fiscal de référence (RFR)', hint: 'Valeur chiffrée et lisible ; sert à déterminer le classement précarité / grande précarité / classique.' },
      { id: 'nombre_parts', label: 'Nombre de parts du foyer fiscal', hint: 'Nécessaire avec le RFR pour vérifier le classement selon le barème en vigueur.' },
      { id: 'reference_avis', label: "Référence / numéro fiscal de l'avis", hint: "Permet de vérifier l'authenticité du document." },
      { id: 'composition_foyer', label: 'Composition du foyer cohérente', hint: 'Les personnes à charge et la situation familiale doivent correspondre au dossier.' },
    ],
    exempleMail: '',
  },
  note_dimensionnement: {
    items: [
      { id: 'identification_logement', label: 'Identification du logement', hint: 'Adresse du chantier, type de logement, surface, année de construction.' },
      { id: 'calcul_deperditions', label: 'Calcul chiffré (déperditions / puissance)', hint: "Méthode de calcul reconnue avec un résultat chiffré (kW, W) : une conclusion sans calcul n'est pas suffisante." },
      { id: 'coherence_equipement', label: "Préconisation cohérente avec l'équipement posé", hint: 'La puissance / le modèle préconisé doit correspondre à celui du devis et de la facture du dossier.' },
      { id: 'qualification_auteur', label: "Identité et qualification de l'auteur", hint: "Bureau d'études ou professionnel identifié, avec ses coordonnées." },
      { id: 'date_anteriorite', label: 'Date antérieure aux travaux', hint: 'La note doit être établie avant la signature du devis ou le début des travaux.' },
      { id: 'signature_note', label: "Signature / cachet de l'auteur", hint: '' },
    ],
    exempleMail: '',
  },
  devis: {
    items: [
      // Installateur
      { id: 'inst_raison_sociale', label: "Installateur · Nom / raison sociale", hint: "Nom ou raison sociale de l'installateur présent sur le devis." },
      { id: 'inst_adresse', label: 'Installateur · Adresse', hint: "Adresse complète de l'installateur." },
      { id: 'inst_capital', label: 'Installateur · Capital social', hint: "Montant du capital social de l'installateur indiqué sur le devis." },
      { id: 'inst_siret', label: 'Installateur · SIRET', hint: 'Numéro SIRET à 14 chiffres.' },
      {
        id: 'inst_rge',
        label: 'Installateur · RGE en cours de validité pour le poste de travaux',
        hint: "Qualification RGE valide à la date du devis, pour le poste de travaux concerné, de l'entreprise qui réalise les travaux (celle du sous-traitant s'il y en a un).",
      },
      {
        id: 'inst_sous_traitant',
        label: 'Installateur · Sous-traitant (si sous-traitance)',
        hint: "Si les travaux sont sous-traités : raison sociale, SIRET, nom et prénom du gérant du sous-traitant. N/A s'il n'y a pas de sous-traitant.",
      },

      // Bénéficiaire
      { id: 'benef_civilite', label: 'Bénéficiaire · Civilité', hint: 'M. / Mme indiqué sur le devis.' },
      { id: 'benef_nom', label: 'Bénéficiaire · Nom', hint: 'Cohérent avec le reste du dossier.' },
      { id: 'benef_prenom', label: 'Bénéficiaire · Prénom', hint: 'Cohérent avec le reste du dossier.' },
      { id: 'benef_adresse', label: 'Bénéficiaire · Adresse du client final', hint: 'Adresse complète du client final.' },
      { id: 'benef_adresse_travaux', label: 'Bénéficiaire · Adresse des travaux si différente', hint: "À indiquer si elle diffère de l'adresse du client final. N/A si identique." },

      // Dates du devis
      { id: 'date_visite', label: 'Dates · Date de visite préalable', hint: 'La date de la visite préalable doit figurer sur le devis.' },
      { id: 'date_edition', label: "Dates · Date d'édition du devis", hint: 'Égale ou postérieure à la date de visite préalable.' },
      { id: 'date_signature', label: 'Dates · Date de signature', hint: 'Postérieure à la date du cadre de contribution.' },

      // Corps du devis : mentions techniques PAC air/eau (BAR-TH-171)
      {
        id: 'pac_mise_en_place',
        label: "PAC (BAR-TH-171) · Mise en place d'une pompe à chaleur",
        hint: "Le devis doit mentionner « la mise en place d'une pompe à chaleur » de type air/eau, eau/eau ou sol/eau.",
      },
      {
        id: 'pac_marque_ref',
        label: 'PAC (BAR-TH-171) · Marque et référence de la pompe à chaleur',
        hint: 'Telles qu’indiquées dans la fiche EPREL (https://eprel.ec.europa.eu/screen/product/spaceheaters).',
      },
      {
        id: 'pac_usage',
        label: 'PAC (BAR-TH-171) · Usage de la pompe à chaleur',
        hint: '« Chauffage » ou « Chauffage et eau chaude sanitaire », écrit en toutes lettres.',
      },
      { id: 'pac_surface', label: 'PAC (BAR-TH-171) · Surface chauffée par la PAC', hint: 'Surface chauffée en m².' },
      { id: 'pac_temperature', label: 'PAC (BAR-TH-171) · Température', hint: 'Basse, moyenne ou haute température.' },
      {
        id: 'pac_etas',
        label: 'PAC (BAR-TH-171) · ETAS avec mention réglementaire',
        hint: "ETAS accompagné de la mention « calculé selon le règlement (EU) n°813/2013 de la commission du 2 août 2013 ». Relever la valeur de l'ETAS : elle est à vérifier selon la grille des seuils.",
      },
      { id: 'regul_marque_ref', label: 'PAC (BAR-TH-171) · Marque et référence du régulateur', hint: '' },
      { id: 'regul_classe', label: 'PAC (BAR-TH-171) · Classe du régulateur', hint: 'Classe du régulateur (IV à VIII) indiquée sur le devis.' },
      {
        id: 'depose_chaudiere',
        label: "PAC (BAR-TH-171) · Dépose de l'ancienne chaudière",
        hint: "Le devis doit mentionner la dépose de l'ancienne chaudière fonctionnant au gaz, au fioul ou au charbon.",
      },

      // Prime et montants
      { id: 'total_ht', label: 'Prime · Total HT', hint: '' },
      { id: 'tva', label: 'Prime · TVA', hint: 'Taux et montant de TVA.' },
      { id: 'total_ttc', label: 'Prime · Total TTC', hint: '' },
      { id: 'prime_cee', label: 'Prime · Prime CEE', hint: 'Montant de la prime CEE indiqué sur le devis.' },
      { id: 'reste_a_charge', label: 'Prime · Reste à charge', hint: 'Total TTC moins la prime CEE.' },
      {
        id: 'mention_cee',
        label: 'Prime · Encadré mention CEE Drapo',
        hint:
          'La mention doit être dactylographiée INTÉGRALEMENT, dans la même taille de caractères que le corps du devis. Texte attendu : « ' +
          MENTION_CEE_DRAPO +
          ' »',
      },
    ],
    exempleMail: '',
  },
  facture: {
    items: [
      // Installateur
      { id: 'inst_raison_sociale', label: 'Installateur · Nom / raison sociale', hint: "Nom ou raison sociale de l'installateur présent sur la facture." },
      { id: 'inst_adresse', label: 'Installateur · Adresse', hint: "Adresse complète de l'installateur." },
      { id: 'inst_capital', label: 'Installateur · Capital social', hint: "Montant du capital social de l'installateur indiqué sur la facture." },
      { id: 'inst_siret', label: 'Installateur · SIRET', hint: 'Numéro SIRET à 14 chiffres.' },
      {
        id: 'inst_rge',
        label: 'Installateur · RGE en cours de validité pour le poste de travaux',
        hint: "Qualification RGE valide à la date des travaux, pour le poste de travaux concerné, de l'entreprise qui réalise les travaux (celle du sous-traitant s'il y en a un).",
      },
      {
        id: 'inst_sous_traitant',
        label: 'Installateur · Sous-traitant (si sous-traitance)',
        hint: "Si les travaux sont sous-traités : raison sociale, SIRET, nom et prénom du gérant du sous-traitant. N/A s'il n'y a pas de sous-traitant.",
      },

      // Bénéficiaire
      { id: 'benef_civilite', label: 'Bénéficiaire · Civilité', hint: 'M. / Mme indiqué sur la facture.' },
      { id: 'benef_nom', label: 'Bénéficiaire · Nom', hint: 'Cohérent avec le devis et le reste du dossier.' },
      { id: 'benef_prenom', label: 'Bénéficiaire · Prénom', hint: 'Cohérent avec le devis et le reste du dossier.' },
      { id: 'benef_adresse', label: 'Bénéficiaire · Adresse du client final', hint: 'Adresse complète du client final.' },
      { id: 'benef_adresse_travaux', label: 'Bénéficiaire · Adresse des travaux si différente', hint: "À indiquer si elle diffère de l'adresse du client final. N/A si identique." },

      // Dates de la facture
      { id: 'date_visite', label: 'Dates · Date de visite préalable', hint: 'La date de la visite préalable doit figurer sur la facture.' },
      { id: 'date_travaux', label: 'Dates · Date des travaux', hint: 'Date de réalisation (ou de fin) des travaux indiquée sur la facture.' },
      { id: 'date_facture', label: 'Dates · Date de la facture', hint: 'Égale ou postérieure à la date des travaux.' },

      // Corps de la facture : mentions techniques PAC air/eau (BAR-TH-171)
      {
        id: 'pac_mise_en_place',
        label: "PAC (BAR-TH-171) · Mise en place d'une pompe à chaleur",
        hint: "La facture doit mentionner « la mise en place d'une pompe à chaleur » de type air/eau, eau/eau ou sol/eau.",
      },
      {
        id: 'pac_marque_ref',
        label: 'PAC (BAR-TH-171) · Marque et référence de la pompe à chaleur',
        hint: 'Telles qu’indiquées dans la fiche EPREL (https://eprel.ec.europa.eu/screen/product/spaceheaters).',
      },
      {
        id: 'pac_usage',
        label: 'PAC (BAR-TH-171) · Usage de la pompe à chaleur',
        hint: '« Chauffage » ou « Chauffage et eau chaude sanitaire », écrit en toutes lettres.',
      },
      { id: 'pac_surface', label: 'PAC (BAR-TH-171) · Surface chauffée par la PAC', hint: 'Surface chauffée en m².' },
      { id: 'pac_temperature', label: 'PAC (BAR-TH-171) · Température', hint: 'Basse, moyenne ou haute température.' },
      {
        id: 'pac_etas',
        label: 'PAC (BAR-TH-171) · ETAS avec mention réglementaire',
        hint: "ETAS accompagné de la mention « calculé selon le règlement (EU) n°813/2013 de la commission du 2 août 2013 ». Relever la valeur de l'ETAS : elle est à vérifier selon la grille des seuils.",
      },
      { id: 'regul_marque_ref', label: 'PAC (BAR-TH-171) · Marque et référence du régulateur', hint: '' },
      { id: 'regul_classe', label: 'PAC (BAR-TH-171) · Classe du régulateur', hint: 'Classe du régulateur (IV à VIII) indiquée sur la facture.' },
      {
        id: 'depose_chaudiere',
        label: "PAC (BAR-TH-171) · Dépose de l'ancienne chaudière",
        hint: "La facture doit mentionner la dépose de l'ancienne chaudière fonctionnant au gaz, au fioul ou au charbon.",
      },

      // Prime et montants
      { id: 'total_ht', label: 'Prime · Total HT', hint: '' },
      { id: 'tva', label: 'Prime · TVA', hint: 'Taux et montant de TVA.' },
      { id: 'total_ttc', label: 'Prime · Total TTC', hint: '' },
      { id: 'prime_cee', label: 'Prime · Prime CEE', hint: 'Montant de la prime CEE indiqué sur la facture.' },
      { id: 'reste_a_charge', label: 'Prime · Reste à charge', hint: 'Total TTC moins la prime CEE.' },
      {
        id: 'mention_cee',
        label: 'Prime · Encadré mention CEE Drapo',
        hint:
          'La mention doit être dactylographiée INTÉGRALEMENT, dans la même taille de caractères que le corps de la facture. Texte attendu : « ' +
          MENTION_CEE_DRAPO +
          ' »',
      },
    ],
    exempleMail: '',
  },
}

const PDF_JS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'
const PDF_WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'
const MAX_LOCAL_PAGES = 20
const MAX_IMAGES_REVIEW = 4
const MAX_IMAGES_BENEF = 2
const TEXT_BUDGET = 48000

type ItemResult = { status?: 'c' | 'nc' | 'na' | null; value?: string; comment?: string; origin?: 'claude' | 'human'; touchedAfterClaude?: boolean }
type PageImage = { blob: Blob; url: string }
type FileEntry = { uid: string; name: string; status: 'loading' | 'ready' | 'error'; error?: string; text?: string; pages: PageImage[] }
type DocCheck = { ok: boolean; remark: string } | null
type SessionState = {
  files: FileEntry[]
  results: Record<string, ItemResult>
  docCheck: DocCheck
  mail: string
  mailBusy: boolean
  // Caractéristiques du dossier relevées sur la pièce (code cee_champs → valeur)
  champs: Record<string, string>
}

type ChampLite = { code: string; libelle: string; groupe: string; type: ChampType; options: string[]; sources: string[]; ordre: number }
type StatutLite = { code: string; numero: number | null; libelle: string }
type ControleLite = { id: string; passage: number | null; verdict: string; controle_le: string; controle_par: string | null; nb_non_conformes: number }

type DossierLite = {
  id: string
  reference: string
  pro_raison_sociale: string
  numero_tiers: string | null
  beneficiaire_nom: string | null
  chantier_nom: string
  statut: string
  statut_cee: string | null
  etat: string
}
type EtapeLite = { code: string; ordre: number; libelle: string }
type PieceTypeLite = { code: string; libelle: string; etape_code: string }
type LinkState = { dossierId: string | null; mode: 'auto' | 'manuel' | null; candidats: string[] }
type SaveState = { busy: boolean; note: string; tone: 'info' | 'err'; savedDossierId: string | null }

function emptySession(): SessionState {
  return { files: [], results: {}, docCheck: null, mail: '', mailBusy: false, champs: {} }
}
function emptyLink(): LinkState {
  return { dossierId: null, mode: null, candidats: [] }
}
function emptySave(): SaveState {
  return { busy: false, note: '', tone: 'info', savedDossierId: null }
}

function newId(): string {
  return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
}

function blobToDataURL(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('Lecture du fichier impossible.'))
    reader.readAsDataURL(blob)
  })
}

function computeCounts(list: ChecklistItem[], results: Record<string, ItemResult>) {
  const c = { c: 0, nc: 0, na: 0, todo: 0 }
  for (const it of list) {
    const st = results[it.id]?.status
    if (st) c[st]++
    else c.todo++
  }
  return c
}

function errCopy(code?: string, fallback?: string): string {
  switch (code) {
    case 'not_configured':
      return "La relecture automatique n'est pas configurée sur ce serveur."
    case 'quota':
      return "Le compte IA utilisé par cette application n'a plus de quota. Contactez l'administrateur."
    case 'rate_limited':
      return "Limite d'utilisation atteinte. Réessayez dans quelques minutes."
    case 'forbidden':
      return 'Accès non autorisé.'
    default:
      return fallback || 'La relecture a échoué (problème de connexion). Réessayez.'
  }
}

// Normalisation pour l'appairage sur le nom (accents, casse, ponctuation).
function norm(s: string | null | undefined): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function nomsCorrespondent(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = norm(a)
  const nb = norm(b)
  if (!na || !nb) return false
  if (na.includes(nb) || nb.includes(na)) return true
  const ta = na.split(' ').filter((x) => x.length > 2)
  const tb = new Set(nb.split(' ').filter((x) => x.length > 2))
  const communs = ta.filter((x) => tb.has(x))
  return communs.length >= 2 || (communs.length === 1 && (ta.length === 1 || tb.size === 1))
}

// Pros proches : un mot significatif commun (formes juridiques ignorées)
const MOTS_PRO_IGNORES = new Set(['sarl', 'sas', 'sasu', 'eurl', 'ets', 'etablissements', 'entreprise', 'societe', 'ste', 'groupe'])
function prosCorrespondent(a: string | null | undefined, b: string | null | undefined): boolean {
  const ta = norm(a).split(' ').filter((x) => x.length > 2 && !MOTS_PRO_IGNORES.has(x))
  const tb = new Set(norm(b).split(' ').filter((x) => x.length > 2 && !MOTS_PRO_IGNORES.has(x)))
  return ta.some((x) => tb.has(x))
}

// Attente du chargement de pdf.js (le script est injecté après l'hydratation :
// un PDF déposé dans la seconde qui suit l'affichage échouait auparavant).
async function waitPdfJs(): Promise<any> {
  for (let i = 0; i < 60; i++) {
    const lib = (window as any).pdfjsLib
    if (lib) {
      if (!lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL
      return lib
    }
    await new Promise((r) => window.setTimeout(r, 250))
  }
  throw new Error('Lecteur PDF indisponible (rechargez la page).')
}

function parType<T>(fabrique: () => T): Record<TypePieceId, T> {
  return {
    cadre_contribution: fabrique(),
    avis_imposition: fabrique(),
    note_dimensionnement: fabrique(),
    devis: fabrique(),
    facture: fabrique(),
  }
}

export default function ControlePiecesCeePage() {
  const router = useRouter()
  const { rights, email, loading: accessLoading } = useAccess()

  // Accès confirmé une fois pour toutes : les rechargements ultérieurs
  // d'AccessContext (rafraîchissement de session au retour de focus) ne
  // doivent plus démonter la page, sinon le champ fichier disparaît pendant
  // que la fenêtre de sélection est ouverte.
  const [accesAccorde, setAccesAccorde] = useState(false)
  useEffect(() => {
    if (accessLoading) return
    if (rights.can_financement) setAccesAccorde(true)
    else router.replace('/unauthorized')
  }, [accessLoading, rights.can_financement, router])

  const [pdfReady, setPdfReady] = useState(false)
  const [current, setCurrent] = useState<TypePieceId>('note_dimensionnement')
  const [checklists, setChecklists] = useState<Partial<Record<TypePieceId, { items: ChecklistItem[]; exempleMail: string }>>>({})
  const [checklistsError, setChecklistsError] = useState(false)
  const [sessions, setSessions] = useState<Record<TypePieceId, SessionState>>(() => parType(emptySession))
  const [benef, setBenef] = useState('')
  const [benefAuto, setBenefAuto] = useState(false)
  const [benefBusy, setBenefBusy] = useState(false)
  const [benefMsg, setBenefMsg] = useState<{ text: string; suggestion?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [runNote, setRunNote] = useState('')
  const [runNoteTone, setRunNoteTone] = useState<'info' | 'warn' | 'err'>('info')
  const [toastMsg, setToastMsg] = useState('')
  const [dragging, setDragging] = useState(false)
  const [dropDebug, setDropDebug] = useState('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [draftItems, setDraftItems] = useState<ChecklistItem[]>([])
  const [draftExample, setDraftExample] = useState('')
  const [editorSaving, setEditorSaving] = useState(false)
  const [editorError, setEditorError] = useState('')

  // Rattachement au dossier
  const [dossiers, setDossiers] = useState<DossierLite[]>([])
  const [dossiersError, setDossiersError] = useState('')
  const [etapes, setEtapes] = useState<EtapeLite[]>([])
  const [pieceTypes, setPieceTypes] = useState<PieceTypeLite[]>([])
  const [links, setLinks] = useState<Record<TypePieceId, LinkState>>(() => parType(emptyLink))
  const [saves, setSaves] = useState<Record<TypePieceId, SaveState>>(() => parType(emptySave))

  // Caractéristiques du dossier (registre cee_champs), statuts CEGECLIM,
  // valeurs actuelles du dossier rattaché et contrôles déjà enregistrés.
  const [registre, setRegistre] = useState<ChampLite[]>([])
  const [statutsCee, setStatutsCee] = useState<StatutLite[]>([])
  const [valeursDossier, setValeursDossier] = useState<Record<string, string>>({})
  const [controlesPrecedents, setControlesPrecedents] = useState<ControleLite[]>([])
  const dossierDemandeRef = useRef<string | null>(null)

  const benefKeyRef = useRef<Partial<Record<TypePieceId, string>>>({})
  const benefRef = useRef('')
  const benefAutoRef = useRef(false)
  const toastTimerRef = useRef<number | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  // Type de pièce à enregistrer automatiquement après la relecture IA
  const [autoSave, setAutoSave] = useState<TypePieceId | null>(null)
  // Écarts non acceptés du dossier, relus après l'enregistrement d'un contrôle
  const [ecartsDossier, setEcartsDossier] = useState<{ dossierId: string; liste: Array<{ libelle: string; sources: Array<{ source: string; valeur: string | null; ko?: boolean }> }> } | null>(null)

  useEffect(() => {
    benefRef.current = benef
  }, [benef])

  // Empêche le navigateur d'ouvrir le fichier si le dépôt tombe hors de la zone.
  useEffect(() => {
    const block = (e: DragEvent) => {
      e.preventDefault()
    }
    document.addEventListener('dragover', block)
    document.addEventListener('drop', block)
    return () => {
      document.removeEventListener('dragover', block)
      document.removeEventListener('drop', block)
    }
  }, [])
  useEffect(() => {
    benefAutoRef.current = benefAuto
  }, [benefAuto])

  function customItems(t: TypePieceId): ChecklistItem[] {
    return checklists[t]?.items || []
  }
  function usingDefaults(t: TypePieceId): boolean {
    return customItems(t).length === 0
  }
  function items(t: TypePieceId): ChecklistItem[] {
    const c = customItems(t)
    return c.length ? c : DEFAULT_CHECKLISTS[t].items
  }
  function typeOf(t: TypePieceId): TypeMeta {
    return TYPES.find((x) => x.id === t)!
  }
  function sess(t: TypePieceId): SessionState {
    return sessions[t] || emptySession()
  }

  function updateSession(t: TypePieceId, updater: (s: SessionState) => SessionState) {
    setSessions((prev) => ({ ...prev, [t]: updater(prev[t] || emptySession()) }))
  }
  function updateLink(t: TypePieceId, updater: (l: LinkState) => LinkState) {
    setLinks((prev) => ({ ...prev, [t]: updater(prev[t] || emptyLink()) }))
  }
  function updateSave(t: TypePieceId, updater: (s: SaveState) => SaveState) {
    setSaves((prev) => ({ ...prev, [t]: updater(prev[t] || emptySave()) }))
  }

  function toast(msg: string) {
    setToastMsg(msg)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToastMsg(''), 2200)
  }

  // Chargement de la checklist partagée (table cee_controle_checklists,
  // protégée par la même RLS peut_acceder_financement() que le reste du
  // module CEE). Si la lecture échoue, l'outil reste utilisable avec les
  // checklists par défaut définies plus haut.
  useEffect(() => {
    let cancelled = false
    async function load() {
      const { data, error } = await supabase.from('cee_controle_checklists').select('type_piece, items, exemple_mail')
      if (cancelled) return
      if (error) {
        setChecklistsError(true)
        return
      }
      const map: Partial<Record<TypePieceId, { items: ChecklistItem[]; exempleMail: string }>> = {}
      for (const row of data || []) {
        const t = row.type_piece as TypePieceId
        if (!TYPES.some((x) => x.id === t)) continue
        const rawItems = Array.isArray(row.items) ? row.items : []
        map[t] = {
          items: rawItems
            .filter((x: any) => x && x.id && x.label)
            .map((x: any) => ({ id: String(x.id), label: String(x.label), hint: x.hint ? String(x.hint) : '' })),
          exempleMail: String(row.exemple_mail || ''),
        }
      }
      setChecklists(map)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  // Dossiers ouverts, étapes et types de pièces (pour le rattachement).
  async function chargerDossiers() {
    const [{ data: dData, error: dErr }, { data: eData }, { data: pData }] = await Promise.all([
      supabase
        .from('cee_dossiers')
        .select('id, reference, pro_raison_sociale, numero_tiers, beneficiaire_nom, chantier_nom, statut, statut_cee, etat')
        .eq('cloture', false)
        .order('modifie_le', { ascending: false }),
      supabase.from('cee_etapes').select('code, ordre, libelle').eq('actif', true).order('ordre', { ascending: true }),
      supabase.from('cee_pieces_types').select('code, libelle, etape_code'),
    ])
    if (dErr) setDossiersError(dErr.message)
    else setDossiersError('')
    setDossiers((dData || []) as DossierLite[])
    setEtapes((eData || []) as EtapeLite[])
    setPieceTypes((pData || []) as PieceTypeLite[])
  }
  useEffect(() => {
    void chargerDossiers()
  }, [])

  useEffect(() => {
    let annule = false
    async function load() {
      const [{ data: c }, { data: st }] = await Promise.all([
        supabase.from('cee_champs').select('code, libelle, groupe, type, options, sources, ordre').order('ordre', { ascending: true }),
        supabase.from('cee_statuts').select('code, numero, libelle').order('ordre', { ascending: true }),
      ])
      if (annule) return
      setRegistre(((c || []) as ChampLite[]).map((x) => ({ ...x, options: x.options || [], sources: x.sources || [] })))
      setStatutsCee((st || []) as StatutLite[])
    }
    void load()
    return () => {
      annule = true
    }
  }, [])

  // Ouverture depuis la fiche dossier : ?dossier=<id>&type=<type de pièce>
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    const t = sp.get('type')
    /* eslint-disable react-hooks/set-state-in-effect -- lecture unique de l'URL au montage */
    if (t && TYPES.some((x) => x.id === t)) setCurrent(t as TypePieceId)
    /* eslint-enable react-hooks/set-state-in-effect */
    dossierDemandeRef.current = sp.get('dossier')
  }, [])
  useEffect(() => {
    const id = dossierDemandeRef.current
    if (!id || !dossiers.some((d) => d.id === id)) return
    dossierDemandeRef.current = null
    const d = dossiers.find((x) => x.id === id)!
    setLinks((prev) => {
      const next = { ...prev }
      for (const t of TYPES) next[t.id] = { dossierId: id, mode: 'manuel', candidats: [] }
      return next
    })
    if (d.beneficiaire_nom && !benefRef.current.trim()) setBenef(d.beneficiaire_nom)
  }, [dossiers])

  function champsDuType(t: TypePieceId): ChampLite[] {
    return registre.filter((c) => c.sources.includes(t))
  }

  // Valeurs actuelles du dossier rattaché et contrôles déjà enregistrés pour
  // ce type de pièce (recontrôle d'une pièce corrigée).
  const dossierLieId = links[current]?.dossierId || null
  useEffect(() => {
    let annule = false
    async function load() {
      if (!dossierLieId) {
        setValeursDossier({})
        setControlesPrecedents([])
        return
      }
      const codes = registre.filter((c) => c.sources.includes(current)).map((c) => c.code)
      const [{ data: d }, { data: c }] = await Promise.all([
        codes.length ? supabase.from('cee_dossiers').select(codes.join(',')).eq('id', dossierLieId).maybeSingle() : Promise.resolve({ data: null }),
        supabase
          .from('cee_controles')
          .select('id, passage, verdict, controle_le, controle_par, nb_non_conformes')
          .eq('dossier_id', dossierLieId)
          .eq('type_piece', current)
          .order('controle_le', { ascending: false }),
      ])
      if (annule) return
      const vals: Record<string, string> = {}
      const row = (d || {}) as unknown as Record<string, unknown>
      for (const code of codes) vals[code] = valeurEnTexte(row[code])
      setValeursDossier(vals)
      setControlesPrecedents((c || []) as ControleLite[])
    }
    void load()
    return () => {
      annule = true
    }
  }, [dossierLieId, current, registre, saves[current]?.savedDossierId])

  function etapeLibelle(code: string): string {
    return etapes.find((e) => e.code === code)?.libelle || code
  }
  function pieceTypeFor(t: TypePieceId): PieceTypeLite | undefined {
    for (const groupe of MOTS_CLES_PIECE[t]) {
      const found = pieceTypes.find((p) => {
        const hay = norm(p.code) + ' ' + norm(p.libelle)
        return groupe.every((k) => hay.includes(k))
      })
      if (found) return found
    }
    return undefined
  }
  function etapeFor(t: TypePieceId): string {
    const code = codePiecePour(t, null)
    return pieceTypes.find((p) => p.code === code)?.etape_code || pieceTypeFor(t)?.etape_code || ETAPE_PAR_TYPE[t]
  }
  function statutLibelle(code: string | null | undefined): string {
    const s = statutsCee.find((x) => x.code === code)
    if (!s) return code || ''
    return s.numero !== null ? `${s.numero} · ${s.libelle}` : s.libelle
  }

  // Nom du pro lu sur la pièce active (clé client final + pro)
  const proLuCourant = sessions[current]?.champs?.pro_raison_sociale || ''

  // Appairage automatique : dès qu'un nom de bénéficiaire est connu (lu ou
  // saisi) et qu'aucun dossier n'a été choisi à la main, on cherche un
  // dossier ouvert dont le bénéficiaire ou le chantier correspond.
  useEffect(() => {
    const t = current
    const l = links[t]
    if (l.mode === 'manuel') return
    const name = benef.trim()
    if (!name || !dossiers.length) {
      if (l.dossierId || l.candidats.length) updateLink(t, () => emptyLink())
      return
    }
    // Clé client final + pro : le pro lu sur la pièce restreint les correspondances
    const proLu = proLuCourant.trim()
    const surNom = dossiers.filter((d) => nomsCorrespondent(d.beneficiaire_nom, name) || nomsCorrespondent(d.chantier_nom, name))
    const matches = proLu ? surNom.filter((d) => prosCorrespondent(d.pro_raison_sociale, proLu)) : surNom
    const etape = etapeFor(t)
    const surEtape = matches.filter((d) => d.statut === etape)
    const retenu = matches.length === 1 ? matches[0] : surEtape.length === 1 ? surEtape[0] : null
    const nextIds = matches.map((d) => d.id)
    const same = l.dossierId === (retenu?.id || null) && l.candidats.join('|') === nextIds.join('|')
    if (same) return
    updateLink(t, () => ({ dossierId: retenu?.id || null, mode: retenu ? 'auto' : null, candidats: nextIds }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [benef, dossiers, pieceTypes, current, proLuCourant])

  // --- Fichiers -----------------------------------------------------------

  async function preparePdf(file: File): Promise<{ text: string; pages: PageImage[] }> {
    const pdfjsLib = await waitPdfJs()
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
    const texts: string[] = []
    const pages: PageImage[] = []
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i)
      const tc = await page.getTextContent()
      texts.push(`--- Page ${i} ---\n` + tc.items.map((it: any) => it.str + (it.hasEOL ? '\n' : ' ')).join(''))
      if (pages.length < MAX_LOCAL_PAGES) {
        const vp1 = page.getViewport({ scale: 1 })
        const scale = Math.min(2.2, 1500 / vp1.width)
        const vp = page.getViewport({ scale })
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(vp.width)
        canvas.height = Math.round(vp.height)
        const ctx = canvas.getContext('2d')!
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        await page.render({ canvasContext: ctx, viewport: vp }).promise
        const blob: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b as Blob), 'image/jpeg', 0.82))
        pages.push({ blob, url: URL.createObjectURL(blob) })
      }
    }
    let text = texts.join('\n').replace(/[ \t]+/g, ' ').trim()
    if (text.replace(/--- Page \d+ ---/g, '').trim().length < 20) text = ''
    return { text, pages }
  }

  async function prepareImage(file: File): Promise<{ text: string; pages: PageImage[] }> {
    if (!/^image\//.test(file.type)) throw new Error('Format non pris en charge (PDF, JPG ou PNG).')
    return { text: '', pages: [{ blob: file, url: URL.createObjectURL(file) }] }
  }

  function addFiles(list: FileList | File[] | null, source: 'clic' | 'dépôt') {
    const files = list ? Array.from(list) : []
    if (!files.length) {
      setDropDebug(`${source} : aucun fichier reçu.`)
      return
    }
    setDropDebug(`${source} : ${files.length} fichier${files.length > 1 ? 's' : ''} reçu${files.length > 1 ? 's' : ''} (${files.map((f) => f.name).join(', ')}).`)
    const t = current
    const entries: FileEntry[] = files.map((f) => ({ uid: newId(), name: f.name, status: 'loading', pages: [] }))
    updateSession(t, (s) => ({ ...s, files: [...s.files, ...entries] }))
    setRunNote('')

    files.forEach((file, idx) => {
      const uid = entries[idx].uid
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
      const job = isPdf ? preparePdf(file) : prepareImage(file)
      job
        .then(({ text, pages }) => {
          updateSession(t, (s) => ({ ...s, files: s.files.map((f) => (f.uid === uid ? { ...f, status: 'ready' as const, text, pages } : f)) }))
        })
        .catch((err: any) => {
          updateSession(t, (s) => ({ ...s, files: s.files.map((f) => (f.uid === uid ? { ...f, status: 'error' as const, error: err?.message || 'Fichier illisible' } : f)) }))
        })
    })
  }

  function removeFile(t: TypePieceId, index: number) {
    updateSession(t, (s) => {
      const f = s.files[index]
      f?.pages.forEach((p) => URL.revokeObjectURL(p.url))
      const files = s.files.slice()
      files.splice(index, 1)
      return { ...s, files }
    })
  }

  function allPages(t: TypePieceId): PageImage[] {
    return sess(t).files.flatMap((f) => f.pages)
  }
  function filesReady(t: TypePieceId): boolean {
    const s = sess(t)
    return s.files.length > 0 && s.files.every((f) => f.status === 'ready') && allPages(t).length > 0
  }

  // --- Bénéficiaire ---------------------------------------------------------
  // Déclenchement automatique dès que les fichiers du type actif sont prêts
  // (sauf si l'utilisateur a déjà saisi un nom à la main) ; la clé de garde
  // évite de relancer l'appel pour un même jeu de fichiers.

  useEffect(() => {
    const t = current
    const s = sessions[t]
    if (!s || benefBusy || busy) return
    if (!(s.files.length > 0 && s.files.every((f) => f.status === 'ready') && s.files.some((f) => f.pages.length > 0))) return
    if (benef.trim() && !benefAuto) return
    const key = s.files.map((f) => f.name + ':' + f.pages.length).join('|')
    if (benefKeyRef.current[t] === key) return
    benefKeyRef.current[t] = key
    void detectBenef(t, s)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, sessions, benef, benefAuto, busy, benefBusy])

  async function detectBenef(t: TypePieceId, s: SessionState) {
    setBenefBusy(true)
    setBenefMsg({ text: 'Recherche du nom dans le document…' })
    try {
      const images = await Promise.all(allPages(t).slice(0, MAX_IMAGES_BENEF).map((p) => blobToDataURL(p.blob)))
      const text = s.files.map((f) => f.text).filter(Boolean).join('\n').slice(0, 6000)
      const res = await fetch('/api/financement/controle-pieces/detect-benef', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, typePiece: t, text, images }),
      })
      const out = await res.json().catch(() => null)
      if (!res.ok) throw new Error(errCopy(out?.code, out?.error))
      const name = String(out?.beneficiaire || '').trim()
      if (!name) {
        setBenefMsg({ text: 'Aucun nom de bénéficiaire trouvé dans le document.' })
        return
      }
      const currentBenef = benefRef.current.trim()
      if (currentBenef && !benefAutoRef.current) {
        if (currentBenef.toLowerCase() !== name.toLowerCase()) setBenefMsg({ text: `Le document indique « ${name} ».`, suggestion: name })
        else setBenefMsg(null)
        return
      }
      setBenef(name)
      setBenefAuto(true)
      setBenefMsg({ text: out?.confiance === 'basse' ? 'Lecture incertaine : vérifiez le nom.' : 'Lu dans le document — vérifiez-le si besoin.' })
    } catch {
      setBenefMsg({ text: 'Nom non détecté : saisissez-le à la main.' })
    } finally {
      setBenefBusy(false)
    }
  }

  // --- Relecture par IA -------------------------------------------------

  async function runReview() {
    if (busy) return
    const t = current
    const list = items(t)
    if (!list.length) return
    setBusy(true)
    setRunNote("L'IA lit le document point par point…")
    setRunNoteTone('info')
    abortRef.current = new AbortController()
    try {
      const s = sess(t)
      const images = await Promise.all(allPages(t).slice(0, MAX_IMAGES_REVIEW).map((p) => blobToDataURL(p.blob)))
      let text = s.files.map((f) => (f.text ? `### ${f.name}\n${f.text}` : '')).filter(Boolean).join('\n\n')
      if (text.length > TEXT_BUDGET) text = text.slice(0, TEXT_BUDGET) + '\n[… texte tronqué]'

      const res = await fetch('/api/financement/controle-pieces/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abortRef.current.signal,
        body: JSON.stringify({
          email,
          typePiece: t,
          beneficiaire: benef.trim(),
          items: list,
          text,
          images,
          champs: champsDuType(t).map((c) => ({ code: c.code, libelle: c.libelle, type: c.type, options: c.options })),
        }),
      })
      const out = await res.json().catch(() => null)
      if (!res.ok) throw new Error(errCopy(out?.code, out?.error))

      const known = new Set(list.map((i) => i.id))
      let n = 0
      const results: Record<string, ItemResult> = { ...sess(t).results }
      for (const p of out.points || []) {
        if (!known.has(p.id)) continue
        results[p.id] = { status: p.statut || null, value: p.valeur || '', comment: p.commentaire || '', origin: 'claude' }
        n++
      }
      const champsLus: Record<string, string> = {}
      for (const [k, v] of Object.entries((out.champs || {}) as Record<string, unknown>)) {
        const val = valeurEnTexte(v).trim()
        if (val) champsLus[k] = val
      }
      updateSession(t, (prev) => ({
        ...prev,
        results,
        champs: { ...prev.champs, ...champsLus },
        docCheck: { ok: out.document_correspond !== false, remark: out.remarque_document || '' },
        mail: '',
      }))
      updateSave(t, () => emptySave())

      const aiBenef = String(out.beneficiaire || '').trim()
      if (aiBenef && (!benefRef.current.trim() || benefAutoRef.current)) {
        setBenef(aiBenef)
        setBenefAuto(true)
      }

      setRunNote(
        n
          ? `Relecture terminée : ${n} point${n > 1 ? 's' : ''} pré-rempli${n > 1 ? 's' : ''}${Object.keys(champsLus).length ? `, ${Object.keys(champsLus).length} caractéristique(s) relevée(s)` : ''}. Vérifiez et corrigez si besoin.`
          : "L'IA n'a renvoyé aucun point exploitable. Réessayez ou remplissez à la main."
      )
      setRunNoteTone(n ? 'info' : 'warn')
      if (n) setAutoSave(t)
    } catch (e: any) {
      const cancelled = e?.name === 'AbortError'
      setRunNote(cancelled ? 'Relecture arrêtée.' : e?.message || 'La relecture a échoué (problème de connexion). Réessayez.')
      setRunNoteTone(cancelled ? 'info' : 'err')
    } finally {
      setBusy(false)
      abortRef.current = null
    }
  }

  function stopReview() {
    abortRef.current?.abort()
  }

  function setItemStatus(t: TypePieceId, id: string, v: 'c' | 'nc' | 'na') {
    updateSession(t, (s) => {
      const prevR = s.results[id] || {}
      const wasClaude = prevR.origin === 'claude' || prevR.touchedAfterClaude
      const nextStatus = prevR.status === v ? null : v
      const next: ItemResult = { ...prevR, status: nextStatus, origin: 'human', touchedAfterClaude: wasClaude ? true : prevR.touchedAfterClaude }
      return { ...s, results: { ...s.results, [id]: next } }
    })
    updateSave(t, (sv) => (sv.savedDossierId ? emptySave() : sv))
  }

  function setItemComment(t: TypePieceId, id: string, comment: string) {
    updateSession(t, (s) => {
      const prevR = s.results[id] || {}
      const wasClaude = prevR.origin === 'claude'
      const next: ItemResult = { ...prevR, comment, origin: wasClaude ? 'human' : prevR.origin, touchedAfterClaude: wasClaude ? true : prevR.touchedAfterClaude }
      return { ...s, results: { ...s.results, [id]: next } }
    })
  }

  // --- Mail ---------------------------------------------------------------

  function fallbackMail(t: TypePieceId): string {
    const meta = typeOf(t)
    const r = sess(t).results
    const nc = items(t).filter((it) => r[it.id]?.status === 'nc')
    const dossier = benef.trim() ? ` du dossier ${benef.trim()}` : ''
    if (!nc.length) return `Bonjour,\n\n${meta.the}${dossier} est conforme, merci.\n\nBien cordialement`
    const lines = nc.map((it) => `- ${r[it.id]?.comment || `Il manque : ${it.label}`}`).join('\n')
    return `Bonjour,\n\n${meta.the}${dossier} contient les erreurs suivantes :\n\n${lines}\n\nPouvez-vous nous renvoyer la version corrigée ${meta.of} afin que l'on puisse finaliser l'envoi du dossier ?\n\nMerci d'avance.\n\nBien cordialement`
  }

  async function generateMail() {
    const t = current
    const list = items(t)
    if (!list.length) return
    updateSession(t, (s) => ({ ...s, mailBusy: true }))
    try {
      const r = sess(t).results
      const nonConformes = list.filter((it) => r[it.id]?.status === 'nc').map((it) => ({ label: it.label, valeur: r[it.id]?.value, commentaire: r[it.id]?.comment }))
      const conformes = list.filter((it) => r[it.id]?.status === 'c').map((it) => ({ label: it.label }))
      const res = await fetch('/api/financement/controle-pieces/mail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          typePiece: t,
          beneficiaire: benef.trim(),
          nonConformes,
          conformes,
          exempleMail: checklists[t]?.exempleMail || '',
          docCheck: sess(t).docCheck,
        }),
      })
      const out = await res.json().catch(() => null)
      if (!res.ok || !out?.mail) throw new Error('échec')
      updateSession(t, (s) => ({ ...s, mail: out.mail, mailBusy: false }))
    } catch {
      updateSession(t, (s) => ({ ...s, mail: fallbackMail(t), mailBusy: false }))
    }
  }

  async function copyMail() {
    try {
      await navigator.clipboard.writeText(sess(current).mail)
      toast('Texte copié')
    } catch {
      toast('Impossible de copier automatiquement')
    }
  }

  // Enregistrement automatique après la relecture IA (états à jour au rendu suivant)
  useEffect(() => {
    if (!autoSave || autoSave !== current) return
    setAutoSave(null)
    void enregistrerControle(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSave, current])

  // --- Capitalisation du contrôle dans le dossier -------------------------

  async function enregistrerControle(automatique = false) {
    const t = current
    const link = links[t]
    let dossierId = link.dossierId
    if (saves[t].busy) return
    if (!dossierId && !CREATION_AUTOMATIQUE.has(t)) {
      if (DOSSIER_EXISTANT_OBLIGATOIRE.has(t)) {
        updateSave(t, (sv) => ({ ...sv, note: `${typeOf(t).the} doit être rattachée à un dossier existant : choisissez-le dans la liste.`, tone: 'err' }))
      }
      return
    }
    if (dossierId && !dossiers.some((d) => d.id === dossierId)) {
      updateSave(t, (sv) => ({ ...sv, note: 'Le dossier sélectionné n’existe plus ou est clôturé : choisissez un dossier ouvert.', tone: 'err' }))
      return
    }
    const meta = typeOf(t)
    const list = items(t)
    const s = sess(t)
    const r = s.results
    const counts = computeCounts(list, r)
    if (counts.todo === list.length) {
      updateSave(t, (sv) => ({ ...sv, note: 'Renseignez au moins un point avant d’enregistrer le contrôle.', tone: 'err' }))
      return
    }
    updateSave(t, () => ({ busy: true, note: 'Enregistrement du contrôle…', tone: 'info', savedDossierId: null }))

    // Devis / note de dimensionnement sans dossier : recherche sur la clé
    // client final + pro parmi les dossiers non clôturés, sinon création.
    let dossierCree: { id: string; reference: string; statut_cee: string | null } | null = null
    if (!dossierId) {
      const lues: Record<string, string> = {}
      for (const [k, v] of Object.entries(s.champs)) if (v.trim()) lues[k] = v.trim()
      const { data: dp, error: dpErr } = await supabase.rpc('cee_dossier_depuis_piece', { p_type: t, p_beneficiaire: benef.trim() || null, p_valeurs: lues })
      const res = (dp || {}) as { ok?: boolean; cree?: boolean; id?: string; reference?: string; statut_cee?: string; message?: string; candidats?: Array<{ id: string }> }
      if (dpErr || !res.ok || !res.id) {
        if (res.candidats?.length) updateLink(t, (l) => ({ ...l, candidats: res.candidats!.map((c) => c.id) }))
        updateSave(t, () => ({ busy: false, tone: 'err', savedDossierId: null, note: dpErr?.message || res.message || 'Dossier introuvable : choisissez-le dans la liste.' }))
        return
      }
      dossierId = res.id
      if (res.cree) dossierCree = { id: res.id, reference: res.reference || '', statut_cee: res.statut_cee || 's00' }
      updateLink(t, () => ({ dossierId: res.id!, mode: 'auto', candidats: [res.id!] }))
    }

    const now = new Date().toISOString()
    const verdict: 'conforme' | 'non_conforme' | 'incomplet' = counts.nc > 0 ? 'non_conforme' : counts.todo > 0 ? 'incomplet' : 'conforme'
    const nc = list.filter((it) => r[it.id]?.status === 'nc')
    const resultats = list.map((it) => ({
      id: it.id,
      label: it.label,
      statut: r[it.id]?.status || null,
      valeur: r[it.id]?.value || '',
      commentaire: r[it.id]?.comment || '',
      origine: r[it.id]?.origin || null,
    }))
    const pointsNc = nc.map((it) => `${it.label}${r[it.id]?.comment ? ` — ${r[it.id]?.comment}` : ''}`)
    const dossierCible = dossiers.find((x) => x.id === dossierId) || (dossierCree ? { reference: dossierCree.reference, statut_cee: dossierCree.statut_cee } : undefined)
    const codePiece = codePiecePour(t, dossierCible?.statut_cee)
    const pieceType = pieceTypes.find((p) => p.code === codePiece) || pieceTypeFor(t)
    // Caractéristiques relevées sur la pièce (uniquement celles du registre pour ce type)
    const codesType = new Set(champsDuType(t).map((c) => c.code))
    const valeursReleves: Record<string, string> = {}
    for (const [k, v] of Object.entries(s.champs)) if (codesType.has(k) && v.trim()) valeursReleves[k] = v.trim()

    try {
      // 1. Trace du contrôle (numéro de passage et contrôle remplacé posés en base)
      const { data: ctrl, error: ctrlErr } = await supabase
        .from('cee_controles')
        .insert({
        dossier_id: dossierId,
        type_piece: t,
        etape_code: etapeFor(t),
        beneficiaire: benef.trim() || null,
        fichiers: s.files.map((f) => f.name),
        resultats,
        document_correspond: s.docCheck ? s.docCheck.ok : null,
        remarque_document: s.docCheck?.remark || null,
        nb_conformes: counts.c,
        nb_non_conformes: counts.nc,
        nb_na: counts.na,
        nb_sans_statut: counts.todo,
        verdict,
        mail: s.mail || null,
        appairage_mode: link.mode,
        controle_le: now,
        controle_par: email || null,
        valeurs: valeursReleves,
        })
        .select('id, passage, controle_precedent_id')
        .single()
      if (ctrlErr || !ctrl) throw new Error(`cee_controles : ${ctrlErr?.message || 'insertion impossible'}`)
      const controle = ctrl as { id: string; passage: number | null; controle_precedent_id: string | null }

      // 1 bis. Caractéristiques relevées → source « type de pièce » + contrôle de cohérence
      let noteValeurs = ''
      if (Object.keys(valeursReleves).length) {
        const { error: majErr } = await supabase.rpc('cee_maj_champs', {
          p_dossier: dossierId,
          p_valeurs: valeursReleves,
          p_source: t,
          p_controle: controle.id,
        })
        if (majErr) noteValeurs = ` Caractéristiques non enregistrées : ${majErr.message}.`
        else {
          const ecarts = Object.entries(valeursReleves).filter(([k, v]) => {
            const c = registre.find((x) => x.code === k)
            const actuelle = valeursDossier[k] || ''
            return c && actuelle && !valeursEgales(c.type, actuelle, v)
          }).length
          noteValeurs = ` ${Object.keys(valeursReleves).length} caractéristique(s) relevée(s)${ecarts ? `, dont ${ecarts} en écart avec le dossier (à traiter sur la fiche)` : ''}.`
        }
      }

      // 2. Statut de la pièce dans le dossier
      if (pieceType) {
        const { data: existante } = await supabase
          .from('cee_dossier_pieces')
          .select('recue_le, validee_le')
          .eq('dossier_id', dossierId)
          .eq('type_piece', pieceType.code)
          .maybeSingle()
        const statutPiece = verdict === 'conforme' ? 'validee' : verdict === 'non_conforme' ? 'refusee' : 'recue'
        const { error: pieceErr } = await supabase.from('cee_dossier_pieces').upsert(
          {
            dossier_id: dossierId,
            type_piece: pieceType.code,
            statut: statutPiece,
            recue_le: existante?.recue_le || now,
            validee_le: statutPiece === 'validee' ? now : null,
            commentaire: pointsNc.length ? pointsNc.join('\n') : null,
            modifie_le: now,
            modifie_par: email || null,
          },
          { onConflict: 'dossier_id,type_piece' }
        )
        if (pieceErr) throw new Error(`cee_dossier_pieces : ${pieceErr.message}`)
      }

      // 3. Note de dimensionnement : historique dédié
      if (t === 'note_dimensionnement') {
        const contenu = list
          .map((it) => `${it.label} : ${r[it.id]?.status ? STATUS_LABEL[r[it.id]!.status!] : 'non renseigné'}${r[it.id]?.value ? ` (${r[it.id]?.value})` : ''}`)
          .join('\n')
        const { error: noteErr } = await supabase.from('cee_notes_dimensionnement').insert({
          dossier_id: dossierId,
          contenu,
          verdict,
          points_ko: pointsNc,
          mail_correction: s.mail || null,
          fournisseur_ia: 'openai',
          verifie_le: now,
          verifie_par: email || null,
        })
        if (noteErr) console.warn('[controle-pieces] note de dimensionnement non journalisée :', noteErr.message)
      }

      // 4. État et points bloquants du dossier (les points de ce type de pièce
      //    sont remplacés, les autres conservés)
      const { data: d, error: dErr } = await supabase.from('cee_dossiers').select('etat, points_bloquants').eq('id', dossierId).maybeSingle()
      if (dErr || !d) throw new Error(`cee_dossiers : ${dErr?.message || 'dossier introuvable'}`)
      const tag = `[${meta.code}]`
      const anciens = ((d.points_bloquants as string[] | null) || []).filter((p) => !p.startsWith(tag))
      const nouveaux = [...anciens, ...pointsNc.map((p) => `${tag} ${p}`)]
      let etat = d.etat as string
      if (pointsNc.length) etat = 'a_corriger'
      else if (!nouveaux.length && etat === 'a_corriger') etat = 'pret'
      const { error: updErr } = await supabase
        .from('cee_dossiers')
        .update({ points_bloquants: nouveaux, etat, modifie_le: now, modifie_par: email || null })
        .eq('id', dossierId)
      if (updErr) throw new Error(`cee_dossiers : ${updErr.message}`)

      const ref = dossierCree ? `le nouveau dossier ${dossierCree.reference} (créé automatiquement)` : dossierCible?.reference || 'le dossier'
      const precedent = controle.controle_precedent_id ? controlesPrecedents.find((c) => c.id === controle.controle_precedent_id) : null
      const numero = `Contrôle n°${controle.passage ?? '?'}${precedent ? ` (remplace le n°${precedent.passage ?? '?'} du ${new Date(precedent.controle_le).toLocaleDateString('fr-FR')})` : ''}`
      updateSave(t, () => ({
        busy: false,
        tone: 'info',
        savedDossierId: dossierId,
        note:
          (verdict === 'conforme'
            ? `${numero} enregistré sur ${ref} : pièce validée.`
            : verdict === 'non_conforme'
            ? `${numero} enregistré sur ${ref} : ${pointsNc.length} point${pointsNc.length > 1 ? 's' : ''} bloquant${pointsNc.length > 1 ? 's' : ''}, dossier passé « À corriger ».`
            : `${numero} enregistré sur ${ref} (incomplet : ${counts.todo} point${counts.todo > 1 ? 's' : ''} sans statut).`) + noteValeurs,
      }))
      toast(automatique ? 'Contrôle enregistré automatiquement dans le dossier' : 'Contrôle enregistré')
      void chargerDossiers()
      void chargerEcartsDossier(dossierId)
    } catch (e: any) {
      updateSave(t, (sv) => ({ ...sv, busy: false, tone: 'err', note: `Enregistrement impossible — ${e?.message || 'erreur inconnue'}` }))
    }
  }

  async function chargerEcartsDossier(dossierId: string) {
    const { data } = await supabase.rpc('cee_get_coherence', { p_dossier: dossierId })
    const ecarts = ((data as { ecarts?: Array<{ libelle: string; accepte: boolean; sources: Array<{ source: string; valeur: string | null; ko?: boolean }> }> } | null)?.ecarts || []).filter((e) => !e.accepte)
    setEcartsDossier({ dossierId, liste: ecarts.map((e) => ({ libelle: e.libelle, sources: e.sources || [] })) })
  }

  // --- Éditeur de checklist -------------------------------------------

  function openEditor() {
    const base = items(current).map((i) => ({ ...i }))
    setDraftItems(base.length ? base : [{ id: newId(), label: '', hint: '' }])
    setDraftExample(checklists[current]?.exempleMail || '')
    setEditorError('')
    setEditorOpen(true)
  }

  async function saveChecklist() {
    const clean = draftItems.map((d) => ({ id: d.id, label: d.label.trim(), hint: (d.hint || '').trim() })).filter((d) => d.label)
    setEditorSaving(true)
    setEditorError('')
    const { error } = await supabase
      .from('cee_controle_checklists')
      .upsert({ type_piece: current, items: clean, exemple_mail: draftExample.trim(), modifie_le: new Date().toISOString(), modifie_par: email || null }, { onConflict: 'type_piece' })
    setEditorSaving(false)
    if (error) {
      setEditorError(`L'enregistrement a échoué : ${error.message}`)
      return
    }
    setChecklists((prev) => ({ ...prev, [current]: { items: clean, exempleMail: draftExample.trim() } }))
    setEditorOpen(false)
    toast('Checklist enregistrée')
  }

  // --- Rendu ----------------------------------------------------------------

  const etapeCourante = useMemo(() => etapeFor(current), [current, pieceTypes]) // eslint-disable-line react-hooks/exhaustive-deps
  const link = links[current]
  const save = saves[current]
  const dossierLie = link.dossierId ? dossiers.find((d) => d.id === link.dossierId) || null : null
  const candidats = dossiers.filter((d) => link.candidats.includes(d.id))
  const surEtape = dossiers.filter((d) => d.statut === etapeCourante && !link.candidats.includes(d.id))
  const autres = dossiers.filter((d) => d.statut !== etapeCourante && !link.candidats.includes(d.id))
  const dossierObligatoire = DOSSIER_EXISTANT_OBLIGATOIRE.has(current)

  function optionLabel(d: DossierLite): string {
    return `${d.reference} · ${d.pro_raison_sociale}${d.numero_tiers ? ` (${d.numero_tiers})` : ''} · ${d.statut_cee ? statutLibelle(d.statut_cee) : etapeLibelle(d.statut)} · ${ETAT_LABEL[d.etat] || d.etat}`
  }

  if (!accesAccorde) {
    return <div className="min-h-screen bg-[#F4F3F0]" />
  }

  const meta = typeOf(current)
  const list = items(current)
  const s = sess(current)
  const docCheck = s.docCheck
  const counts = computeCounts(list, s.results)
  const canRun = !busy && filesReady(current) && list.length > 0
  const creationAuto = CREATION_AUTOMATIQUE.has(current) && !dossierLie && link.candidats.length <= 1
  const canSave = (!!dossierLie || creationAuto) && !save.busy && list.length > 0 && counts.todo < list.length

  return (
    <div className="min-h-screen bg-[#F4F3F0] pb-16">
      <Script
        src={PDF_JS_URL}
        strategy="afterInteractive"
        onLoad={() => {
          const lib = (window as any).pdfjsLib
          if (lib) lib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL
          setPdfReady(true)
        }}
      />

      {/* Bandeau : couleurs du thème (sombre = inchangé, clair = blanc / encre marine), 16/10/2026 */}
      <header className="border-b border-[color:var(--cg-hdr-border)] bg-[color:var(--cg-hdr-bg)]">
        <div className="mx-auto flex w-full max-w-[1760px] flex-col gap-4 px-4 py-6 md:flex-row md:items-end md:justify-between md:px-8">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[color:var(--cg-fin-kicker)]">Financement CEE · Contrôle qualité</div>
            <h1 className="mt-2 text-[26px] font-bold leading-tight text-[color:var(--cg-hdr-ink)] md:text-[30px]">Relecteur de pièces CEE</h1>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[color:var(--cg-hdr-ink-3)]">
              Déposez la pièce, laissez l&apos;IA faire une première lecture, corrigez ses suggestions, générez le texte du retour à l&apos;artisan, puis enregistrez le contrôle dans le dossier.
            </p>
          </div>
          <button
            type="button"
            onClick={openEditor}
            className="h-10 shrink-0 rounded-xl border border-[color:var(--cg-fin-line)] bg-transparent px-4 text-sm font-medium text-[color:var(--cg-hdr-ink-2)] hover:border-[#9EAD43] hover:text-[color:var(--cg-hdr-ink)]"
          >
            Modifier la checklist
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1760px] px-4 py-6 md:px-8">
        <div className="grid grid-cols-2 gap-0 overflow-hidden rounded-2xl border border-[#E2DFD8] bg-white md:grid-cols-5">
          {TYPES.map((t) => {
            const active = t.id === current
            const n = items(t.id).length
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setCurrent(t.id)}
                className={`border-b border-[#E2DFD8] px-4 py-3 text-left last:border-0 md:border-b-0 md:border-r ${active ? 'bg-[#FAF7EE]' : 'hover:bg-[#FAF9F7]'}`}
              >
                <div className={`font-mono text-[11px] tracking-[0.1em] ${active ? 'text-[#B4761A]' : 'text-slate-400'}`}>{t.code}</div>
                <div className="text-[15px] font-semibold text-slate-900">{t.label}</div>
                <div className="text-xs text-slate-500">{n ? `${n} point${n > 1 ? 's' : ''}` : 'à définir'}</div>
              </button>
            )
          })}
        </div>

        <div className="mt-6 grid grid-cols-1 items-start gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
          <aside className="grid gap-4">
            <section className="rounded-2xl border border-[#E2DFD8] bg-white">
              <div className="flex items-center justify-between border-b border-[#E2DFD8] px-4 py-3">
                <h2 className="text-[15px] font-semibold text-slate-900">Pièce à contrôler</h2>
                <span className="font-mono text-[11px] text-slate-400">{meta.code}</span>
              </div>
              <div className="grid gap-4 p-4">
                <div className="relative">
                  {/* Champ fichier natif, toujours présent dans la page ; la zone
                      de dépôt ci-dessous est son <label> : un clic ouvre la
                      fenêtre de sélection sans passer par du JavaScript. */}
                  <input
                    ref={fileInputRef}
                    id={FILE_INPUT_ID}
                    type="file"
                    multiple
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, opacity: 0, overflow: 'hidden', clip: 'rect(0 0 0 0)', border: 0 }}
                    tabIndex={-1}
                    onChange={(e) => {
                      const input = e.currentTarget
                      // Copie de la liste AVANT la remise à zéro du champ (qui
                      // permet de re-sélectionner le même fichier ensuite).
                      const choisis = input.files ? Array.from(input.files) : []
                      input.value = ''
                      addFiles(choisis, 'clic')
                    }}
                  />
                  <label
                    htmlFor={FILE_INPUT_ID}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        fileInputRef.current?.click()
                      }
                    }}
                    onDragEnter={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setDragging(true)
                    }}
                    onDragOver={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      e.dataTransfer.dropEffect = 'copy'
                      if (!dragging) setDragging(true)
                    }}
                    onDragLeave={(e) => {
                      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                      setDragging(false)
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setDragging(false)
                      const dt = e.dataTransfer
                      let files: File[] = Array.from(dt.files || [])
                      if (!files.length && dt.items) {
                        files = Array.from(dt.items)
                          .filter((it) => it.kind === 'file')
                          .map((it) => it.getAsFile())
                          .filter((f): f is File => !!f)
                      }
                      addFiles(files, 'dépôt')
                    }}
                    className={`grid cursor-pointer justify-items-center gap-1 rounded-xl border-2 border-dashed p-6 text-center transition focus:outline-none focus-visible:border-[#B4761A] ${
                      dragging ? 'border-[#B4761A] bg-[#FAF7EE]' : 'border-[#D8D3C8] hover:border-[#B4761A] hover:bg-[#FAF7EE]'
                    }`}
                  >
                    <span className="pointer-events-none text-sm font-semibold text-slate-900">{dragging ? 'Relâchez pour ajouter' : 'Déposer le document'}</span>
                    <span className="pointer-events-none text-xs text-slate-500">Glissez-déposez ou cliquez · PDF, JPG ou PNG · plusieurs fichiers possibles</span>
                  </label>
                  {dropDebug && <div className="mt-1.5 font-mono text-[11px] text-slate-500">{dropDebug}</div>}
                </div>

                {s.files.length > 0 && (
                  <div className="grid gap-2">
                    {s.files.map((f, i) => (
                      <div key={f.uid} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-xl bg-[#FAF9F7] px-3 py-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm text-slate-800">{f.name}</div>
                          <div className={`font-mono text-[11px] ${f.status === 'error' ? 'text-[#A32C2C]' : 'text-slate-500'}`}>
                            {f.status === 'loading' ? 'Préparation…' : f.status === 'error' ? f.error : `${f.pages.length} page${f.pages.length > 1 ? 's' : ''}${f.text ? ' · texte extrait' : ''}`}
                          </div>
                        </div>
                        <button type="button" onClick={() => removeFile(current, i)} className="rounded px-2 py-1 text-slate-400 hover:text-[#A32C2C]" aria-label={`Retirer ${f.name}`}>
                          ✕
                        </button>
                        {f.pages.length > 0 && (
                          <div className="col-span-2 flex flex-wrap gap-1.5">
                            {f.pages.slice(0, 6).map((p, pi) => (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img key={pi} src={p.url} alt="" className="h-14 w-11 rounded border border-[#E2DFD8] bg-white object-cover object-top" />
                            ))}
                            {f.pages.length > 6 && <span className="self-end text-[11px] text-slate-500">+{f.pages.length - 6}</span>}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid gap-1.5">
                  <label htmlFor="benef" className="text-xs font-medium text-slate-500">
                    Nom du bénéficiaire
                  </label>
                  <input
                    id="benef"
                    type="text"
                    value={benef}
                    onChange={(e) => {
                      setBenef(e.target.value)
                      setBenefAuto(false)
                      setBenefMsg(null)
                    }}
                    placeholder="Rempli à partir du document chargé"
                    className={`h-10 rounded-xl border px-3 text-sm outline-none focus:border-[#B4761A] ${benefAuto ? 'border-[#B4CFE0] bg-[#F5FAFD]' : 'border-[#D8D3C8] bg-white'}`}
                  />
                  {benefMsg && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span>{benefMsg.text}</span>
                      {benefMsg.suggestion && (
                        <button
                          type="button"
                          className="text-[#B4761A] underline underline-offset-2"
                          onClick={() => {
                            setBenefAuto(true)
                            setBenef(benefMsg.suggestion!)
                            setBenefMsg(null)
                          }}
                        >
                          Utiliser ce nom
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid gap-2">
                  <button
                    type="button"
                    disabled={!canRun}
                    onClick={runReview}
                    className="h-11 rounded-xl bg-[#111820] text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-40 hover:enabled:bg-[#1E2833]"
                  >
                    {busy ? 'Relecture en cours…' : 'Lancer la relecture par IA'}
                  </button>
                  {busy && (
                    <button type="button" onClick={stopReview} className="h-9 rounded-xl border border-[#D8D3C8] text-xs font-medium text-slate-600 hover:border-[#B4761A]">
                      Arrêter
                    </button>
                  )}
                  <div className={`text-xs ${runNoteTone === 'err' ? 'text-[#A32C2C]' : runNoteTone === 'warn' ? 'text-[#93600F]' : 'text-slate-500'}`}>
                    {runNote || (!s.files.length ? 'Ajoutez un document pour lancer la relecture.' : !pdfReady ? 'Préparation du lecteur de documents…' : '')}
                  </div>
                </div>
              </div>
            </section>

            <section className="rounded-2xl border border-[#E2DFD8] bg-white">
              <div className="flex items-center justify-between border-b border-[#E2DFD8] px-4 py-3">
                <h2 className="text-[15px] font-semibold text-slate-900">
                  Dossier CEE{dossierObligatoire && <span className="ml-1.5 text-xs font-medium text-[#A32C2C]">· existant obligatoire</span>}
                </h2>
                {link.mode && (
                  <span className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${link.mode === 'auto' ? 'bg-[#EEF5FA] text-[#2E5E80]' : 'bg-[#FDF1DE] text-[#93600F]'}`}>
                    {link.mode === 'auto' ? 'Appairage auto' : 'Choix manuel'}
                  </span>
                )}
              </div>
              <div className="grid gap-3 p-4">
                {dossiersError && <div className="text-xs text-[#A32C2C]">Dossiers indisponibles : {dossiersError}</div>}
                <div className="text-xs text-slate-500">
                  Étape de contrôle : <b className="font-medium text-slate-700">{etapeLibelle(etapeCourante)}</b>
                  {dossiers.length ? ` · ${dossiers.length} dossier${dossiers.length > 1 ? 's' : ''} ouvert${dossiers.length > 1 ? 's' : ''}` : ''}
                </div>
                {dossierObligatoire && (
                  <div className="rounded-xl bg-[#FDF1DE] px-3 py-2 text-xs text-[#93600F]">
                    {meta.the} se contrôle sur un dossier déjà existant : rattachez-la au dossier ouvert du bénéficiaire avant d&apos;enregistrer le contrôle.
                  </div>
                )}
                <select
                  value={link.dossierId || ''}
                  onChange={(e) => {
                    const id = e.target.value
                    updateLink(current, (l) => ({ ...l, dossierId: id || null, mode: id ? 'manuel' : null }))
                    updateSave(current, () => emptySave())
                  }}
                  className={`h-10 w-full rounded-xl border bg-white px-3 text-sm focus:border-[#B4761A] focus:outline-none ${
                    dossierObligatoire && !link.dossierId ? 'border-[#E4B8B8]' : 'border-[#D8D3C8]'
                  }`}
                >
                  <option value="">{dossierObligatoire ? '— Choisir le dossier existant —' : '— Aucun dossier rattaché —'}</option>
                  {candidats.length > 0 && (
                    <optgroup label={`Correspondances sur « ${benef.trim()} »`}>
                      {candidats.map((d) => (
                        <option key={d.id} value={d.id}>
                          {optionLabel(d)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {surEtape.length > 0 && (
                    <optgroup label={`Dossiers à l'étape « ${etapeLibelle(etapeCourante)} »`}>
                      {surEtape.map((d) => (
                        <option key={d.id} value={d.id}>
                          {optionLabel(d)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {autres.length > 0 && (
                    <optgroup label="Autres dossiers ouverts">
                      {autres.map((d) => (
                        <option key={d.id} value={d.id}>
                          {optionLabel(d)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>

                {dossierLie ? (
                  <div className="rounded-xl bg-[#FAF9F7] px-3 py-2 text-xs text-slate-600">
                    <div className="text-sm font-semibold text-slate-900">{dossierLie.reference}</div>
                    <div>
                      {dossierLie.pro_raison_sociale}
                      {dossierLie.numero_tiers ? ` · n° ${dossierLie.numero_tiers}` : ''}
                    </div>
                    <div>
                      {dossierLie.beneficiaire_nom || dossierLie.chantier_nom} · {etapeLibelle(dossierLie.statut)}
                      {dossierLie.statut_cee ? ` · statut ${statutLibelle(dossierLie.statut_cee)}` : ''} · {ETAT_LABEL[dossierLie.etat] || dossierLie.etat}
                    </div>
                    {controlesPrecedents.length > 0 && (
                      <div className="mt-2 border-t border-[#E7E4DD] pt-2">
                        <div className="font-medium text-slate-700">
                          {controlesPrecedents.length} contrôle{controlesPrecedents.length > 1 ? 's' : ''} déjà enregistré{controlesPrecedents.length > 1 ? 's' : ''} pour cette pièce
                          {saves[current].savedDossierId ? '' : ` — ce contrôle sera le n°${controlesPrecedents.length + 1}`}
                        </div>
                        <ul className="mt-1 space-y-0.5">
                          {controlesPrecedents.slice(0, 4).map((c) => {
                            const v = VERDICT_STYLE[c.verdict] || VERDICT_STYLE.incomplet
                            return (
                              <li key={c.id} className="flex flex-wrap items-center gap-1.5">
                                <span>
                                  n°{c.passage ?? '?'} · {new Date(c.controle_le).toLocaleDateString('fr-FR')}
                                  {c.controle_par ? ` · ${c.controle_par}` : ''}
                                </span>
                                <span className="rounded-full px-1.5 py-px text-[10px] font-semibold" style={{ background: v.bg, color: v.fg }}>
                                  {v.label}
                                  {c.nb_non_conformes ? ` (${c.nb_non_conformes})` : ''}
                                </span>
                              </li>
                            )
                          })}
                        </ul>
                      </div>
                    )}
                    {dossierLie.statut !== etapeCourante && (
                      <div className="mt-1 text-[#93600F]">Ce dossier n&apos;est pas à l&apos;étape « {etapeLibelle(etapeCourante)} » : vérifiez qu&apos;il s&apos;agit du bon.</div>
                    )}
                  </div>
                ) : benef.trim() ? (
                  <div className={`text-xs ${dossierObligatoire ? 'text-[#A32C2C]' : 'text-slate-500'}`}>
                    {link.candidats.length > 1
                      ? `${link.candidats.length} dossiers correspondent à ce nom : choisissez-le dans la liste.`
                      : dossierObligatoire
                      ? `Aucun dossier ouvert ne correspond à ce nom : choisissez le dossier dans la liste. ${meta.the} ne peut pas ouvrir un nouveau dossier.`
                      : `Aucun dossier non clôturé ne porte la clé client final + pro : il sera créé à l’enregistrement et rempli avec les caractéristiques lues sur ${meta.the.toLowerCase()}.`}
                  </div>
                ) : (
                  <div className="text-xs text-slate-500">Le dossier sera proposé automatiquement à partir du nom du bénéficiaire.</div>
                )}

                <button
                  type="button"
                  disabled={!canSave}
                  onClick={() => void enregistrerControle()}
                  className="h-11 rounded-xl border-2 border-[#111820] bg-white text-sm font-semibold text-[#111820] transition disabled:cursor-not-allowed disabled:opacity-40 hover:enabled:bg-[#111820] hover:enabled:text-white"
                >
                  {save.busy ? 'Enregistrement…' : creationAuto ? 'Enregistrer le contrôle (dossier créé si besoin)' : 'Enregistrer le contrôle dans le dossier'}
                </button>
                {save.note && (
                  <div className={`text-xs ${save.tone === 'err' ? 'text-[#A32C2C]' : 'text-[#2E6B3E]'}`}>
                    {save.note}
                    {save.savedDossierId && (
                      <>
                        {' '}
                        <button type="button" onClick={() => router.push(`/financement/dossiers/${save.savedDossierId}`)} className="text-[#B4761A] underline underline-offset-2">
                          Ouvrir le dossier
                        </button>
                      </>
                    )}
                  </div>
                )}
                {ecartsDossier && ecartsDossier.dossierId === (save.savedDossierId || link.dossierId) && ecartsDossier.liste.length > 0 && (
                  <div className="rounded-xl border border-[#E7B7A6] bg-[#FBE9E9] p-3 text-xs text-[#A32C2C]">
                    <div className="font-semibold">
                      {ecartsDossier.liste.length} écart{ecartsDossier.liste.length > 1 ? 's' : ''} bloquant{ecartsDossier.liste.length > 1 ? 's' : ''} sur le dossier
                    </div>
                    <ul className="mt-1 space-y-1">
                      {ecartsDossier.liste.map((e, i) => (
                        <li key={i}>
                          <div className="font-medium">{e.libelle}</div>
                          <div className="text-[11px] text-slate-700">
                            {e.sources.map((x) => (
                              <span key={x.source} className={`mr-2 ${x.ko ? 'font-semibold text-[#A32C2C]' : ''}`}>
                                {SOURCE_LABEL_COURT[x.source] || x.source} : {x.valeur || '—'}
                              </span>
                            ))}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {!save.note && (
                  <div className="text-xs text-slate-400">
                    {dossierObligatoire && !dossierLie
                      ? 'Enregistrement possible une fois le dossier existant sélectionné.'
                      : 'Enregistre la pièce sur le dossier, ses points bloquants et l’état du dossier. Le passage à l’étape suivante se fait sur la fiche du dossier.'}
                  </div>
                )}
                {!dossierObligatoire && (
                  <button type="button" onClick={() => router.push('/financement/dossiers/nouveau')} className="w-fit text-xs text-[#B4761A] underline underline-offset-2">
                    Créer un nouveau dossier
                  </button>
                )}
              </div>
            </section>
          </aside>

          <div className="grid gap-5">
            <section className="rounded-2xl border border-[#E2DFD8] bg-white">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2DFD8] px-4 py-3">
                <h2 className="text-[15px] font-semibold text-slate-900">Checklist · {meta.label}</h2>
                <div className="flex flex-wrap gap-1.5">
                  {counts.c > 0 && <Pill label={`${counts.c} conforme${counts.c > 1 ? 's' : ''}`} bg="#EAF3E8" fg="#2E6B3E" />}
                  {counts.nc > 0 && <Pill label={`${counts.nc} non conforme${counts.nc > 1 ? 's' : ''}`} bg="#FBE9E9" fg="#A32C2C" />}
                  {counts.na > 0 && <Pill label={`${counts.na} N/A`} bg="#EFEDE8" fg="#6B7580" />}
                  {counts.todo > 0 && <Pill label={`${counts.todo} à vérifier`} bg="#FDF1DE" fg="#93600F" />}
                </div>
              </div>

              {usingDefaults(current) && list.length > 0 && (
                <div className="mx-4 mt-3 rounded-xl bg-[#EEF5FA] px-3 py-2 text-xs text-[#2E5E80]">
                  Checklist suggérée par défaut pour {meta.art}
                  {!checklistsError ? ' — personnalisable via « Modifier la checklist ».' : ' — la checklist partagée est indisponible (table cee_controle_checklists).'}
                </div>
              )}

              {docCheck && docCheck.ok === false && (
                <div className="mx-4 mt-3 rounded-xl bg-[#FDF1DE] px-3 py-2 text-xs text-[#93600F]">
                  <strong>Type de document à vérifier :</strong> {docCheck.remark || `le document ne semble pas être ${meta.art}.`}
                </div>
              )}

              {list.length === 0 ? (
                <div className="grid gap-2 p-6 text-sm text-slate-500">
                  <span>Aucun point n&apos;est encore défini pour {meta.art}.</span>
                  <button type="button" onClick={openEditor} className="w-fit rounded-lg border border-[#D8D3C8] px-3 py-1.5 text-xs font-medium hover:border-[#B4761A]">
                    Définir la checklist
                  </button>
                </div>
              ) : (
                <ul className="divide-y divide-[#EFEDE8]">
                  {list.map((it) => {
                    const r = s.results[it.id] || {}
                    return (
                      <li key={it.id} className="grid gap-2 px-4 py-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-900">{it.label}</div>
                            {it.hint && <div className="mt-0.5 text-xs text-slate-500">{it.hint}</div>}
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              {r.value && (
                                <span className="rounded bg-[#F4F3F0] px-2 py-0.5 font-mono text-[11px] text-slate-700">
                                  <b className="mr-1.5 font-normal text-slate-400">relevé</b>
                                  {r.value}
                                </span>
                              )}
                              {r.origin === 'claude' && <span className="rounded bg-[#EEF5FA] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#2E5E80]">Suggestion IA</span>}
                              {r.origin === 'human' && r.touchedAfterClaude && (
                                <span className="rounded bg-[#FDF1DE] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#93600F]">Corrigé</span>
                              )}
                            </div>
                          </div>
                          <div className="inline-flex overflow-hidden rounded-lg border border-[#D8D3C8]">
                            {(['c', 'nc', 'na'] as const).map((v) => {
                              const on = r.status === v
                              const tone = v === 'c' ? { bg: '#EAF3E8', fg: '#2E6B3E' } : v === 'nc' ? { bg: '#FBE9E9', fg: '#A32C2C' } : { bg: '#EFEDE8', fg: '#44494E' }
                              return (
                                <button
                                  key={v}
                                  type="button"
                                  onClick={() => setItemStatus(current, it.id, v)}
                                  className="border-r border-[#D8D3C8] px-2.5 py-1.5 text-xs font-medium last:border-0"
                                  style={on ? { background: tone.bg, color: tone.fg } : { color: '#8A8F94' }}
                                >
                                  {STATUS_LABEL[v]}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                        <textarea
                          value={r.comment || ''}
                          onChange={(e) => setItemComment(current, it.id, e.target.value)}
                          placeholder="Ajouter un commentaire…"
                          rows={1}
                          className="w-full resize-none rounded-lg border border-transparent bg-transparent px-1 py-1 text-sm text-slate-700 hover:border-[#E2DFD8] focus:border-[#B4761A] focus:bg-[#FAF9F7] focus:outline-none"
                        />
                      </li>
                    )
                  })}
                </ul>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2DFD8] px-4 py-3">
                <span className="text-xs text-slate-500">
                  {list.length === 0
                    ? ''
                    : counts.todo
                    ? `${counts.todo} point${counts.todo > 1 ? 's' : ''} sans statut : ils ne seront pas mentionnés dans le mail.`
                    : counts.nc
                    ? 'Revue terminée. Le mail listera les points non conformes.'
                    : 'Revue terminée. Tous les points applicables sont conformes.'}
                </span>
                <button type="button" disabled={list.length === 0} onClick={generateMail} className="h-9 rounded-xl bg-[#111820] px-4 text-sm font-semibold text-white disabled:opacity-40">
                  Générer le texte du mail
                </button>
              </div>
            </section>

            {champsDuType(current).length > 0 && (
              <section className="rounded-2xl border border-[#E2DFD8] bg-white">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2DFD8] px-4 py-3">
                  <h2 className="text-[15px] font-semibold text-slate-900">Caractéristiques relevées · {meta.label}</h2>
                  <span className="text-xs text-slate-500">
                    {dossierLie ? `Comparées au dossier ${dossierLie.reference}` : 'Rattachez un dossier pour comparer'}
                  </span>
                </div>
                <p className="px-4 pt-3 text-xs text-slate-500">
                  Pré-remplies par la relecture IA, modifiables. À l&apos;enregistrement du contrôle, elles sont tracées comme « {meta.label} » sur le dossier : une valeur vide du dossier est complétée, une valeur différente devient un écart à traiter sur la fiche.
                </p>
                <div className="overflow-x-auto p-4">
                  <table className="w-full min-w-[620px] text-sm">
                    <thead>
                      <tr className="border-b border-[#E7E4DD] text-left text-xs uppercase tracking-wide text-slate-500">
                        <th className="py-2 pr-3">Caractéristique</th>
                        <th className="py-2 pr-3">Valeur sur la pièce</th>
                        <th className="py-2 pr-3">Valeur du dossier</th>
                        <th className="py-2">Cohérence</th>
                      </tr>
                    </thead>
                    <tbody>
                      {champsDuType(current).map((c) => {
                        const lu = s.champs[c.code] || ''
                        const actuel = valeursDossier[c.code] || ''
                        const ecart = !!(lu && actuel && !valeursEgales(c.type, actuel, lu))
                        return (
                          <tr key={c.code} className={`border-b border-[#F0EEE8] ${ecart ? 'bg-[#FDF6F4]' : ''}`}>
                            <td className="py-1.5 pr-3 text-slate-700">{c.libelle}</td>
                            <td className="py-1.5 pr-3">
                              {c.type === 'enum' ? (
                                <select
                                  value={lu}
                                  onChange={(e) => updateSession(current, (prev) => ({ ...prev, champs: { ...prev.champs, [c.code]: e.target.value } }))}
                                  className="h-8 w-full rounded-lg border border-[#D8D3C8] bg-white px-2 text-sm"
                                >
                                  <option value="">—</option>
                                  {(c.options.includes(lu) || !lu ? c.options : [lu, ...c.options]).map((o) => (
                                    <option key={o} value={o}>
                                      {o}
                                    </option>
                                  ))}
                                </select>
                              ) : c.type === 'bool' ? (
                                <select
                                  value={lu}
                                  onChange={(e) => updateSession(current, (prev) => ({ ...prev, champs: { ...prev.champs, [c.code]: e.target.value } }))}
                                  className="h-8 w-full rounded-lg border border-[#D8D3C8] bg-white px-2 text-sm"
                                >
                                  <option value="">—</option>
                                  <option value="true">Oui</option>
                                  <option value="false">Non</option>
                                </select>
                              ) : (
                                <input
                                  type={c.type === 'date' ? 'date' : 'text'}
                                  value={c.type === 'date' ? lu.slice(0, 10) : lu}
                                  onChange={(e) => updateSession(current, (prev) => ({ ...prev, champs: { ...prev.champs, [c.code]: e.target.value } }))}
                                  className="h-8 w-full rounded-lg border border-[#D8D3C8] bg-white px-2 text-sm"
                                />
                              )}
                            </td>
                            <td className="py-1.5 pr-3 text-slate-600">{dossierLie ? afficherValeur(c, actuel) : '—'}</td>
                            <td className="py-1.5">
                              {!lu ? (
                                <span className="text-xs text-slate-400">Non relevée</span>
                              ) : !dossierLie ? (
                                <span className="text-xs text-slate-400">—</span>
                              ) : !actuel ? (
                                <span className="rounded-full bg-[#EEF5FA] px-2 py-0.5 text-[11px] font-semibold text-[#2E5E80]">Complètera le dossier</span>
                              ) : ecart ? (
                                <span className="rounded-full bg-[#FBE9E9] px-2 py-0.5 text-[11px] font-semibold text-[#A32C2C]">Écart</span>
                              ) : (
                                <span className="rounded-full bg-[#EAF3E8] px-2 py-0.5 text-[11px] font-semibold text-[#2E6B3E]">Cohérent</span>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {(s.mail || s.mailBusy) && (
              <section className="rounded-2xl border border-[#E2DFD8] bg-white">
                <div className="flex items-center justify-between border-b border-[#E2DFD8] px-4 py-3">
                  <h2 className="text-[15px] font-semibold text-slate-900">Texte pour l&apos;artisan</h2>
                  <div className="flex gap-2">
                    <button type="button" onClick={generateMail} className="rounded-lg border border-[#D8D3C8] px-3 py-1.5 text-xs font-medium hover:border-[#B4761A]">
                      Régénérer
                    </button>
                    <button type="button" onClick={copyMail} className="rounded-lg bg-[#111820] px-3 py-1.5 text-xs font-semibold text-white">
                      Copier le texte
                    </button>
                  </div>
                </div>
                <div className="p-4">
                  <textarea
                    value={s.mailBusy ? 'Rédaction…' : s.mail}
                    onChange={(e) => updateSession(current, (prev) => ({ ...prev, mail: e.target.value }))}
                    className="h-56 w-full resize-y rounded-xl border border-[#D8D3C8] bg-[#FAF9F7] p-3 text-sm leading-relaxed text-slate-800 focus:border-[#B4761A] focus:outline-none"
                  />
                </div>
              </section>
            )}
          </div>
        </div>
      </main>

      {toastMsg && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 rounded-xl border border-[#D8D3C8] bg-white px-4 py-2 text-sm text-slate-800 shadow-lg">{toastMsg}</div>
      )}

      {editorOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={() => setEditorOpen(false)}>
          <div
            className="grid max-h-[calc(100vh-48px)] w-full max-w-2xl grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-2xl bg-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E2DFD8] px-5 py-4">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Checklist partagée</div>
                <h2 className="text-lg font-semibold text-slate-900">{meta.label}</h2>
              </div>
              <button type="button" onClick={() => setEditorOpen(false)} className="rounded-lg px-3 py-1.5 text-sm text-slate-500 hover:bg-[#F4F3F0]">
                Fermer
              </button>
            </div>
            <div className="grid gap-4 overflow-auto p-5">
              <div className="grid gap-2">
                <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_90px] gap-2 text-xs font-medium text-slate-500">
                  <span>Point à vérifier</span>
                  <span>Précision pour la relecture (facultatif)</span>
                  <span />
                </div>
                {draftItems.map((d, i) => (
                  <div key={d.id} className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] items-center gap-2">
                    <input
                      value={d.label}
                      onChange={(e) => setDraftItems((prev) => prev.map((x, xi) => (xi === i ? { ...x, label: e.target.value } : x)))}
                      placeholder="ex. Altitude (en m)"
                      className="h-9 rounded-lg border border-[#D8D3C8] px-2.5 text-sm focus:border-[#B4761A] focus:outline-none"
                    />
                    <input
                      value={d.hint || ''}
                      onChange={(e) => setDraftItems((prev) => prev.map((x, xi) => (xi === i ? { ...x, hint: e.target.value } : x)))}
                      placeholder="Précision"
                      className="h-9 rounded-lg border border-[#D8D3C8] px-2.5 text-sm focus:border-[#B4761A] focus:outline-none"
                    />
                    <div className="flex gap-1">
                      <button
                        type="button"
                        disabled={i === 0}
                        onClick={() =>
                          setDraftItems((prev) => {
                            const next = prev.slice()
                            ;[next[i - 1], next[i]] = [next[i], next[i - 1]]
                            return next
                          })
                        }
                        className="h-9 w-8 rounded-lg text-slate-500 hover:bg-[#F4F3F0] disabled:opacity-30"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        disabled={i === draftItems.length - 1}
                        onClick={() =>
                          setDraftItems((prev) => {
                            const next = prev.slice()
                            ;[next[i + 1], next[i]] = [next[i], next[i + 1]]
                            return next
                          })
                        }
                        className="h-9 w-8 rounded-lg text-slate-500 hover:bg-[#F4F3F0] disabled:opacity-30"
                      >
                        ↓
                      </button>
                      <button type="button" onClick={() => setDraftItems((prev) => prev.filter((_, xi) => xi !== i))} className="h-9 w-8 rounded-lg text-slate-500 hover:bg-[#FBE9E9] hover:text-[#A32C2C]">
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => setDraftItems((prev) => [...prev, { id: newId(), label: '', hint: '' }])}
                  className="w-fit rounded-lg border border-[#D8D3C8] px-3 py-1.5 text-xs font-medium hover:border-[#B4761A]"
                >
                  + Ajouter un point
                </button>
              </div>
              <div className="grid gap-1.5">
                <label className="text-xs font-medium text-slate-500">Exemple de mail de retour pour ce type de pièce</label>
                <textarea
                  value={draftExample}
                  onChange={(e) => setDraftExample(e.target.value)}
                  placeholder="Collez ici un exemple type de mail. L'IA s'en inspirera (ton, formules, structure) pour rédiger le texte."
                  className="min-h-[140px] resize-y rounded-xl border border-[#D8D3C8] p-3 text-sm focus:border-[#B4761A] focus:outline-none"
                />
              </div>
              <p className="text-xs text-slate-400">Les modifications sont enregistrées pour toutes les personnes qui utilisent cette page.</p>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-[#E2DFD8] px-5 py-4">
              <span className="text-xs text-[#A32C2C]">{editorError}</span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setEditorOpen(false)} className="h-9 rounded-xl border border-[#D8D3C8] px-4 text-sm font-medium hover:border-[#B4761A]">
                  Annuler
                </button>
                <button type="button" disabled={editorSaving} onClick={saveChecklist} className="h-9 rounded-xl bg-[#111820] px-4 text-sm font-semibold text-white disabled:opacity-50">
                  {editorSaving ? 'Enregistrement…' : 'Enregistrer'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Pill({ label, bg, fg }: { label: string; bg: string; fg: string }) {
  return (
    <span className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold" style={{ background: bg, color: fg }}>
      {label}
    </span>
  )
}
