import { createHash } from "node:crypto";

/** Matches a `sha256-<base64>` integrity value */
export const INTEGRITY_PATTERN = /^sha256-[A-Za-z0-9+/]{43}=$/;

/**
 * The `sha256-<base64>` hash of a document's text, the same value `openssl dgst -sha256 -binary | base64` gives for the
 * file. A leading byte order mark is left out, since `fetch` drops it from responses.
 */
export const getIntegrity = (text: string): string => {
  const hash = createHash("sha256")
    .update(text.replace(/^\uFEFF/, ""), "utf8")
    .digest("base64");
  return `sha256-${hash}`;
};

/**
 * Throws when a document's text does not match its pinned hash, so a changed or replaced upstream document never
 * reaches the generator.
 */
export const checkIntegrity = ({ text, integrity, source }: { text: string; integrity: string; source: string }) => {
  const actual = getIntegrity(text);
  if (actual !== integrity) {
    throw new Error(
      `The document at ${source} does not match its integrity hash.\n` +
        `Expected ${integrity}\nReceived ${actual}\n` +
        "It changed since it was pinned. Nothing was written.",
    );
  }
};
