import type { GoogleApi } from "./types";

export const liveGoogle: GoogleApi = {
  async revokeToken(token) {
    const res = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
    });
    // 400 means the token is already invalid or revoked, which is the outcome we want.
    if (!res.ok && res.status !== 400) {
      throw new Error(`Google token revoke failed with HTTP ${res.status}`);
    }
  },
};
