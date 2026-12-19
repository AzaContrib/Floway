import { readExperientialLabsAccountUsage, type ExperientialLabsObservationData } from './usage.ts';
import { number, object } from './validation.ts';

export interface ExperientialLabsObservation {
  fetchedAt: number;
  data: ExperientialLabsObservationData;
}

export interface ExperientialLabsProbeEntry {
  attemptedAt: number;
  observation: ExperientialLabsObservation | null;
  error: string | null;
}

export interface ExperientialLabsUpstreamState {
  usageProbe: ExperientialLabsProbeEntry | null;
}

const readObservationData = (value: unknown, path: string): ExperientialLabsObservationData => {
  const body = object(value, path);
  const credits = body.credits;
  const key = body.key;
  readExperientialLabsAccountUsage({ credits, key });
  return { credits, key };
};

const readProbeEntry = (value: unknown): ExperientialLabsProbeEntry | null => {
  if (value === null || value === undefined) return null;
  const body = object(value, 'Experiential Labs probe');
  const attemptedAt = number(body.attemptedAt, 'Experiential Labs probe.attemptedAt');
  const error = body.error;
  if (error !== null && error !== undefined && typeof error !== 'string') {
    throw new TypeError('Experiential Labs probe.error must be a string or null');
  }
  let observation: ExperientialLabsObservation | null = null;
  if (body.observation !== null && body.observation !== undefined) {
    const raw = object(body.observation, 'Experiential Labs probe.observation');
    observation = {
      fetchedAt: number(raw.fetchedAt, 'Experiential Labs probe.observation.fetchedAt'),
      data: readObservationData(raw.data, 'Experiential Labs probe.observation.data'),
    };
  }
  return { attemptedAt, observation, error: error ?? null };
};

export const readExperientialLabsUpstreamState = (value: unknown): ExperientialLabsUpstreamState => {
  if (value === null || value === undefined) return { usageProbe: null };
  const body = object(value, 'Experiential Labs state');
  for (const key of Object.keys(body)) {
    if (key !== 'usageProbe') throw new TypeError(`Experiential Labs state has unexpected key ${key}`);
  }
  return { usageProbe: readProbeEntry(body.usageProbe) };
};
