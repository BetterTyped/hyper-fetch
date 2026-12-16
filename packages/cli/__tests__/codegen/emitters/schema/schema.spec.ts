/**
 * @vitest-environment node
 */
import { emitSchemas } from "codegen/emitters/schema/schema";
import type { SchemaDefinition } from "codegen/emitters/schema/schema";
import { execa } from "execa";
import * as fs from "fs-extra";
import * as path from "node:path";

const temp = path.resolve(__dirname, "../../__temp__/schema");

type Issue = { message: string; path: PropertyKey[] };
type Result = { value?: unknown; issues?: Issue[] };
type GeneratedSchema = { "~standard": { version: number; vendor: string; validate: (value: unknown) => Result } };

let files = 0;

/** Writes the schemas, imports the file and gives its exports */
const load = async (schemas: SchemaDefinition[]): Promise<Record<string, GeneratedSchema>> => {
  files += 1;
  const file = path.join(temp, `runtime/schemas-${files}.ts`);
  fs.outputFileSync(file, await emitSchemas({ schemas }));
  return import(file);
};

/** One schema of `unknown` rows, loaded */
const single = async (schema: unknown) => {
  const { valueSchema } = await load([{ name: "valueSchema", schema, input: "unknown", output: "unknown" }]);
  return (value: unknown) => valueSchema["~standard"].validate(value);
};

const pet = {
  type: "object",
  required: ["id", "name"],
  properties: {
    id: { type: "integer" },
    name: { type: "string" },
    tag: { type: "string", nullable: true },
    status: { type: "string", enum: ["available", "pending", "sold"] },
    tags: {
      type: "array",
      items: { type: "object", required: ["name"], properties: { name: { type: "string" } } },
    },
    owner: { type: "object", properties: { email: { type: "string", format: "email" } } },
  },
};

describe("Codegen [ Schema emitter ]", () => {
  afterAll(() => {
    fs.removeSync(temp);
  });

  describe("When validating a row", () => {
    let validate: (value: unknown) => Result;

    beforeAll(async () => {
      validate = await single(pet);
    });

    it("should return a valid row unchanged", () => {
      const row = {
        id: 1,
        name: "Rex",
        tag: null,
        status: "sold",
        tags: [{ name: "good" }],
        owner: { email: "a@b.co" },
      };

      const result = validate(row);

      expect(result).toStrictEqual({ value: row });
      expect(result.value).toBe(row);
    });

    it("should report a wrong type at its path", () => {
      expect(validate({ id: "1", name: "Rex" }).issues).toStrictEqual([
        { message: "Expected an integer", path: ["id"] },
      ]);
      expect(validate({ id: 1.5, name: 7, tag: 3 }).issues).toStrictEqual([
        { message: "Expected an integer", path: ["id"] },
        { message: "Expected a string", path: ["name"] },
        { message: "Expected a string", path: ["tag"] },
      ]);
    });

    it("should report every missing required field", () => {
      expect(validate({}).issues).toStrictEqual([
        { message: "Required", path: ["id"] },
        { message: "Required", path: ["name"] },
      ]);
    });

    it("should report a value outside the enum", () => {
      expect(validate({ id: 1, name: "Rex", status: "gone" }).issues).toStrictEqual([
        { message: 'Expected one of "available", "pending", "sold"', path: ["status"] },
      ]);
    });

    it("should report issues of array items and nested objects with their full path", () => {
      const result = validate({
        id: 1,
        name: "Rex",
        tags: [{}, { name: 2 }],
        owner: { email: "not an address" },
      });

      expect(result.issues).toStrictEqual([
        { message: "Required", path: ["tags", 0, "name"] },
        { message: "Expected a string", path: ["tags", 1, "name"] },
        { message: "Expected an email address", path: ["owner", "email"] },
      ]);
    });

    it("should report a value that is not an object or an array where one is expected", () => {
      expect(validate(null).issues).toStrictEqual([{ message: "Expected an object", path: [] }]);
      expect(validate([]).issues).toStrictEqual([{ message: "Expected an object", path: [] }]);
      expect(validate({ id: 1, name: "Rex", tags: {} }).issues).toStrictEqual([
        { message: "Expected an array", path: ["tags"] },
      ]);
    });
  });

  describe("When checking string formats", () => {
    const cases: [format: string, valid: string, invalid: string][] = [
      ["email", "ada@example.com", "ada.example.com"],
      ["idn-email", "ada@exämple.com", "ada"],
      ["uuid", "0b6c1a9e-6f1d-4f2a-9c3e-2a1b3c4d5e6f", "0b6c1a9e-6f1d-4f2a-9c3e"],
      ["date", "2024-01-31", "31/01/2024"],
      ["date-time", "2024-01-31T10:20:30.123Z", "2024-01-31"],
      ["time", "10:20:30", "10:20"],
      ["uri", "https://example.com/a", "example.com"],
      ["url", "mailto:ada@example.com", "/relative"],
      ["ipv4", "192.0.2.10", "192.0.2.256"],
    ];

    it.each(cases)("should check %s strings", async (format, valid, invalid) => {
      const validate = await single({ type: "string", format });

      expect(validate(valid).issues).toBeUndefined();
      expect(validate(invalid).issues).toHaveLength(1);
    });

    it("should accept any string in a format it does not check", async () => {
      const validate = await single({ type: "string", format: "hostname" });

      expect(validate("not a host!").issues).toBeUndefined();
      expect(validate(1).issues).toStrictEqual([{ message: "Expected a string", path: [] }]);
    });
  });

  describe("When the schema uses other keywords", () => {
    it("should check numbers, booleans and lists of types", async () => {
      const number = await single({ type: "number" });
      const boolean = await single({ type: "boolean" });
      const union = await single({ type: ["string", "number"] });
      const nullableInteger = await single({ type: ["integer", "null"] });

      expect(number(1.5).issues).toBeUndefined();
      expect(number("1").issues).toStrictEqual([{ message: "Expected a number", path: [] }]);
      expect(boolean(false).issues).toBeUndefined();
      expect(boolean(0).issues).toStrictEqual([{ message: "Expected a boolean", path: [] }]);
      expect(union("a").issues).toBeUndefined();
      expect(union(1).issues).toBeUndefined();
      expect(union(true).issues).toStrictEqual([{ message: "Expected string or number", path: [] }]);
      expect(nullableInteger(null).issues).toBeUndefined();
      expect(nullableInteger(1.5).issues).toStrictEqual([{ message: "Expected an integer", path: [] }]);
    });

    it("should check a list of types that includes objects", async () => {
      const validate = await single({ type: ["object", "boolean"] });

      expect(validate({}).issues).toBeUndefined();
      expect(validate([]).issues).toStrictEqual([{ message: "Expected object or boolean", path: [] }]);
    });

    it("should allow null alone for type null, const null and an enum of null", async () => {
      const checks = await Promise.all([single({ type: "null" }), single({ const: null }), single({ enum: [null] })]);

      checks.forEach((validate) => {
        expect(validate(null).issues).toBeUndefined();
        expect(validate(0).issues).toStrictEqual([{ message: "Expected null", path: [] }]);
      });
    });

    it("should check const and enum values that are objects", async () => {
      const constant = await single({ const: { kind: "fixed" } });
      const choice = await single({ enum: [{ kind: "a" }, "b", null] });

      expect(constant({ kind: "fixed" }).issues).toBeUndefined();
      expect(constant({ kind: "other" }).issues).toStrictEqual([{ message: 'Expected {"kind":"fixed"}', path: [] }]);
      expect(choice({ kind: "a" }).issues).toBeUndefined();
      expect(choice("b").issues).toBeUndefined();
      expect(choice(null).issues).toBeUndefined();
      expect(choice("c").issues).toStrictEqual([{ message: 'Expected one of {"kind":"a"}, "b"', path: [] }]);
    });

    it("should check a primitive const", async () => {
      const validate = await single({ type: "string", const: "fixed" });

      expect(validate("fixed").issues).toBeUndefined();
      expect(validate("other").issues).toStrictEqual([{ message: 'Expected "fixed"', path: [] }]);
    });

    it("should check the values of a map, next to its known fields", async () => {
      const validate = await single({
        type: "object",
        properties: { total: { type: "integer" } },
        additionalProperties: { type: "string" },
      });

      expect(validate({ total: 1, a: "x" }).issues).toBeUndefined();
      expect(validate({ total: 1, a: 2 }).issues).toStrictEqual([{ message: "Expected a string", path: ["a"] }]);
    });

    it("should read objects and arrays from their keywords when the type is missing", async () => {
      const object = await single({ properties: { id: { type: "integer" }, note: {} } });
      const map = await single({ additionalProperties: { type: "integer" } });
      const list = await single({ items: { type: "string" } });
      const tuple = await single({ prefixItems: [{ type: "string" }] });

      expect(object({ id: 1, note: [1] }).issues).toBeUndefined();
      expect(object({ id: "1" }).issues).toStrictEqual([{ message: "Expected an integer", path: ["id"] }]);
      expect(map({ a: "1" }).issues).toStrictEqual([{ message: "Expected an integer", path: ["a"] }]);
      expect(list(["a", 1]).issues).toStrictEqual([{ message: "Expected a string", path: [1] }]);
      expect(tuple(["a", 1]).issues).toBeUndefined();
      expect(tuple("a").issues).toStrictEqual([{ message: "Expected an array", path: [] }]);
    });

    it("should check every part of allOf", async () => {
      const validate = await single({
        allOf: [
          { type: "object", required: ["id"], properties: { id: { type: "integer" } } },
          { type: "object", required: ["name"], properties: { name: { type: "string" } } },
          {},
        ],
      });

      expect(validate({ id: 1, name: "Rex" }).issues).toBeUndefined();
      expect(validate({ id: "1" }).issues).toStrictEqual([
        { message: "Expected an integer", path: ["id"] },
        { message: "Required", path: ["name"] },
      ]);
    });

    it("should read a null variant as nullable and check the one other variant", async () => {
      const validate = await single({ oneOf: [{ type: "null" }, { type: "string" }] });

      expect(validate(null).issues).toBeUndefined();
      expect(validate("a").issues).toBeUndefined();
      expect(validate(1).issues).toStrictEqual([{ message: "Expected a string", path: [] }]);
    });

    it("should accept a value that matches any variant", async () => {
      const validate = await single({ anyOf: [{ type: "string" }, { type: "integer" }] });

      expect(validate("a").issues).toBeUndefined();
      expect(validate(1).issues).toBeUndefined();
      expect(validate(true).issues).toStrictEqual([
        { message: "Expected a value that matches one of the variants", path: [] },
      ]);
    });

    it("should accept every value where nothing is checked", async () => {
      const checks = await Promise.all([
        single(true),
        single({}),
        single({ type: "file" }),
        single({ oneOf: [{ type: "string" }, {}] }),
        single({ oneOf: [{ type: "null" }] }),
        single({ oneOf: [true, { type: "string" }] }),
        single({ allOf: [{ description: "anything" }] }),
      ]);

      checks.forEach((validate) => {
        expect(validate({ any: "value" }).issues).toBeUndefined();
      });
    });

    it("should check a schema that contains itself at every depth", async () => {
      const node: Record<string, unknown> = {
        type: "object",
        required: ["id"],
        properties: { id: { type: "string" } },
      };
      (node.properties as Record<string, unknown>).children = { type: "array", items: node };
      const validate = await single(node);

      expect(validate({ id: "a", children: [{ id: "b", children: [{ id: "c" }] }] }).issues).toBeUndefined();
      expect(validate({ id: "a", children: [{ id: "b", children: [{}] }] }).issues).toStrictEqual([
        { message: "Required", path: ["children", 0, "children", 0, "id"] },
      ]);
    });
  });

  describe("When writing several schemas", () => {
    it("should print a schema the definitions share once, and give fields with one name their own check", async () => {
      const tag = { type: "object", required: ["name"], properties: { name: { type: "string" } } };
      const definitions: SchemaDefinition[] = [
        { name: "petSchema", schema: { type: "object", properties: { tag } }, input: "unknown", output: "unknown" },
        {
          name: "orderSchema",
          schema: {
            type: "object",
            properties: { tag, "first-name": { type: "string" }, firstName: { type: "integer" } },
          },
          input: "unknown",
          output: "unknown",
        },
      ];

      const code = await emitSchemas({ schemas: definitions });
      const { orderSchema } = await load(definitions);

      expect(code.match(/function checkPetSchemaTag\(/g)).toHaveLength(1);
      expect(code).toContain("function checkOrderSchemaFirstName2(");
      expect(orderSchema["~standard"].validate({ tag: {}, "first-name": 1, firstName: "a" }).issues).toStrictEqual([
        { message: "Required", path: ["tag", "name"] },
        { message: "Expected a string", path: ["first-name"] },
        { message: "Expected an integer", path: ["firstName"] },
      ]);
    });

    it("should give identical files on two runs", async () => {
      const definitions: SchemaDefinition[] = [{ name: "petSchema", schema: pet, input: "Pet", output: "Pet" }];

      expect(await emitSchemas({ schemas: definitions })).toBe(await emitSchemas({ schemas: definitions }));
    });

    it("should refuse a name that is not an identifier", async () => {
      await expect(
        emitSchemas({ schemas: [{ name: "pet-schema", schema: pet, input: "Pet", output: "Pet" }] }),
      ).rejects.toThrow('"pet-schema" cannot name a schema, it is not an identifier');
    });

    it("should write the schema text as data", async () => {
      const validate = await single({
        type: "object",
        required: ['"); globalThis.injected = true; ("'],
        // oxlint-disable-next-line no-template-curly-in-string -- the placeholder is the text under test
        properties: { "*/ x": { type: "string", enum: ["`${globalThis.injected}`"] } },
      });

      expect(validate({ "*/ x": "other" }).issues).toHaveLength(2);
      expect("injected" in globalThis).toBeFalse();
    });
  });

  describe("When type-checking the schemas", () => {
    it("should compile under strict settings and type the rows of a collection", async () => {
      const directory = path.join(temp, "typecheck");
      fs.outputFileSync(
        path.join(directory, "types.ts"),
        `export type Pet = { id: number; name: string; tag?: string | null };
export type PetInput = { name: string; tag?: string | null };
`,
      );
      fs.outputFileSync(
        path.join(directory, "schemas.ts"),
        await emitSchemas({
          imports: ['import type { Pet, PetInput } from "./types";'],
          schemas: [
            { name: "petSchema", schema: pet, input: "PetInput", output: "Pet" },
            { name: "anySchema", schema: {}, input: "unknown", output: "unknown" },
          ],
        }),
      );
      fs.outputFileSync(
        path.join(directory, "usage.ts"),
        `import { collection, createDb } from "@hyper-fetch/db";
import { petSchema } from "./schemas";

const pets = collection(petSchema, { key: "id" });
export const db = createDb({ pets });

export const read = async (): Promise<string | undefined> => {
  const { data } = await db.pets.findOne(1).local().get();
  return data?.name;
};
// @ts-expect-error the key is a field of the output type
collection(petSchema, { key: "missing" });
`,
      );
      fs.writeJsonSync(path.join(directory, "tsconfig.json"), {
        compilerOptions: {
          strict: true,
          noEmit: true,
          noUnusedLocals: true,
          noUnusedParameters: true,
          skipLibCheck: true,
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "Bundler",
          lib: ["ES2022", "DOM"],
          types: [],
        },
        include: ["**/*.ts"],
      });

      const { exitCode, stdout } = await execa("tsgo", ["-p", directory], {
        preferLocal: true,
        localDir: __dirname,
        reject: false,
      });

      expect(stdout).toBe("");
      expect(exitCode).toBe(0);
    });
  });
});
