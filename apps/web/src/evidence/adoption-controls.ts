import type { EvidenceIntent } from './store';
export interface AdoptionControls {
  intent: EvidenceIntent | null;
  chosen: string;
  acknowledged: boolean;
}
/** Identity is the individual immutable intent, not its payload or a matching record ID. */
export function adoptionControls(
  previous: AdoptionControls | null,
  intent: EvidenceIntent | null,
): AdoptionControls {
  return previous?.intent === intent ? previous : { intent, chosen: '', acknowledged: false };
}
export function chooseAdoption(
  previous: AdoptionControls,
  intent: EvidenceIntent | null,
  chosen: string,
): AdoptionControls {
  return { ...adoptionControls(previous, intent), chosen, acknowledged: false };
}
export function acknowledgeAdoption(
  previous: AdoptionControls,
  intent: EvidenceIntent | null,
  acknowledged: boolean,
): AdoptionControls {
  const current = adoptionControls(previous, intent);
  return { ...current, acknowledged: acknowledged && current.chosen !== '' };
}
