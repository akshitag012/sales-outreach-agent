export interface GoogleApi {
  /** Revokes an OAuth token (A3). */
  revokeToken(token: string): Promise<void>;
}
