import crypto from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DecryptionError,
  EncryptionConfigError,
  decrypt,
  encrypt,
  isLegacyFormat,
} from "./encryption";

const KEY_HEX = process.env.ENCRYPTION_KEY!;

function cbcEncryptLegacy(plaintext: string): string {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(
    "aes-256-cbc",
    Buffer.from(KEY_HEX, "hex"),
    iv,
  );
  let ct = cipher.update(plaintext, "utf8", "hex");
  ct += cipher.final("hex");
  return `${iv.toString("hex")}:${ct}`;
}

function gcmEncryptUnversioned(plaintext: string, keyHex = KEY_HEX): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(
    "aes-256-gcm",
    Buffer.from(keyHex, "hex"),
    iv,
  );
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `${iv.toString("hex")}:${ct.toString("hex")}:${cipher
    .getAuthTag()
    .toString("hex")}`;
}

const KEY_ONE = "11".repeat(32);
const KEY_TWO = "22".repeat(32);
const KEY_THREE = "33".repeat(32);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("encryption", () => {
  describe("encrypt / decrypt round-trip", () => {
    it("recovers the original plaintext", () => {
      const ct = encrypt("EAAG... fake WhatsApp token");
      expect(decrypt(ct)).toBe("EAAG... fake WhatsApp token");
    });

    it("keeps the unversioned iv:ct:tag format when only ENCRYPTION_KEY is set", () => {
      const ct = encrypt("anything");
      expect(ct.split(":")).toHaveLength(3);
      expect(ct).toMatch(/^[0-9a-f]{24}:[0-9a-f]+:[0-9a-f]{32}$/);
    });

    it("keeps the unversioned format when key 1 is the newest key in ENCRYPTION_KEYS", () => {
      vi.stubEnv("ENCRYPTION_KEY", "");
      vi.stubEnv("ENCRYPTION_KEYS", `1:${KEY_ONE}`);
      expect(encrypt("x").split(":")).toHaveLength(3);
    });

    it("uses a fresh IV per encrypt so identical plaintexts produce different ciphertexts", () => {
      const a = encrypt("same input");
      const b = encrypt("same input");
      expect(a).not.toBe(b);
      expect(decrypt(a)).toBe("same input");
      expect(decrypt(b)).toBe("same input");
    });

    it("roundtrips empty string", () => {
      const ct = encrypt("");
      expect(decrypt(ct)).toBe("");
    });

    it("roundtrips multibyte UTF-8", () => {
      const ct = encrypt("token-✓-🔐-žąsis");
      expect(decrypt(ct)).toBe("token-✓-🔐-žąsis");
    });
  });

  describe("GCM authentication", () => {
    it("rejects ciphertext tampered after encryption", () => {
      const ct = encrypt("secret");
      const [ivHex, ctHex, tagHex] = ct.split(":");
      // Flip a byte in the ciphertext body — auth tag will mismatch.
      const tamperedCtHex =
        (parseInt(ctHex.slice(0, 2), 16) ^ 0xff).toString(16).padStart(2, "0") +
        ctHex.slice(2);
      expect(() =>
        decrypt(`${ivHex}:${tamperedCtHex}:${tagHex}`),
      ).toThrow();
    });

    it("rejects a swapped auth tag", () => {
      const ct = encrypt("secret");
      const [ivHex, ctHex] = ct.split(":");
      const bogusTag = "00".repeat(16);
      expect(() => decrypt(`${ivHex}:${ctHex}:${bogusTag}`)).toThrow(
        DecryptionError,
      );
    });

    it("rejects a GCM IV of the wrong length", () => {
      const ct = encrypt("secret");
      const [, ctHex, tagHex] = ct.split(":");
      const shortIv = "00".repeat(8); // 8 bytes ≠ 12
      expect(() => decrypt(`${shortIv}:${ctHex}:${tagHex}`)).toThrow(
        /GCM IV length/,
      );
    });

    it("rejects a GCM auth tag of the wrong length", () => {
      const ct = encrypt("secret");
      const [ivHex, ctHex] = ct.split(":");
      const shortTag = "00".repeat(8); // 8 bytes ≠ 16
      expect(() => decrypt(`${ivHex}:${ctHex}:${shortTag}`)).toThrow(
        /auth-tag length/,
      );
    });
  });

  describe("legacy CBC compatibility (read-only)", () => {
    it("decrypts a CBC blob produced by the previous codepath", () => {
      const legacy = cbcEncryptLegacy("old-token");
      expect(decrypt(legacy)).toBe("old-token");
    });

    it("rejects a CBC blob with the wrong IV length", () => {
      // 8-byte IV (16 hex chars) instead of 16 bytes.
      const bogus = "00".repeat(8) + ":" + "00".repeat(16);
      expect(() => decrypt(bogus)).toThrow(/CBC IV length/);
    });
  });

  describe("format detection", () => {
    it("isLegacyFormat returns true for two-part CBC strings", () => {
      const legacy = cbcEncryptLegacy("anything");
      expect(isLegacyFormat(legacy)).toBe(true);
    });

    it("isLegacyFormat returns false for unversioned GCM strings while key 1 is current", () => {
      expect(isLegacyFormat(gcmEncryptUnversioned("anything"))).toBe(false);
      expect(isLegacyFormat(encrypt("anything"))).toBe(false);
    });

    it("isLegacyFormat returns true for unversioned GCM strings once a newer key is current", () => {
      vi.stubEnv("ENCRYPTION_KEYS", `2:${KEY_TWO}`);
      expect(isLegacyFormat(gcmEncryptUnversioned("anything"))).toBe(true);
      expect(isLegacyFormat(encrypt("anything"))).toBe(false);
    });

    it("isLegacyFormat returns true for unrecognised strings", () => {
      expect(isLegacyFormat("v2:aa")).toBe(true);
    });
  });

  describe("malformed input", () => {
    it("throws on a single-token blob (no colons)", () => {
      expect(() => decrypt("not-encrypted-at-all")).toThrow(
        /unrecognised format/,
      );
    });

    it("throws on a four-part blob", () => {
      expect(() => decrypt("aa:bb:cc:dd")).toThrow(/unrecognised format/);
    });

    it("throws on a five-part blob even with a version prefix", () => {
      expect(() => decrypt("v1:aa:bb:cc:dd")).toThrow(/unrecognised format/);
    });

    it("rejects non-hex characters instead of silently truncating them", () => {
      const [ivHex, ctHex, tagHex] = encrypt("secret").split(":");
      expect(() =>
        decrypt(`${ivHex}:${ctHex}zz:${tagHex}`),
      ).toThrow(/malformed ciphertext/);
    });

    it("rejects an empty string", () => {
      expect(() => decrypt("")).toThrow(DecryptionError);
    });
  });

  describe("legacy unversioned GCM", () => {
    it("decrypts an iv:ct:tag value written before key ids existed", () => {
      expect(decrypt(gcmEncryptUnversioned("pre-rotation-token"))).toBe(
        "pre-rotation-token",
      );
    });

    it("decrypts unversioned values with key 1 after a newer key is added", () => {
      vi.stubEnv("ENCRYPTION_KEY", KEY_ONE);
      vi.stubEnv("ENCRYPTION_KEYS", `2:${KEY_TWO}`);
      expect(decrypt(gcmEncryptUnversioned("old", KEY_ONE))).toBe("old");
    });

    it("decrypts legacy CBC values with key 1 from ENCRYPTION_KEYS", () => {
      vi.stubEnv("ENCRYPTION_KEY", "");
      vi.stubEnv("ENCRYPTION_KEYS", `2:${KEY_TWO},1:${KEY_HEX}`);
      expect(decrypt(cbcEncryptLegacy("cbc-token"))).toBe("cbc-token");
    });
  });

  describe("key rotation", () => {
    it("keeps decrypting old values and writes new ones with the highest key id", () => {
      vi.stubEnv("ENCRYPTION_KEY", KEY_ONE);
      vi.stubEnv("ENCRYPTION_KEYS", "");
      const beforeRotation = encrypt("token");
      expect(beforeRotation.split(":")).toHaveLength(3);

      vi.stubEnv("ENCRYPTION_KEYS", `2:${KEY_TWO}`);
      const afterRotation = encrypt("token");
      expect(afterRotation.startsWith("v2:")).toBe(true);
      expect(decrypt(beforeRotation)).toBe("token");
      expect(decrypt(afterRotation)).toBe("token");
      expect(isLegacyFormat(beforeRotation)).toBe(true);
      expect(isLegacyFormat(afterRotation)).toBe(false);
    });

    it("picks the highest id as current whatever the list order", () => {
      vi.stubEnv("ENCRYPTION_KEY", "");
      vi.stubEnv("ENCRYPTION_KEYS", `1:${KEY_ONE}, 3:${KEY_THREE} ,2:${KEY_TWO}`);
      expect(encrypt("x").startsWith("v3:")).toBe(true);
    });

    it("decrypts an explicit v1 prefix with key 1", () => {
      const [ivHex, ctHex, tagHex] = gcmEncryptUnversioned("x").split(":");
      expect(decrypt(`v1:${ivHex}:${ctHex}:${tagHex}`)).toBe("x");
    });

    it("accepts a v prefix on key ids", () => {
      vi.stubEnv("ENCRYPTION_KEY", "");
      vi.stubEnv("ENCRYPTION_KEYS", `v2:${KEY_TWO},v1:${KEY_ONE}`);
      expect(decrypt(encrypt("x"))).toBe("x");
    });

    it("fails a value written under a key that has been removed", () => {
      vi.stubEnv("ENCRYPTION_KEY", "");
      vi.stubEnv("ENCRYPTION_KEYS", `1:${KEY_ONE},2:${KEY_TWO}`);
      const onKeyTwo = encrypt("x");
      vi.stubEnv("ENCRYPTION_KEYS", `1:${KEY_ONE}`);
      expect(() => decrypt(onKeyTwo)).toThrow(/needs key 2/);
    });

    it("fails a value encrypted under a different key with the same id", () => {
      vi.stubEnv("ENCRYPTION_KEY", KEY_ONE);
      vi.stubEnv("ENCRYPTION_KEYS", "");
      const value = encrypt("x");
      vi.stubEnv("ENCRYPTION_KEY", KEY_TWO);
      expect(() => decrypt(value)).toThrow(/failed authentication/);
    });

    it("never reuses an IV across writes", () => {
      vi.stubEnv("ENCRYPTION_KEYS", `2:${KEY_TWO}`);
      const ivs = new Set(
        Array.from({ length: 200 }, () => encrypt("same").split(":")[1]),
      );
      expect(ivs.size).toBe(200);
    });
  });

  describe("key configuration errors", () => {
    it("throws when no key is configured", () => {
      vi.stubEnv("ENCRYPTION_KEY", "");
      vi.stubEnv("ENCRYPTION_KEYS", "");
      expect(() => encrypt("x")).toThrow(EncryptionConfigError);
    });

    it("throws on a key that is not 64 hex characters without echoing it", () => {
      vi.stubEnv("ENCRYPTION_KEYS", "2:deadbeef");
      expect(() => encrypt("x")).toThrow(/key 2 must be 64 hex characters/);
      try {
        encrypt("x");
      } catch (err) {
        expect(String(err)).not.toContain("deadbeef");
      }
    });

    it("throws on an ENCRYPTION_KEY that is not 64 hex characters", () => {
      vi.stubEnv("ENCRYPTION_KEYS", "");
      vi.stubEnv("ENCRYPTION_KEY", "your-64-char-hex-key-here");
      expect(() => decrypt(gcmEncryptUnversioned("x"))).toThrow(
        EncryptionConfigError,
      );
    });

    it("throws on an entry without an id", () => {
      vi.stubEnv("ENCRYPTION_KEYS", KEY_TWO);
      expect(() => encrypt("x")).toThrow(/<id>:<64 hex characters>/);
    });

    it("throws on a non-positive or non-numeric id", () => {
      vi.stubEnv("ENCRYPTION_KEYS", `0:${KEY_TWO}`);
      expect(() => encrypt("x")).toThrow(/positive integers/);
      vi.stubEnv("ENCRYPTION_KEYS", `two:${KEY_TWO}`);
      expect(() => encrypt("x")).toThrow(/positive integers/);
    });

    it("throws on a duplicated id", () => {
      vi.stubEnv("ENCRYPTION_KEYS", `2:${KEY_TWO},2:${KEY_THREE}`);
      expect(() => encrypt("x")).toThrow(/key 2 more than once/);
    });

    it("throws when ENCRYPTION_KEY disagrees with key 1 in ENCRYPTION_KEYS", () => {
      vi.stubEnv("ENCRYPTION_KEY", KEY_ONE);
      vi.stubEnv("ENCRYPTION_KEYS", `2:${KEY_TWO},1:${KEY_THREE}`);
      expect(() => encrypt("x")).toThrow(/differs from key 1/);
    });

    it("accepts ENCRYPTION_KEY repeated as key 1 in ENCRYPTION_KEYS", () => {
      vi.stubEnv("ENCRYPTION_KEY", KEY_ONE);
      vi.stubEnv("ENCRYPTION_KEYS", `2:${KEY_TWO},1:${KEY_ONE}`);
      expect(decrypt(gcmEncryptUnversioned("x", KEY_ONE))).toBe("x");
    });

    it("fails legacy values once key 1 is retired", () => {
      vi.stubEnv("ENCRYPTION_KEY", "");
      vi.stubEnv("ENCRYPTION_KEYS", `2:${KEY_TWO}`);
      expect(() => decrypt(gcmEncryptUnversioned("x", KEY_ONE))).toThrow(
        /needs key 1/,
      );
    });
  });
});
