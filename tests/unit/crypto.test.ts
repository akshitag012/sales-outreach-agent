import { describe, expect, it } from "vitest";
import { decrypt, encrypt } from "@/lib/crypto";

describe("token encryption (A3)", () => {
  it("round trips and never stores plaintext", () => {
    const enc = encrypt("ya29.secret-token");
    expect(enc).not.toContain("secret");
    expect(decrypt(enc)).toBe("ya29.secret-token");
  });

  it("uses a fresh IV each time", () => {
    expect(encrypt("x")).not.toBe(encrypt("x"));
  });

  it("rejects tampered ciphertext", () => {
    const [iv, tag, ct] = encrypt("hello").split(".");
    const flipped = Buffer.from(ct!, "base64");
    flipped[0] = flipped[0]! ^ 1;
    expect(() => decrypt([iv, tag, flipped.toString("base64")].join("."))).toThrow();
  });
});
