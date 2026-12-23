/**
 * Settings that another setting switches off or weakens (issue #188): the note to show under each. A control that never acts in a plan is
 * hidden there instead (plans.ts), and one whose overlay is off is dimmed by its card. tests/overridden.test.ts moves every setting noted
 * as `off` and checks that the plan stays the same.
 */
import { NOISE_BANDS } from '../sim/presets';
import type { Nuisance, Params, Relocatable } from '../types';
import { fmt } from './dom';

export interface Note { text: string; /** The setting does nothing at all, so its control is dimmed. */ off: boolean }

const GONE: Record<Relocatable, string> = {
  airport: 'the airport is relocated', landfill: 'landfills are relocated', wastewater: 'wastewater plants are relocated', power: 'power plants are relocated',
};

/** By the panel's key for the control. `kind` is the nuisance the buffer slider is set to. */
export function overridden(p: Params, kind: Nuisance): Record<string, Note> {
  const out: Record<string, Note> = {};
  const off = (key: string, text: string) => { out[key] = { text, off: true }; };
  for (const k of ['slope', 'quasi'] as const) if (!(p.penalties[k].weight > 0)) off(`${k}.b`, 'No effect while its weight is off.');
  for (const k of ['flood', 'stream', 'lake'] as const) if (!(p.penalties[k].weight > 0)) off(`${k}.b`, 'No effect on where the plan builds while its weight is off.');
  if (p.plan === 'repair' && p.hazardInto > 0) {
    const cut = p.hazardInto >= 1 ? 'which switches this weight off' : `which cuts this weight by ${fmt.pct(p.hazardInto)}`;
    for (const k of ['flood.w', 'fire.w', 'nuisance.w']) out[k] = { text: `\u201cMove people out of hazard zones\u201d is below zero, ${cut}.`, off: p.hazardInto >= 1 };
    off('natFloodway', 'No effect while \u201cMove people out of hazard zones\u201d is below zero.');
  }
  // A new city's streets become calm cells only where the pattern has a hierarchy of its own.
  if (p.plan !== 'repair' && p.clean.pattern !== 'superblock') off('street', 'No effect in this plan unless the street pattern (Step 5) is Superblocks.');
  if (!(p.mitigation.reduction > 0)) off('mitigation.penalty', 'No effect until flood mitigation is on.');
  const gone = kind in p.relocate && p.relocate[kind as Relocatable];
  if (gone) off('buffer.nuisance', `No effect: ${GONE[kind as Relocatable]}.`);
  else if (p.plan === 'clean' && !p.clean.keepInfrastructure && (kind === 'airport' || kind === 'port')) off('buffer.nuisance', 'No effect on where the plan builds: airports and seaports are not kept.');
  if (p.exposure.noise > NOISE_BANDS[0]) {
    if (p.relocate.airport) off('noise', 'No effect: the airport is relocated.');
    else if (p.plan === 'clean' && !p.clean.keepInfrastructure) off('noise', 'No effect on where the plan builds: airports are not kept.');
  }
  return out;
}
