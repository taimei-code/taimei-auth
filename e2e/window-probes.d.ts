export {};

declare global {
  interface Window {
    __cspViolations: {
      directive: string;
      blockedURI: string;
      disposition: string;
      source: string;
    }[];
  }
}
