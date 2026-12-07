import type { GoogleApi } from "./types";

export type FixtureGoogle = GoogleApi & { revoked: string[] };

export function fixtureGoogle(): FixtureGoogle {
  const revoked: string[] = [];
  return {
    revoked,
    async revokeToken(token) {
      revoked.push(token);
    },
  };
}
