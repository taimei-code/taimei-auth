export {};

declare global {
  interface Window {
    __cspViolations: {
      directive: string;
      blockedURI: string;
      disposition: string;
      source: string;
    }[];
    __staleRows: number;
    __creationCalls: { calls: number };
    __settledGets: { settled: number };
    __settledCreations: { settled: number };
    __screenFeedback: string[];
  }
}
