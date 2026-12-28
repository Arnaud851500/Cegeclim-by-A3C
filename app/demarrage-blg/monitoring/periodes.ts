// Périodes et formats communs aux tableaux du monitoring du démarrage BLG.

export type Periode = 'jour' | '7j' | '30j' | 'demarrage'
export const DEMARRAGE = '2027-01-04'
export const PERIODES: Array<{ code: Periode; libelle: string }> = [
  { code: 'jour', libelle: 'Jour affiché' },
  { code: '7j', libelle: '7 jours' },
  { code: '30j', libelle: '30 jours' },
  { code: 'demarrage', libelle: 'Depuis le 4 janvier' },
]
export const HORS_AGENCES = ['FMS', 'CTechnique', 'Siège', 'Autres']

export const nombre = (v: number) => v.toLocaleString('fr-FR')
export const euros = (v: number) => (Math.abs(v) >= 10000 ? `${Math.round(v / 1000).toLocaleString('fr-FR')} k€` : `${Math.round(v).toLocaleString('fr-FR')} €`)
export const dateHeure = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })

export function debutPeriode(fin: string, periode: Periode) {
  if (periode === 'demarrage') return fin < DEMARRAGE ? fin : DEMARRAGE
  const d = new Date(`${fin}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - (periode === '7j' ? 6 : periode === '30j' ? 29 : 0))
  return d.toISOString().slice(0, 10)
}
