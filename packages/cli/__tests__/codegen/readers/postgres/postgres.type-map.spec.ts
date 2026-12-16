import { describeConnection } from "codegen/readers/postgres/postgres.reader";
import { toColumnType } from "codegen/readers/postgres/postgres.type-map";
import type { CatalogType } from "codegen/readers/postgres/postgres.types";

const type = (id: string, name: string, overrides: Partial<CatalogType> = {}): CatalogType => ({
  id,
  name,
  schema: "pg_catalog",
  kind: "b",
  elementId: "0",
  baseId: "0",
  ...overrides,
});

const types = new Map(
  [
    type("16", "bool"),
    type("20", "int8"),
    type("1700", "numeric"),
    type("25", "text"),
    type("1184", "timestamptz"),
    type("1186", "interval"),
    type("17", "bytea"),
    type("2950", "uuid"),
    type("3802", "jsonb"),
    type("114", "json"),
    type("869", "inet"),
    type("600", "point"),
    type("1009", "_text", { elementId: "25" }),
    type("22", "int2vector", { elementId: "21" }),
    type("100", "post_status", { schema: "public", kind: "e" }),
    type("101", "_post_status", { schema: "public", elementId: "100" }),
    type("102", "factor_type", { schema: "auth", kind: "e" }),
    type("103", "email", { schema: "public", kind: "d", baseId: "25" }),
    type("104", "short_email", { schema: "public", kind: "d", baseId: "103" }),
    type("105", "address", { schema: "public", kind: "c" }),
  ].map((item) => [item.id, item]),
);

describe("Codegen [ Postgres type mapping ]", () => {
  it.each([
    ["16", { kind: "boolean" }],
    ["20", { kind: "number" }],
    ["1700", { kind: "number" }],
    ["25", { kind: "string" }],
    ["1184", { kind: "string" }],
    ["1186", { kind: "string" }],
    ["17", { kind: "string" }],
    ["2950", { kind: "string" }],
    ["3802", { kind: "json" }],
    ["114", { kind: "json" }],
    ["869", { kind: "unknown" }],
    ["600", { kind: "unknown" }],
    ["105", { kind: "unknown" }],
    ["22", { kind: "unknown" }],
    ["999", { kind: "unknown" }],
  ])("should map type %s the way supabase gen types does", (typeId, expected) => {
    expect(toColumnType(typeId, types, "public")).toStrictEqual(expected);
  });

  it("should map an array to an array of its element type", () => {
    expect(toColumnType("1009", types, "public")).toStrictEqual({ kind: "array", item: { kind: "string" } });
    expect(toColumnType("101", types, "public")).toStrictEqual({
      kind: "array",
      item: { kind: "enum", name: "post_status" },
    });
  });

  it("should map a domain to its base type, through domains of domains", () => {
    expect(toColumnType("104", types, "public")).toStrictEqual({ kind: "string" });
  });

  it("should qualify an enum of another schema with that schema", () => {
    expect(toColumnType("102", types, "public")).toStrictEqual({ kind: "enum", name: "auth.factor_type" });
    expect(toColumnType("102", types, "auth")).toStrictEqual({ kind: "enum", name: "factor_type" });
  });
});

describe("Codegen [ Postgres connection ]", () => {
  it("should describe a connection without its password", () => {
    expect(describeConnection("postgresql://reader:s3cret@db.example.com:6543/app?sslmode=require")).toBe(
      "postgresql://reader@db.example.com:6543/app",
    );
  });

  it("should decode the user and leave out a missing one", () => {
    expect(describeConnection("postgres://read%40only:x@localhost/app")).toBe("postgres://read@only@localhost/app");
    expect(describeConnection("postgres://localhost/app")).toBe("postgres://localhost/app");
  });

  it("should not print a connection string that is not a URL", () => {
    expect(describeConnection("host=localhost password=s3cret")).toBe("the database");
  });
});
