import type { CellData } from '../types';

/**
 * One definition of "today's population" for the whole app: the pop0 residents of cells whose
 * city share is above one half. In the prebuilt cities pop0 is 2020 Census block counts; in a city built in the browser it is
 * an estimate from building footprints. The pipeline writes the same sum to manifest.baseline.population,
 * and the model treats every other cell as outside the city.
 */
export function isCityCell(cityShare: number): boolean {
  return cityShare > 0.5;
}

export function sumTodayPop(d: Pick<CellData, 'n' | 'fields'>): number {
  const { city, pop0 } = d.fields;
  let s = 0;
  for (let i = 0; i < d.n; i++) if (isCityCell(city[i])) s += pop0[i];
  return s;
}

export function sumTodayJobs(d: Pick<CellData, 'n' | 'fields'>): number {
  const { city, jobs0 } = d.fields;
  let s = 0;
  for (let i = 0; i < d.n; i++) if (isCityCell(city[i])) s += jobs0[i];
  return s;
}
