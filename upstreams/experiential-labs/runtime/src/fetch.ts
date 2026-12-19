import type { ExperientialLabsUpstreamConfig } from './config.ts';
import { EXPERIENTIAL_LABS_BASE_URL } from './constants.ts';
import type { Fetcher, FetchInit } from '@floway-dev/http';
import { joinBaseAndPath } from '@floway-dev/upstream';

export const experientialLabsUrl = (path: string): string =>
  joinBaseAndPath(EXPERIENTIAL_LABS_BASE_URL, path);

export const experientialLabsFetch = async (
  config: ExperientialLabsUpstreamConfig,
  path: string,
  init: FetchInit,
  fetcher: Fetcher,
): Promise<Response> => {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${config.apiKey}`);
  headers.set('accept', 'application/json');
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  return await fetcher(experientialLabsUrl(path), { ...init, headers });
};

export const readExperientialLabsJson = async (response: Response, path: string): Promise<unknown> => {
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Experiential Labs ${path} returned ${response.status}: ${text.trim().slice(0, 256)}`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (cause) {
    throw new Error(`Experiential Labs ${path} returned a non-JSON body`, { cause: cause as Error });
  }
};
