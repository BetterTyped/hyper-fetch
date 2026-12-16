import { checkIntegrity, getIntegrity, INTEGRITY_PATTERN } from "registry/integrity";

describe("Registry [ Integrity ]", () => {
  it("should give the SRI sha256 of the text", () => {
    // printf hello | openssl dgst -sha256 -binary | base64
    expect(getIntegrity("hello")).toBe("sha256-LPJNul+wow4m6DsqxbninhsWHlwfp0JecwQzYpOLmCQ=");
    expect(getIntegrity("hello")).toMatch(INTEGRITY_PATTERN);
  });

  it("should hash multi-byte characters as UTF-8", () => {
    // printf 'zażółć' | openssl dgst -sha256 -binary | base64
    expect(getIntegrity("zażółć")).toBe("sha256-fu/l4wRshs7BnOEhXgoEckEk2UhGgAWh68St8mQ76hM=");
  });

  it("should leave out a byte order mark, which fetch drops from responses", () => {
    expect(getIntegrity("\uFEFFhello")).toBe(getIntegrity("hello"));
  });

  it("should pass a text which matches", () => {
    expect(() =>
      checkIntegrity({ text: "hello", integrity: getIntegrity("hello"), source: "https://a.com/x.json" }),
    ).not.toThrow();
  });

  it("should name the source and both hashes when the text changed", () => {
    expect(() =>
      checkIntegrity({ text: "hello!", integrity: getIntegrity("hello"), source: "https://a.com/x.json" }),
    ).toThrow(
      "The document at https://a.com/x.json does not match its integrity hash.\n" +
        `Expected ${getIntegrity("hello")}\nReceived ${getIntegrity("hello!")}\n` +
        "It changed since it was pinned. Nothing was written.",
    );
  });
});
