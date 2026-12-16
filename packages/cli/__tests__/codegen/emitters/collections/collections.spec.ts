/**
 * @vitest-environment node
 */
import { createClient } from "@hyper-fetch/core";
import { createDb } from "@hyper-fetch/db";
import { emitCollections } from "codegen/emitters/collections/collections";
import type { ResourceCollectionsConfig } from "codegen/emitters/collections/collections";
import { generateSdk } from "codegen/generate-sdk";
import { execa } from "execa";
import * as fs from "fs-extra";
import * as path from "node:path";
import type { OpenAPIV3 } from "openapi-types";

const schemas = path.resolve(__dirname, "../../openapi/schemas");
const temp = path.resolve(__dirname, "../../__temp__/collections");

const fixtures = {
  "petstore-v3": path.join(schemas, "v3/petstore-expanded.json"),
  "petstore-v2": path.join(schemas, "v2/petstore-expanded.json"),
  "no-operation-id": path.join(schemas, "v3/no-operation-id.json"),
  library: path.join(schemas, "v3/library.json"),
  resources: path.join(schemas, "v3/resources.json"),
};

/** The config the resources fixture needs for what its schema cannot tell */
const resourcesConfig: ResourceCollectionsConfig = {
  resources: {
    feed: { version: "updatedAt", list: { rows: "data.entries", cursor: "meta.next", cursorParam: "cursor" } },
  },
};

type FixtureName = keyof typeof fixtures;
const fixtureNames = Object.keys(fixtures) as FixtureName[];

const generate = (name: FixtureName, output: string, collections?: ResourceCollectionsConfig) =>
  generateSdk({
    name,
    source: fixtures[name],
    output,
    cwd: temp,
    emit: { mocks: true, collections: true },
    collections,
  });

const read = (file: string) => fs.readFileSync(path.join(temp, file), "utf8");

/** The `.resource()` options of one generated collection, without line breaks */
const resourceOf = (code: string, name: string) => {
  const start = code.indexOf(`  ${name}: collection(`);
  const end = code.indexOf("\n  }),", start);
  return code.slice(start, end).replaceAll(/\s+/g, " ").trim();
};

describe("Codegen [ Collections emitter ]", () => {
  afterAll(() => {
    fs.removeSync(temp);
  });

  describe("When finding resources", () => {
    let code: string;
    let skipped: string[];

    beforeAll(async () => {
      ({ skipped } = await generate("resources", "rules", resourcesConfig));
      code = read("rules/resources.db.ts");
    });

    it("should validate rows with the schema of GET P/{param} and use the SDK node of P", () => {
      expect(resourceOf(code, "posts")).toStartWith(
        'posts: collection(postsSchema, { key: "id" }).resource(sdk.teams.$teamId.posts, { item: "$postId",',
      );
      expect(code).toContain('import { collection } from "@hyper-fetch/db";');
      expect(code.replaceAll(/\s+/g, " ")).toContain(
        'import { postsSchema, adminPostsSchema, commentsSchema, tagsSchema, itemsSchema, feedSchema, } from "./resources.schemas";',
      );
      expect(read("rules/resources.schemas.ts")).toContain(
        "export const postsSchema: StandardSchemaV1<GetPostResponseType, GetPostResponseType> = {",
      );
    });

    it("should type rows with rowType and write no schemas when validate is false", async () => {
      const { files } = await generate("resources", "rowtype", { ...resourcesConfig, validate: false });
      const rowTypeCode = read("rowtype/resources.db.ts");

      expect(resourceOf(rowTypeCode, "posts")).toStartWith(
        'posts: collection(rowType<GetPostResponseType>(), { key: "id" }).resource(sdk.teams.$teamId.posts, { item: "$postId",',
      );
      expect(rowTypeCode).toContain('import { collection, rowType } from "@hyper-fetch/db";');
      expect(rowTypeCode).not.toContain("resources.schemas");
      expect(files.map(({ emitter }) => emitter)).toStrictEqual(["sdk", "mocks", "collections"]);
    });

    it("should read the rows of a list that wraps them in one array field", () => {
      expect(resourceOf(code, "posts")).toContain("list: { rows: (response) => response.items,");
    });

    it("should send only the query params that are row fields of the same type as where filters", () => {
      // `authorId` is a string param for a number field, `limit` is not a field
      expect(resourceOf(code, "posts")).toContain('where: ["status"] }');
    });

    it("should update with $put when the item has no $patch", () => {
      expect(resourceOf(code, "posts")).toContain('update: { method: "$put" }');
    });

    it("should refetch after writes whose response is not the row", () => {
      // POST /comments answers 202 without a body, PATCH answers 204
      expect(resourceOf(code, "comments")).toContain(
        'insert: { onSuccess: "refetch" }, update: { onSuccess: "refetch" }',
      );
      expect(resourceOf(code, "posts")).not.toContain("onSuccess");
    });

    it("should leave out the list of another shape and say why", () => {
      expect(resourceOf(code, "comments")).toContain("list: false");
      expect(skipped).toContain(
        "comments: no list, GET /comments does not return rows of GET /comments/{commentId}. " +
          "Declare the collection of its rows by hand, or set collections.resources.comments.list.rows",
      );
    });

    it("should leave out the list of a resource without GET P", () => {
      expect(resourceOf(code, "tags")).toContain("list: false");
    });

    it("should name a resource after its path when the last segment is taken", () => {
      expect(resourceOf(code, "adminPosts")).toContain(".resource(sdk.admin.posts,");
    });

    it.each([
      ["the field named like the param", "tags", "slug"],
      ["id for a param that names an id", "posts", "id"],
      ["the x-hyperfetch-key extension", "items", "sku"],
    ])("should take %s as the key", (_, name, key) => {
      expect(resourceOf(code, name)).toContain(`{ key: ${JSON.stringify(key)} }`);
    });

    it("should skip what cannot become a collection and say why", () => {
      expect(skipped).toStrictEqual([
        "GET /avatars/{userId}: the response is not an object",
        "comments: no list, GET /comments does not return rows of GET /comments/{commentId}. " +
          "Declare the collection of its rows by hand, or set collections.resources.comments.list.rows",
        'files: no key, the row has no string or number field "fileId" or "id". Set collections.resources.files.key',
      ]);
      expect(code).not.toContain("files:");
      expect(code).not.toContain("avatars");
    });
  });

  describe("When the config sets what the schema cannot tell", () => {
    it("should write the rows, cursor, page and version of the config", async () => {
      await generate("resources", "config", resourcesConfig);

      expect(resourceOf(read("config/resources.db.ts"), "feed")).toBe(
        'feed: collection(feedSchema, { key: "id", version: "updatedAt" }).resource(sdk.feed, ' +
          '{ item: "$entryId", list: { rows: (response) => response.data.entries, ' +
          "cursor: (response) => response.meta?.next, " +
          "page: (cursor) => ({ queryParams: { cursor: cursor } }), },",
      );
    });

    it("should let the config key, list and where win over the schema", async () => {
      const { skipped } = await generate("resources", "overrides", {
        resources: {
          posts: { key: "title", list: { where: ["authorId"] } },
          files: { key: "name" },
          tags: { list: false },
          items: { key: "missing" },
        },
      });
      const code = read("overrides/resources.db.ts");

      expect(resourceOf(code, "posts")).toContain('{ key: "title" }');
      expect(resourceOf(code, "posts")).toContain('where: ["authorId"]');
      expect(resourceOf(code, "files")).toContain('{ key: "name" }');
      expect(skipped).toContain(
        'items: "missing" is not a string or number field of the row. Set collections.resources.items.key',
      );
    });

    it("should write paths that are not identifiers as quoted keys", async () => {
      await generate("resources", "quoted", {
        resources: { feed: { list: { rows: "data.entries", cursor: "meta.next-page", cursorParam: "page-cursor" } } },
      });

      const feed = resourceOf(read("quoted/resources.db.ts"), "feed");
      expect(feed).toContain('cursor: (response) => response.meta?.["next-page"]');
      expect(feed).toContain('queryParams: { "page-cursor": cursor }');
    });
  });

  describe("When the schema has edge cases", () => {
    let code: string;
    let skipped: string[];

    beforeAll(async () => {
      const json = (schema: unknown) => ({ description: "ok", content: { "application/json": { schema } } });
      const object = (properties: Record<string, unknown>, required: string[] = []) => ({
        type: "object",
        properties,
        required,
      });
      const node = (name: string) => ({
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "string" },
          children: { type: "array", items: { $ref: `#/components/schemas/${name}` } },
        },
      });
      fs.outputJsonSync(path.join(temp, "edge/openapi.json"), {
        openapi: "3.0.0",
        info: { title: "Edge", version: "1.0.0" },
        components: { schemas: { Node: node("Node"), NodeCopy: node("NodeCopy") } },
        paths: {
          "/blobs/{blobId}": { get: { operationId: "getBlob", responses: { "200": { description: "no body" } } } },
          "/{id}": { get: { operationId: "getRoot", responses: { "200": json(object({ id: { type: "string" } })) } } },
          "/mixed/{id}": {
            get: { operationId: "getMixed", responses: { "200": json({ allOf: [{ type: "string" }] }) } },
          },
          "/users": {
            get: { operationId: "listUsers", responses: { "200": { description: "no body" } } },
            post: { operationId: "createUser" },
          },
          "/users/{userId}": {
            get: {
              operationId: "getUser",
              responses: {
                "201": json(object({ other: { type: "string" } })),
                "200": json({
                  allOf: [object({ userId: { type: "string" } }, ["userId"]), object({ name: { type: "string" } })],
                }),
              },
            },
          },
          "/nodes": {
            get: {
              operationId: "listNodes",
              responses: { "200": json({ type: "array", items: { $ref: "#/components/schemas/NodeCopy" } }) },
            },
          },
          "/nodes/{id}": {
            get: { operationId: "getNode", responses: { "200": json({ $ref: "#/components/schemas/Node" }) } },
          },
          "/posts/{postId}": {
            get: { operationId: "getPost", responses: { "200": json(object({ id: { type: "integer" } })) } },
          },
          "/admin/posts/{postId}": {
            get: { operationId: "getAdminPost", responses: { "200": json(object({ id: { type: "integer" } })) } },
          },
          "/admin-posts/{postId}": {
            get: { operationId: "getAdminPostAlias", responses: { "200": json(object({ id: { type: "integer" } })) } },
          },
          "/v1.0/{id}": {
            get: { operationId: "getVersion", responses: { "200": json(object({ id: { type: "integer" } })) } },
          },
          "/v1_0/{id}": {
            get: { operationId: "getVersionAlias", responses: { "200": json(object({ id: { type: "integer" } })) } },
          },
          "/2fa/{id}": {
            get: { operationId: "getCode", responses: { "200": json(object({ id: { type: "integer" } })) } },
          },
          "/v1.0/widgets/{widgetId}": {
            get: { operationId: "getWidget", responses: { "200": json(object({ id: { type: "integer" } })) } },
          },
        },
      });
      ({ skipped } = await generateSdk({
        name: "edge",
        source: "edge/openapi.json",
        output: "edge",
        cwd: temp,
        emit: { collections: true },
      }));
      code = read("edge/edge.db.ts");
    });

    it("should skip reads without a body, without a name or with a response that is not an object", () => {
      expect(skipped).toContain("GET /blobs/{blobId}: the response has no schema");
      expect(skipped).toContain("GET /{id}: the resource has no path segment to name it after");
      expect(skipped).toContain("GET /mixed/{id}: the response is not an object");
    });

    it("should skip a resource whose short and long names are both taken", () => {
      expect(resourceOf(code, "posts")).toContain("sdk.posts");
      expect(resourceOf(code, "adminPosts")).toContain("sdk.admin.posts");
      expect(skipped).toContain('GET /admin-posts/{postId}: another resource has the name "adminPosts"');
    });

    it("should read the row of the lowest 2xx", () => {
      expect(resourceOf(code, "users")).toContain('collection(usersSchema, { key: "userId" })');
      expect(resourceOf(code, "users")).toContain("list: false");
      expect(resourceOf(code, "users")).toContain('insert: { onSuccess: "refetch" }');
      expect(skipped).toContain(
        "users: no list, GET /users does not return rows of GET /users/{userId}. Declare the collection of its rows by hand, or set collections.resources.users.list.rows",
      );
    });

    it("should match a list of an equal schema that contains itself, whatever its $id", () => {
      expect(resourceOf(code, "nodes")).not.toContain("list:");
      expect(skipped.filter((reason) => reason.startsWith("nodes"))).toStrictEqual([]);
    });

    it("should quote SDK keys that are not identifiers, and name their schemas with identifiers", () => {
      expect(resourceOf(code, "widgets")).toContain('.resource(sdk["v1.0"].widgets, {');
      expect(code).toContain('"v1.0": collection(v1_0Schema, { key: "id" }).resource(sdk["v1.0"], {');
      expect(code).toContain('v1_0: collection(v1_0Schema2, { key: "id" }).resource(sdk.v1_0, {');
      expect(code).toContain('"2fa": collection(_2faSchema, { key: "id" }).resource(sdk["2fa"], {');
    });
  });

  describe("When the row is an allOf of objects", () => {
    it("should read the key and required fields of every part, and skip allOf with a part that is not an object", async () => {
      const part = (properties: OpenAPIV3.SchemaObject["properties"], required: string[]): OpenAPIV3.SchemaObject => ({
        type: "object",
        properties,
        required,
      });
      const row = { allOf: [part({ userId: { type: "string" } }, ["userId"]), part({ name: { type: "string" } }, [])] };
      const ok = (schema: OpenAPIV3.SchemaObject) => ({
        "200": { description: "ok", content: { "application/json": { schema } } },
      });

      // emitCollections reads allOf itself, for documents whose allOf the SDK generator did not merge
      const { code, skipped } = await emitCollections({
        sdkImport: "./users.sdk",
        schemasImport: "./users.schemas",
        document: {
          openapi: "3.0.0",
          info: { title: "Users", version: "1.0.0" },
          paths: {
            "/users/{userId}": { get: { operationId: "getUser", responses: ok(row) }, put: { responses: ok(row) } },
            "/mixed/{id}": { get: { operationId: "getMixed", responses: ok({ allOf: [row, { type: "string" }] }) } },
          },
        },
      });

      expect(resourceOf(code, "users")).toContain('{ key: "userId" }');
      expect(resourceOf(code, "users")).toContain('update: { method: "$put" }');
      expect(skipped).toStrictEqual(["GET /mixed/{id}: the response is not an object"]);
    });
  });

  describe("When generating twice", () => {
    it("should give identical files", async () => {
      await Promise.all(
        fixtureNames.map(async (name) => {
          await generate(name, "first", resourcesConfig);
          await generate(name, "second", resourcesConfig);

          expect(read(`second/${name}.db.ts`)).toBe(read(`first/${name}.db.ts`));
          expect(fs.existsSync(path.join(temp, `second/${name}.schemas.ts`))).toBe(
            fs.existsSync(path.join(temp, `first/${name}.schemas.ts`)),
          );
          if (fs.existsSync(path.join(temp, `first/${name}.schemas.ts`))) {
            expect(read(`second/${name}.schemas.ts`)).toBe(read(`first/${name}.schemas.ts`));
          }
        }),
      );
    });
  });

  describe("When type-checking the collections against their SDK and the db", () => {
    it("should compile the collections of every fixture, with schemas and with rowType", async () => {
      const directory = path.join(temp, "typecheck");
      const builds = [
        ...fixtureNames.map((name) => ({ name, folder: name, config: resourcesConfig })),
        { name: "resources" as const, folder: "resources-rowtype", config: { ...resourcesConfig, validate: false } },
      ];
      await Promise.all(
        builds.map(async ({ name, folder, config }) => {
          await generate(name, `typecheck/${folder}`, config);
          fs.writeFileSync(
            path.join(directory, folder, "usage.ts"),
            [
              `import { createClient } from "@hyper-fetch/core";`,
              `import { createDb } from "@hyper-fetch/db";`,
              `import { createSdk } from "./${name}.sdk";`,
              `import { mocks } from "./${name}.mocks";`,
              `import { createCollections } from "./${name}.db";`,
              `const sdk = createSdk(createClient({ url: "http://localhost" })).$configure(mocks);`,
              `export const db = createDb(createCollections(sdk));`,
            ].join("\n"),
          );
        }),
      );
      const assertions = `import { eq } from "@hyper-fetch/db";
import { db } from "./usage";

export const team = db.posts.where((post) => eq(post.teamId, 1));
export const published = db.posts.where((post) => eq(post.teamId, 1)).where((post) => eq(post.status, "published"));
export const replaced = db.posts.update(1, { title: "Next" });
export const removed = db.posts.delete(1);
export const tag = db.tags.findOne("news");
// @ts-expect-error tags have no list
export const tags = db.tags.where((tag) => eq(tag.label, "news")).get();
// @ts-expect-error an item cannot be updated, the API has no PATCH or PUT for it
db.items.update("sku-1", { id: 2 });
`;
      fs.writeFileSync(path.join(directory, "resources/assertions.ts"), assertions);
      fs.writeFileSync(path.join(directory, "resources-rowtype/assertions.ts"), assertions);
      fs.writeJsonSync(path.join(directory, "tsconfig.json"), {
        compilerOptions: {
          strict: true,
          noEmit: true,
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

  describe("When checking rows with the generated schemas", () => {
    /** The schema of each collection and the SDK path of the read its rows come from */
    const readsOf = (code: string) => {
      return [...code.matchAll(/(\w+Schema), \{[^}]*\}\)\.resource\(sdk\.([\w$.]+), \{\s*item: "(\$\w+)"/g)].map(
        ([, schema, node, item]) => ({ schema, read: `${node}.${item}.$get` }),
      );
    };
    type Schemas = Record<string, { "~standard": { validate: (value: unknown) => { issues?: unknown[] } } }>;

    it("should accept the item mock of every resource of every fixture", async () => {
      const checked = await Promise.all(
        fixtureNames.map(async (name) => {
          await generate(name, `mockcheck/${name}`, resourcesConfig);
          const reads = readsOf(read(`mockcheck/${name}/${name}.db.ts`));
          if (reads.length === 0) {
            return [];
          }
          const generated: Schemas = await import(path.join(temp, `mockcheck/${name}/${name}.schemas.ts`));
          const { mockData } = await import(path.join(temp, `mockcheck/${name}/${name}.mocks.ts`));
          return reads.map(({ schema, read: key }) => ({
            schema,
            issues: generated[schema]["~standard"].validate(mockData[key]).issues,
          }));
        }),
      );

      const results = checked.flat();
      expect(results.length).toBeGreaterThan(8);
      results.forEach((result) => {
        expect(result).toStrictEqual({ schema: result.schema, issues: undefined });
      });
    });

    it("should reject wrong types, missing required fields and bad enum values with their paths", async () => {
      await generate("petstore-v3", "reject");
      const { petSchema }: Schemas = await import(path.join(temp, "reject/petstore-v3.schemas.ts"));
      const { mockData } = await import(path.join(temp, "reject/petstore-v3.mocks.ts"));
      const pet: Record<string, unknown> = mockData["pet.$petId.$get"];
      const validate = (value: unknown) => petSchema["~standard"].validate(value).issues;
      const { name, ...nameless } = pet;

      expect(name).toBeString();
      expect(validate({ ...pet, id: "1" })).toStrictEqual([{ message: "Expected an integer", path: ["id"] }]);
      expect(validate(nameless)).toStrictEqual([{ message: "Required", path: ["name"] }]);
      expect(validate({ ...pet, status: "lost" })).toStrictEqual([
        { message: 'Expected one of "available", "pending", "sold"', path: ["status"] },
      ]);
      expect(validate({ ...pet, tags: [{ id: "x" }] })).toStrictEqual([
        { message: "Expected an integer", path: ["tags", 0, "id"] },
      ]);
    });

    it("should refuse to insert a row the schema rejects", async () => {
      await generate("petstore-v3", "refuse");
      const sdkModule = await import(path.join(temp, "refuse/petstore-v3.sdk.ts"));
      const { mocks } = await import(path.join(temp, "refuse/petstore-v3.mocks.ts"));
      const { createCollections } = await import(path.join(temp, "refuse/petstore-v3.db.ts"));
      const db = createDb(
        createCollections(sdkModule.createSdk(createClient({ url: "http://petstore.test" })).$configure(mocks)),
      );

      const inserted = await (
        db as unknown as Record<string, { insert: (row: unknown) => Promise<unknown> }>
      ).pet.insert({
        id: 1,
        photoUrls: [],
      });

      expect(inserted).toMatchObject({
        success: false,
        error: [{ message: "Required", path: ["name"] }],
      });
      db.destroy();
    });
  });

  describe("When a db runs the Petstore collections against the generated mocks", () => {
    type Generated = {
      sdk: { createSdk: (client: unknown) => { $configure: (defaults: unknown) => unknown } };
      mocks: { mocks: unknown; mockData: Record<string, any> };
      db: { createCollections: (sdk: unknown) => Parameters<typeof createDb>[0] };
    };
    const load = async (name: FixtureName): Promise<Generated> => {
      await generate(name, "runtime");
      return {
        sdk: await import(path.join(temp, `runtime/${name}.sdk.ts`)),
        mocks: await import(path.join(temp, `runtime/${name}.mocks.ts`)),
        db: await import(path.join(temp, `runtime/${name}.db.ts`)),
      };
    };
    type LooseQuery = { get: () => Promise<{ data: unknown }>; local: () => LooseQuery };
    type LooseCollection = {
      orderBy: (field: (row: Record<string, unknown>) => unknown) => LooseQuery;
      findOne: (key: unknown) => LooseQuery;
      insert: (row: unknown) => Promise<unknown>;
      update: (key: unknown, changes: unknown) => Promise<unknown>;
      delete: (key: unknown) => Promise<unknown>;
    };
    const createPetstoreDb = ({ sdk, mocks, db }: Generated) => {
      const client = createClient({ url: "http://petstore.test" });
      const instance = createDb(db.createCollections(sdk.createSdk(client).$configure(mocks.mocks)));
      // The generated types are checked by the type-check spec, the modules are loaded here at runtime
      return { collections: instance as unknown as Record<string, LooseCollection>, destroy: () => instance.destroy() };
    };

    it("should list the rows of the list mock", async () => {
      const generated = await load("petstore-v2");
      const db = createPetstoreDb(generated);

      const state = await db.collections.pets.orderBy((pet) => pet.id).get();

      const rows: { id: number }[] = generated.mocks.mockData["pets.$get"];
      expect(state.data).toStrictEqual(rows.toSorted((left, right) => left.id - right.id));
      db.destroy();
    });

    it("should find a row by key from the item mock", async () => {
      const generated = await load("petstore-v3");
      const db = createPetstoreDb(generated);
      const pet = generated.mocks.mockData["pet.$petId.$get"];

      const state = await db.collections.pet.findOne(pet.id).get();

      expect(state.data).toStrictEqual(pet);
      db.destroy();
    });

    it("should insert, update and delete through the mocked requests", async () => {
      const generated = await load("petstore-v3");
      const db = createPetstoreDb(generated);
      const user = generated.mocks.mockData["user.$username.$get"];
      const order = generated.mocks.mockData["store.order.$post"];

      const inserted = await db.collections.order.insert(order);
      expect(inserted).toMatchObject({ success: true, data: order });
      const found = await db.collections.order.findOne(order.id).local().get();
      expect(found.data).toStrictEqual(order);

      await db.collections.user.findOne(user.username).get();
      // PUT /user/{username} answers without the row, so the row is loaded again from the item mock
      const updated = await db.collections.user.update(user.username, { firstName: "Ada" });
      expect(updated).toMatchObject({ success: true });
      const refetched = await db.collections.user.findOne(user.username).local().get();
      expect(refetched.data).toStrictEqual(user);

      const deleted = await db.collections.order.delete(order.id);
      expect(deleted).toMatchObject({ success: true });
      const removed = await db.collections.order.findOne(order.id).local().get();
      expect(removed.data).toBeUndefined();
      db.destroy();
    });
  });
});
