import { createApiModel, getSdkKeys, loadApiModel } from "codegen/model/model";
import * as path from "node:path";
import type { OpenAPIV3 } from "openapi-types";

const schemas = path.resolve(__dirname, "../openapi/schemas");

const document = (paths: OpenAPIV3.PathsObject, components?: OpenAPIV3.ComponentsObject): OpenAPIV3.Document => ({
  openapi: "3.0.3",
  info: { title: "Test", version: "1.0.0" },
  paths,
  components,
});

describe("Codegen [ API model ]", () => {
  describe("when SDK keys are built", () => {
    it("should name params with $, camelCase kebab-case segments and add the method", () => {
      expect(getSdkKeys("/user-profiles/{profileId}/avatar", "GET")).toStrictEqual([
        "userProfiles",
        "$profileId",
        "avatar",
        "$get",
      ]);
      expect(getSdkKeys("/", "post")).toStrictEqual(["$post"]);
    });
  });

  describe("when a document is read", () => {
    it("should list every operation of the petstore by SDK path", async () => {
      const model = await loadApiModel({ source: path.join(schemas, "v3/petstore-expanded.json"), cwd: "/" });

      expect(model.operations.map((operation) => operation.sdkPath)).toEqual(
        expect.arrayContaining([
          "pet.$put",
          "pet.$post",
          "pet.findByStatus.$get",
          "pet.$petId.$get",
          "pet.$petId.uploadImage.$post",
          "store.order.$orderId.$delete",
          "user.$username.$get",
        ]),
      );
      expect(model.operations.find((operation) => operation.sdkPath === "pet.$petId.$get")).toMatchObject({
        id: "getPetById",
        method: "get",
        path: "/pet/{petId}",
        keys: ["pet", "$petId", "$get"],
        parameters: [{ name: "petId", in: "path", required: true, deprecated: false }],
      });
    });

    it("should read Swagger 2.0 into the same model", async () => {
      const model = await loadApiModel({ source: path.join(schemas, "v2/petstore-expanded.json"), cwd: "/" });
      const addPet = model.operations.find((operation) => operation.sdkPath === "pets.$post");

      expect(addPet?.body).toMatchObject({ mediaType: "application/json", required: true });
      expect(addPet?.body?.schema).toHaveProperty("properties.name");
    });

    it("should resolve $refs, merge path parameters and keep the document unchanged", async () => {
      const source = document(
        {
          "/pets/{petId}": {
            parameters: [
              { name: "petId", in: "path", required: true, schema: { type: "string" } },
              { name: "fields", in: "query", schema: { type: "string" } },
            ],
            get: {
              tags: ["pets"],
              deprecated: true,
              parameters: [{ name: "fields", in: "query", required: true, schema: { type: "integer" } }],
              responses: {
                "200": {
                  description: "The pet",
                  content: {
                    "application/xml": { schema: { type: "string" } },
                    "application/json": { schema: { $ref: "#/components/schemas/Pet" } },
                  },
                },
                "404": { description: "Not found" },
              },
            },
          },
        },
        { schemas: { Pet: { type: "object", properties: { id: { type: "string" } } } } },
      );
      const copy = structuredClone(source);

      const { operations } = await createApiModel(source);

      expect(operations).toStrictEqual([
        {
          id: "get_Pets$petId",
          method: "get",
          path: "/pets/{petId}",
          keys: ["pets", "$petId", "$get"],
          sdkPath: "pets.$petId.$get",
          parameters: [
            { name: "petId", in: "path", required: true, deprecated: false, schema: { type: "string" } },
            { name: "fields", in: "query", required: true, deprecated: false, schema: { type: "integer" } },
          ],
          responses: {
            "200": {
              mediaType: "application/json",
              schema: { type: "object", properties: { id: { type: "string" } } },
            },
            "404": undefined,
          },
          tags: ["pets"],
          deprecated: true,
        },
      ]);
      expect(source).toStrictEqual(copy);
    });

    it("should keep the last of two paths the SDK names the same, as the SDK does", async () => {
      const { operations } = await createApiModel(
        document({
          "/user-profiles": { get: { operationId: "first", responses: {} } },
          "/userProfiles": { get: { operationId: "second", responses: {} } },
        }),
      );

      expect(operations.map(({ id, sdkPath }) => ({ id, sdkPath }))).toStrictEqual([
        { id: "second", sdkPath: "userProfiles.$get" },
      ]);
    });

    it("should read circular schemas", async () => {
      const { operations } = await createApiModel(
        document(
          {
            "/nodes": {
              get: {
                responses: {
                  "200": {
                    description: "A tree",
                    content: { "application/json": { schema: { $ref: "#/components/schemas/Node" } } },
                  },
                },
              },
            },
          },
          {
            schemas: {
              Node: {
                type: "object",
                properties: { children: { type: "array", items: { $ref: "#/components/schemas/Node" } } },
              },
            },
          },
        ),
      );
      const node = operations[0]?.responses["200"]?.schema;

      expect(node).toHaveProperty("properties.children.items", node);
    });
  });
});
