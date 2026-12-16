import { diffApiModels } from "codegen/diff/diff";
import type { DiffReport } from "codegen/diff/diff.types";
import { createApiModel } from "codegen/model/model";
import type { OpenAPIV3 } from "openapi-types";

type Schema = OpenAPIV3.SchemaObject;

const json = (schema: Schema | OpenAPIV3.ReferenceObject) => ({ "application/json": { schema } });

/** A small pet API. Each spec changes one thing in a copy and diffs it against this one. */
const createDocument = () => {
  const pet: Schema = {
    type: "object",
    required: ["id", "name"],
    properties: {
      id: { type: "integer" },
      name: { type: "string" },
      status: { type: "string", enum: ["available", "sold"] },
      tag: { type: "string" },
    },
  };
  const newPet: Schema = {
    type: "object",
    required: ["name"],
    properties: { name: { type: "string" }, tag: { type: "string" } },
  };
  const limit: OpenAPIV3.ParameterObject = { name: "limit", in: "query", schema: { type: "integer" } };
  const listPets: OpenAPIV3.OperationObject = {
    operationId: "listPets",
    parameters: [limit],
    responses: {
      "200": { description: "Pets", content: json({ type: "array", items: { $ref: "#/components/schemas/Pet" } }) },
    },
  };
  const createPet: OpenAPIV3.OperationObject = {
    operationId: "createPet",
    requestBody: { required: true, content: json({ $ref: "#/components/schemas/NewPet" }) },
    responses: {
      "201": { description: "Created", content: json({ $ref: "#/components/schemas/Pet" }) },
      "422": { description: "Invalid", content: json({ type: "object", properties: { message: { type: "string" } } }) },
    },
  };
  const getPet: OpenAPIV3.OperationObject = {
    operationId: "getPet",
    parameters: [{ name: "petId", in: "path", required: true, schema: { type: "integer" } }],
    responses: {
      "200": { description: "The pet", content: json({ $ref: "#/components/schemas/Pet" }) },
      "404": { description: "Not found" },
    },
  };
  const document: OpenAPIV3.Document = {
    openapi: "3.0.3",
    info: { title: "Pets", version: "1.0.0" },
    paths: { "/pets": { get: listPets, post: createPet }, "/pets/{petId}": { get: getPet } },
    components: { schemas: { Pet: pet, NewPet: newPet } },
  };
  return { document, pet, newPet, limit, listPets, createPet, getPet };
};

type Parts = ReturnType<typeof createDocument>;

/** Diffs the pet API against a copy changed by `change` */
const diff = async (change: (parts: Parts) => void): Promise<DiffReport> => {
  const before = createDocument();
  const after = createDocument();
  change(after);
  return diffApiModels(await createApiModel(before.document), await createApiModel(after.document));
};

/** The report without the fields every change repeats */
const summary = (report: DiffReport) => ({
  breaking: report.breaking.map(({ sdkPath, kind, message }) => `${sdkPath} ${kind}: ${message}`),
  nonBreaking: report.nonBreaking.map(({ sdkPath, kind, message }) => `${sdkPath} ${kind}: ${message}`),
});

describe("Codegen [ Diff ]", () => {
  it("should report nothing for the same API", async () => {
    await expect(diff(() => {})).resolves.toStrictEqual({ breaking: [], nonBreaking: [] });
  });

  describe("when operations change", () => {
    it("should report a removed operation as breaking, with its SDK path, method and path", async () => {
      const report = await diff(({ document }) => {
        delete document.paths["/pets/{petId}"];
      });

      expect(report).toStrictEqual({
        breaking: [
          {
            severity: "breaking",
            kind: "operation-removed",
            sdkPath: "sdk.pets.$petId.$get",
            method: "GET",
            path: "/pets/{petId}",
            message: "the operation was removed",
          },
        ],
        nonBreaking: [],
      });
    });

    it("should report an added operation as non-breaking", async () => {
      const report = await diff(({ document }) => {
        document.paths["/pets/{petId}"]!.delete = { responses: { "204": { description: "Deleted" } } };
      });

      expect(summary(report)).toStrictEqual({
        breaking: [],
        nonBreaking: ["sdk.pets.$petId.$delete operation-added: the operation was added"],
      });
    });

    it("should report a renamed path param as a removed and an added SDK path", async () => {
      const report = await diff(({ document, getPet }) => {
        delete document.paths["/pets/{petId}"];
        document.paths["/pets/{id}"] = {
          get: { ...getPet, parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }] },
        };
      });

      expect(summary(report)).toStrictEqual({
        breaking: ["sdk.pets.$petId.$get operation-removed: the operation was removed"],
        nonBreaking: ["sdk.pets.$id.$get operation-added: the operation was added"],
      });
    });

    it("should report a deprecation as non-breaking", async () => {
      const report = await diff(({ getPet }) => {
        getPet.deprecated = true;
      });

      expect(summary(report).nonBreaking).toStrictEqual([
        "sdk.pets.$petId.$get operation-deprecated: the operation is deprecated",
      ]);
    });
  });

  describe("when params change", () => {
    it("should report a new required query param as breaking and an optional one as non-breaking", async () => {
      const report = await diff(({ listPets }) => {
        listPets.parameters!.push(
          { name: "status", in: "query", required: true, schema: { type: "string" } },
          { name: "page", in: "query", schema: { type: "integer" } },
        );
      });

      expect(summary(report)).toStrictEqual({
        breaking: ["sdk.pets.$get parameter-added: query param `status` was added and is required"],
        nonBreaking: ["sdk.pets.$get parameter-added: query param `page` was added, optional"],
      });
    });

    it("should report a removed param and a param that became required as breaking", async () => {
      const removed = await diff(({ listPets }) => {
        listPets.parameters = [];
      });
      const required = await diff(({ limit }) => {
        limit.required = true;
      });

      expect(summary(removed).breaking).toStrictEqual([
        "sdk.pets.$get parameter-removed: query param `limit` was removed",
      ]);
      expect(summary(required).breaking).toStrictEqual([
        "sdk.pets.$get parameter-required: query param `limit` is required now",
      ]);
    });

    it("should report a param that became optional or deprecated as non-breaking", async () => {
      const before = createDocument();
      before.limit.required = true;
      const after = createDocument();
      after.limit.deprecated = true;

      const report = diffApiModels(await createApiModel(before.document), await createApiModel(after.document));

      expect(summary(report)).toStrictEqual({
        breaking: [],
        nonBreaking: [
          "sdk.pets.$get parameter-optional: query param `limit` is optional now",
          "sdk.pets.$get parameter-deprecated: query param `limit` is deprecated",
        ],
      });
    });

    it("should report a param accepting more types as non-breaking and fewer as breaking", async () => {
      const wider = await diff(({ limit }) => {
        limit.schema = { type: "integer", nullable: true };
      });
      const other = await diff(({ limit }) => {
        limit.schema = { type: "string" };
      });

      expect(summary(wider)).toStrictEqual({
        breaking: [],
        nonBreaking: ["sdk.pets.$get type-changed: query param `limit` type changed from integer to integer | null"],
      });
      expect(summary(other).breaking).toStrictEqual([
        "sdk.pets.$get type-changed: query param `limit` type changed from integer to string",
      ]);
    });
  });

  describe("when the payload changes", () => {
    it("should report a new required field as breaking and a new optional one as non-breaking", async () => {
      const report = await diff(({ newPet }) => {
        newPet.properties!.age = { type: "integer" };
        newPet.properties!.color = { type: "string" };
        newPet.required = ["name", "age"];
      });

      expect(summary(report)).toStrictEqual({
        breaking: ["sdk.pets.$post field-added: payload field `age` was added and is required"],
        nonBreaking: ["sdk.pets.$post field-added: payload field `color` was added, optional"],
      });
    });

    it("should report a field that became required as breaking and optional as non-breaking", async () => {
      const report = await diff(({ newPet }) => {
        newPet.required = ["tag"];
      });

      expect(summary(report)).toStrictEqual({
        breaking: ["sdk.pets.$post field-required: payload field `tag` is required now"],
        nonBreaking: ["sdk.pets.$post field-optional: payload field `name` is optional now"],
      });
    });

    it("should report a removed or a new required payload as breaking and a new optional one as not", async () => {
      const removed = await diff(({ createPet }) => {
        delete createPet.requestBody;
      });
      const optional = await diff(({ getPet }) => {
        getPet.requestBody = { content: json({ type: "object" }) };
      });

      expect(summary(removed).breaking).toStrictEqual(["sdk.pets.$post body-removed: payload was removed"]);
      expect(summary(optional)).toStrictEqual({
        breaking: [],
        nonBreaking: ["sdk.pets.$petId.$get body-added: payload was added, optional"],
      });
    });
  });

  describe("when responses change", () => {
    it("should report a removed response field as breaking on every operation that returns it", async () => {
      const report = await diff(({ pet }) => {
        delete pet.properties!.tag;
      });

      expect(summary(report)).toStrictEqual({
        breaking: [
          "sdk.pets.$get field-removed: response 200 field `[].tag` was removed",
          "sdk.pets.$post field-removed: response 201 field `tag` was removed",
          "sdk.pets.$petId.$get field-removed: response 200 field `tag` was removed",
        ],
        nonBreaking: [],
      });
    });

    it("should report a retyped response field as breaking", async () => {
      const report = await diff(({ pet }) => {
        pet.properties!.id = { type: "string" };
      });

      expect(summary(report).breaking).toContain(
        "sdk.pets.$petId.$get type-changed: response 200 field `id` type changed from integer to string",
      );
    });

    it("should report a response field that may be missing now as breaking", async () => {
      const report = await diff(({ pet }) => {
        pet.required = ["id", "status"];
      });

      expect(summary(report).breaking).toContain(
        "sdk.pets.$petId.$get field-optional: response 200 field `name` is optional now",
      );
      expect(summary(report).nonBreaking).toContain(
        "sdk.pets.$petId.$get field-required: response 200 field `status` is required now",
      );
    });

    it("should report a narrowed enum as breaking and a widened one as non-breaking", async () => {
      const narrowed = await diff(({ pet }) => {
        pet.properties!.status = { type: "string", enum: ["available"] };
      });
      const widened = await diff(({ pet }) => {
        pet.properties!.status = { type: "string", enum: ["available", "sold", "pending"] };
      });

      expect(summary(narrowed).breaking).toContain(
        'sdk.pets.$petId.$get enum-narrowed: response 200 field `status` no longer allows "sold"',
      );
      expect(summary(widened)).toMatchObject({
        breaking: [],
        nonBreaking: expect.arrayContaining([
          'sdk.pets.$petId.$get enum-widened: response 200 field `status` allows "pending" too',
        ]),
      });
    });

    it("should report a removed success response as breaking and a removed error response as not", async () => {
      const report = await diff(({ createPet }) => {
        createPet.responses = { "200": createPet.responses["201"]! };
      });

      expect(summary(report)).toStrictEqual({
        breaking: ["sdk.pets.$post response-removed: response 201 was removed"],
        nonBreaking: [
          "sdk.pets.$post response-removed: response 422 was removed",
          "sdk.pets.$post response-added: response 200 was added",
        ],
      });
    });

    it("should compare allOf members as one object", async () => {
      const report = await diff(({ getPet }) => {
        getPet.responses["200"] = {
          description: "The pet",
          content: json({
            allOf: [
              { type: "object", required: ["id"], properties: { id: { type: "integer" } } },
              {
                type: "object",
                required: ["name"],
                properties: { name: { type: "string" }, status: { type: "string", enum: ["available", "sold"] } },
              },
            ],
          }),
        };
      });

      expect(summary(report).breaking).toStrictEqual([
        "sdk.pets.$petId.$get field-removed: response 200 field `tag` was removed",
      ]);
    });

    it("should report changed oneOf variants as breaking", async () => {
      const report = await diff(({ getPet }) => {
        getPet.responses["200"] = {
          description: "The pet",
          content: json({ oneOf: [{ $ref: "#/components/schemas/Pet" }, { type: "string" }] }),
        };
      });

      expect(summary(report).breaking).toContain(
        "sdk.pets.$petId.$get variants-changed: response 200 `oneOf` variants changed",
      );
    });

    it("should end on circular schemas and report changes inside them", async () => {
      const tree = (fields: Record<string, Schema>): OpenAPIV3.Document => ({
        openapi: "3.0.3",
        info: { title: "Tree", version: "1.0.0" },
        paths: {
          "/nodes": {
            get: {
              responses: { "200": { description: "Tree", content: json({ $ref: "#/components/schemas/Node" }) } },
            },
          },
        },
        components: {
          schemas: {
            Node: {
              type: "object",
              properties: { ...fields, children: { type: "array", items: { $ref: "#/components/schemas/Node" } } },
            },
          },
        },
      });

      const report = diffApiModels(
        await createApiModel(tree({ label: { type: "string" } })),
        await createApiModel(tree({})),
      );

      expect(summary(report).breaking).toStrictEqual([
        "sdk.nodes.$get field-removed: response 200 field `label` was removed",
      ]);
    });

    it("should report a new required response field as non-breaking", async () => {
      const report = await diff(({ pet }) => {
        pet.properties!.age = { type: "integer" };
        pet.required = ["id", "name", "age"];
      });

      expect(summary(report)).toStrictEqual({
        breaking: [],
        nonBreaking: [
          "sdk.pets.$get field-added: response 200 field `[].age` was added",
          "sdk.pets.$post field-added: response 201 field `age` was added",
          "sdk.pets.$petId.$get field-added: response 200 field `age` was added",
        ],
      });
    });

    it("should report a deprecated response field as non-breaking", async () => {
      const report = await diff(({ pet }) => {
        pet.properties!.tag = { type: "string", deprecated: true };
      });

      expect(summary(report)).toStrictEqual({
        breaking: [],
        nonBreaking: [
          "sdk.pets.$get field-deprecated: response 200 field `[].tag` is deprecated",
          "sdk.pets.$post field-deprecated: response 201 field `tag` is deprecated",
          "sdk.pets.$petId.$get field-deprecated: response 200 field `tag` is deprecated",
        ],
      });
    });

    it("should report a response without a body now as breaking for success and not for errors", async () => {
      const report = await diff(({ createPet, getPet }) => {
        getPet.responses["200"] = { description: "The pet" };
        createPet.responses["422"] = { description: "Invalid" };
      });

      expect(summary(report)).toStrictEqual({
        breaking: ["sdk.pets.$petId.$get field-removed: response 200 has no body now"],
        nonBreaking: ["sdk.pets.$post field-removed: response 422 has no body now"],
      });
    });
  });

  describe("when the payload becomes required or optional", () => {
    const required = () => createDocument().document;
    const optional = () => {
      const { document, createPet } = createDocument();
      createPet.requestBody = { content: json({ $ref: "#/components/schemas/NewPet" }) };
      return document;
    };

    it("should report a payload that became required as breaking", async () => {
      const report = diffApiModels(await createApiModel(optional()), await createApiModel(required()));

      expect(summary(report)).toStrictEqual({
        breaking: ["sdk.pets.$post body-required: payload is required now"],
        nonBreaking: [],
      });
    });

    it("should report a payload that became optional as non-breaking", async () => {
      const report = diffApiModels(await createApiModel(required()), await createApiModel(optional()));

      expect(summary(report)).toStrictEqual({
        breaking: [],
        nonBreaking: ["sdk.pets.$post body-optional: payload is optional now"],
      });
    });

    it("should report a new required payload as breaking", async () => {
      const report = await diff(({ getPet }) => {
        getPet.requestBody = { required: true, content: json({ type: "object" }) };
      });

      expect(summary(report)).toStrictEqual({
        breaking: ["sdk.pets.$petId.$get body-added: payload was added and is required"],
        nonBreaking: [],
      });
    });
  });

  describe("when a schema changes its form", () => {
    it("should report a new enum as breaking and a removed enum as non-breaking", async () => {
      const added = await diff(({ newPet }) => {
        newPet.properties!.tag = { type: "string", enum: ["cat", "dog"] };
      });
      const removedFromResponse = await diff(({ pet }) => {
        pet.properties!.status = { type: "string" };
      });

      expect(summary(added)).toStrictEqual({
        breaking: ['sdk.pets.$post enum-narrowed: payload field `tag` only allows "cat", "dog" now'],
        nonBreaking: [],
      });
      expect(summary(removedFromResponse).nonBreaking).toContain(
        "sdk.pets.$petId.$get enum-widened: response 200 field `status` allows any value now",
      );
    });

    it("should read OpenAPI 3.1 type arrays like nullable", async () => {
      const report = await diff(({ pet }) => {
        pet.properties!.tag = { type: ["string", "null"] } as unknown as Schema;
      });

      expect(summary(report).breaking).toContain(
        "sdk.pets.$petId.$get type-changed: response 200 field `tag` type changed from string to string | null",
      );
    });

    it("should read a schema without a type as an object or an array by its keywords", async () => {
      const report = await diff(({ newPet, listPets }) => {
        delete newPet.type;
        listPets.responses["200"] = {
          description: "Pets",
          content: json({ items: { $ref: "#/components/schemas/Pet" } } as Schema),
        };
      });

      expect(report).toStrictEqual({ breaking: [], nonBreaking: [] });
    });

    it("should compare circular oneOf variants without reporting a change", async () => {
      const tree = (): OpenAPIV3.Document => ({
        openapi: "3.0.3",
        info: { title: "Tree", version: "1.0.0" },
        paths: {
          "/nodes": {
            get: {
              responses: { "200": { description: "Tree", content: json({ $ref: "#/components/schemas/Node" }) } },
            },
          },
        },
        components: {
          schemas: {
            Node: {
              oneOf: [
                { type: "string" },
                {
                  type: "object",
                  properties: { children: { type: "array", items: { $ref: "#/components/schemas/Node" } } },
                },
              ],
            },
          },
        },
      });

      const report = diffApiModels(await createApiModel(tree()), await createApiModel(tree()));

      expect(report).toStrictEqual({ breaking: [], nonBreaking: [] });
    });
  });
});
