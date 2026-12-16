import { parseTextproto } from "codegen/readers/trailbase/textproto";

// Messages have no prototype, so `toEqual` compares them with plain objects
describe("Codegen [ TrailBase textproto ]", () => {
  it("should read fields, nested messages and lists", () => {
    const parsed = parseTextproto(`
      # A comment
      server { application_name: "app" }
      record_apis: [{
        name: "todos"
        acl_world: [CREATE, READ]
        enable_subscriptions: true
      }, {
        name: "notes"
      }]
    `);

    expect(parsed).toEqual({
      server: [{ application_name: ["app"] }],
      record_apis: [
        { name: ["todos"], acl_world: ["CREATE", "READ"], enable_subscriptions: ["true"] },
        { name: ["notes"] },
      ],
    });
  });

  it("should collect a repeated field written more than once", () => {
    const parsed = parseTextproto(`record_apis { name: "a" } record_apis < name: 'b' >; record_apis: [{ name: "c" }]`);

    expect(parsed.record_apis).toEqual([{ name: ["a"] }, { name: ["b"] }, { name: ["c"] }]);
  });

  it("should read numbers, escapes and adjacent strings", () => {
    const parsed = parseTextproto(String.raw`port: 4000, ratio: 0.5 title: "a \"b\"\n" "c" tag: 'it\'s'`);

    expect(parsed).toEqual({ port: [4000], ratio: [0.5], title: ['a "b"\nc'], tag: ["it's"] });
  });

  it("should keep a hash inside a string", () => {
    expect(parseTextproto(`name: "a # b"`)).toEqual({ name: ["a # b"] });
  });

  it("should fail on a message that is not closed", () => {
    expect(() => parseTextproto(`server { name: "app"`)).toThrow('Expected "}" before the end of the file');
  });

  it("should fail on a string that is not closed", () => {
    expect(() => parseTextproto(`name: "app`)).toThrow("Unexpected character at offset 6");
  });

  it("should fail on a field without a value", () => {
    expect(() => parseTextproto(`name:`)).toThrow("Unexpected end of the file");
  });

  it("should not let a field named __proto__ change the prototype", () => {
    const parsed = parseTextproto(`__proto__ { polluted: 1 }`);

    expect(Object.getPrototypeOf(parsed)).toBeNull();
    expect(parsed.__proto__).toEqual([{ polluted: [1] }]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
