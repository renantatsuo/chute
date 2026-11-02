import type { Fetcher } from "./kick";

export type FakeFetch = Fetcher & { calls: { url: string; init?: RequestInit }[] };

/** Test helper: returns the given responses in order, one per call; an Error entry makes that call reject. */
export const fakeFetch = (...responses: (Response | Error)[]): FakeFetch => {
  const calls: FakeFetch["calls"] = [];
  const fetcher = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    const res = responses[calls.length - 1];
    if (!res || res instanceof Error) throw res ?? new Error(`unexpected fetch ${url}`);
    return res;
  };
  return Object.assign(fetcher, { calls });
};
