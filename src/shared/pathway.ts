/**
 * ORION AQUATICS — Squad Structure & Development Pathway.
 * Single source of truth for the three squads. The public pathway page, seed data and
 * docs/SQUAD_PATHWAY.md all follow this. Development I/II are LEVELS inside one squad,
 * not separate squads.
 */
export interface PathwaySquad {
  key: 'foundation' | 'development' | 'performance';
  step: string;
  tag: string;
  name: string;
  /** Programme name stored in academy_programmes. */
  programmeName: string;
  focus: string;
  summary: string;
  levels?: string[];
}

export const PATHWAY_PHILOSOPHY =
  'Every swimmer starts somewhere, grows through a structured pathway, and has the opportunity to reach the highest level of competitive swimming.';

export const PATHWAY_SQUADS: PathwaySquad[] = [
  {
    key: 'foundation',
    step: '01',
    tag: 'Rubber Ducks',
    name: 'Foundation Squad',
    programmeName: 'Rubber Ducks Foundation Squad',
    focus: 'Water confidence, safety and fundamental swimming skills',
    summary: 'The starting point of the Orion journey.',
  },
  {
    key: 'development',
    step: '02',
    tag: 'Development',
    name: 'Development Squad',
    programmeName: 'Development Squad',
    focus: 'Technical mastery, stroke development and preparation for competitive swimming',
    summary: 'One squad, two training levels, so every swimmer works at the right challenge.',
    levels: ['Development I', 'Development II'],
  },
  {
    key: 'performance',
    step: '03',
    tag: 'Constellation',
    name: 'Performance Squad',
    programmeName: 'Constellation Performance Squad',
    focus: 'High-performance training, competitive excellence and long-term athlete development',
    summary: 'The highest level of the Orion pathway.',
  },
];

/** Map a stored programme name to its squad (tolerates older names until renamed). */
export function squadForProgramme(name: string): PathwaySquad | undefined {
  const n = name.toLowerCase();
  if (n.includes('duck') || n.includes('foundation') || n.includes('tadpole')) return PATHWAY_SQUADS[0];
  if (n.includes('constellation') || n.includes('performance')) return PATHWAY_SQUADS[2];
  if (n.includes('development') || n.includes('dolphin')) return PATHWAY_SQUADS[1];
  return undefined;
}
