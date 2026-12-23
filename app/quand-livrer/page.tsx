// ============================================================================
// app/quand-livrer/page.tsx — « Quand puis-je livrer ? » (20/11/2026)
// ----------------------------------------------------------------------------
// Écran PC du contrôle avant commande (composant partagé components/QuandLivrer,
// aussi rendu par l'écran mobile 'livrer'). Ouvert depuis le raccourci de
// l'accueil et le bloc Stocks & logistique (droit can_stocks).
// URL : ?devis=DE314531 ouvre un devis ; ?liste=REF;QTE,REF;QTE contrôle une liste.
// ÉVOLUTION (23/11/2026) : clic sur une référence → écran de projection du stock
// (/stock?ref=…&retour=…) ; le bouton de retour de cet écran revient ici et le
// contrôle est restauré sans être refait (état gardé par components/QuandLivrer).
// ============================================================================
// ÉVOLUTION (23/12/2026) : contenu déplacé dans components/QuandLivrerEcran, partagé avec la page bis.

export { default } from '@/components/QuandLivrerEcran'
