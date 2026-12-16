// supabase/functions/_shared/allergens.ts
// Elenco normativo dei 14 allergeni (Reg. UE 1169/2011, Allegato II).
// Fonte di verità condivisa tra le Edge Function: la validazione è SOLO
// server-side (il client è non attendibile).

export const VALID_ALLERGENS = [
  'glutine',
  'crostacei',
  'uova',
  'pesce',
  'arachidi',
  'soia',
  'latte',
  'frutta_guscio',
  'sedano',
  'senape',
  'sesamo',
  'solfiti',
  'lupini',
  'molluschi',
] as const;

export type ValidAllergen = (typeof VALID_ALLERGENS)[number];

/**
 * Normalizza una lista di allergeni ricevuta dal client: rimuove i duplicati e
 * scarta i valori che non appartengono ai 14 allergeni normativi. Non genera
 * errori: i valori estranei vengono semplicemente ignorati.
 */
export function sanitizeAllergens(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const unique = Array.from(new Set(input.map((v) => String(v))));
  return unique.filter((v) => (VALID_ALLERGENS as readonly string[]).includes(v));
}
