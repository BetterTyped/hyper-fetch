import { OpenapiRequestGenerator } from "codegen/openapi/generator";
import { convertSwagger2 } from "codegen/openapi/swagger2";
import * as fs from "fs-extra";
import * as path from "node:path";
import type { OpenAPIV3 } from "openapi-types";

const info = { title: "Shop", version: "1.0.0" };

const swagger = (document: Record<string, unknown>) => ({ swagger: "2.0", info, paths: {}, ...document });

const operation = (document: OpenAPIV3.Document, route: string, method: "get" | "post" | "put" | "delete") => {
  return document.paths[route]![method] as OpenAPIV3.OperationObject;
};

describe("Swagger 2.0 [ Conversion ]", () => {
  describe("when the document is converted", () => {
    it("should keep info, tags, security, docs and extensions", () => {
      const document = convertSwagger2(
        swagger({
          tags: [{ name: "pets" }],
          security: [{ key: [] }],
          externalDocs: { url: "https://docs.example.com" },
          "x-logo": "logo.png",
        }),
      );

      expect(document).toStrictEqual({
        openapi: "3.0.3",
        info,
        tags: [{ name: "pets" }],
        security: [{ key: [] }],
        externalDocs: { url: "https://docs.example.com" },
        paths: {},
        components: {},
        "x-logo": "logo.png",
      });
    });

    it.each([
      [
        "host, base path and schemes",
        { host: "api.example.com", basePath: "/v1", schemes: ["http", "https"] },
        [{ url: "http://api.example.com/v1" }, { url: "https://api.example.com/v1" }],
      ],
      ["a host without schemes", { host: "api.example.com" }, [{ url: "https://api.example.com" }]],
      ["a base path alone", { basePath: "/v1" }, [{ url: "/v1" }]],
    ])("should write servers from %s", (_, fields, servers) => {
      expect(convertSwagger2(swagger(fields)).servers).toStrictEqual(servers);
    });

    it("should write no servers when the document has no host or base path", () => {
      expect(convertSwagger2(swagger({}))).not.toHaveProperty("servers");
    });
  });

  describe("when schemas are converted", () => {
    it("should move definitions to components and rewrite every reference", () => {
      const document = convertSwagger2(
        swagger({
          definitions: {
            Pet: {
              type: "object",
              properties: {
                owner: { $ref: "#/definitions/User" },
                tags: { type: "array", items: { $ref: "#/definitions/Tag" } },
              },
            },
          },
        }),
      );

      expect(document.components?.schemas?.Pet).toStrictEqual({
        type: "object",
        properties: {
          owner: { $ref: "#/components/schemas/User" },
          tags: { type: "array", items: { $ref: "#/components/schemas/Tag" } },
        },
      });
    });

    it("should convert x-nullable, string discriminators and files", () => {
      const document = convertSwagger2(
        swagger({
          definitions: {
            Pet: {
              type: "object",
              discriminator: "kind",
              properties: { name: { type: "string", "x-nullable": true }, photo: { type: "file" } },
            },
          },
        }),
      );

      expect(document.components?.schemas?.Pet).toStrictEqual({
        type: "object",
        discriminator: { propertyName: "kind" },
        properties: { name: { type: "string", nullable: true }, photo: { type: "string", format: "binary" } },
      });
    });

    it("should keep properties whose names are keywords", () => {
      const document = convertSwagger2(
        swagger({
          definitions: {
            Rule: {
              type: "object",
              properties: { discriminator: { type: "string" }, "x-nullable": { type: "boolean" } },
            },
          },
        }),
      );

      expect(document.components?.schemas?.Rule).toStrictEqual({
        type: "object",
        properties: { discriminator: { type: "string" }, "x-nullable": { type: "boolean" } },
      });
    });

    it("should keep references to other documents and drop x-nullable: false", () => {
      const document = convertSwagger2(
        swagger({
          definitions: {
            Pet: {
              type: "object",
              properties: { owner: { $ref: "users.json#/User" }, name: { type: "string", "x-nullable": false } },
            },
          },
        }),
      );

      expect(document.components?.schemas?.Pet).toStrictEqual({
        type: "object",
        properties: { owner: { $ref: "users.json#/User" }, name: { type: "string" } },
      });
    });
  });

  describe("when parameters are converted", () => {
    it("should write the style of every collection format where it differs from the default", () => {
      const document = convertSwagger2(
        swagger({
          paths: {
            "/pets/{ids}": {
              get: {
                parameters: [
                  { name: "ids", in: "path", required: true, type: "array", items: { type: "integer" } },
                  { name: "tags", in: "query", type: "array", items: { type: "string" }, collectionFormat: "ssv" },
                  { name: "kinds", in: "query", type: "array", items: { type: "string" }, collectionFormat: "pipes" },
                  { name: "X-Ids", in: "header", type: "array", items: { type: "string" }, collectionFormat: "csv" },
                ],
                responses: { 200: { description: "Pets" } },
              },
            },
          },
        }),
      );

      expect(operation(document, "/pets/{ids}", "get").parameters).toStrictEqual([
        { name: "ids", in: "path", required: true, schema: { type: "array", items: { type: "integer" } } },
        {
          name: "tags",
          in: "query",
          style: "spaceDelimited",
          explode: false,
          schema: { type: "array", items: { type: "string" } },
        },
        {
          name: "kinds",
          in: "query",
          style: "pipeDelimited",
          explode: false,
          schema: { type: "array", items: { type: "string" } },
        },
        { name: "X-Ids", in: "header", schema: { type: "array", items: { type: "string" } } },
      ]);
    });

    it("should keep allowEmptyValue and x-nullable on a parameter", () => {
      const document = convertSwagger2(
        swagger({
          paths: {
            "/pets": {
              get: {
                parameters: [{ name: "name", in: "query", type: "string", allowEmptyValue: true, "x-nullable": true }],
                responses: { 200: { description: "Pets" } },
              },
            },
          },
        }),
      );

      expect(operation(document, "/pets", "get").parameters).toStrictEqual([
        { name: "name", in: "query", allowEmptyValue: true, schema: { type: "string", nullable: true } },
      ]);
    });

    it("should move the schema of a parameter into schema", () => {
      const document = convertSwagger2(
        swagger({
          paths: {
            "/pets": {
              get: {
                parameters: [
                  { name: "limit", in: "query", type: "integer", format: "int32", minimum: 1, required: false },
                  { name: "tags", in: "query", type: "array", items: { type: "string" }, collectionFormat: "multi" },
                  { name: "ids", in: "query", type: "array", items: { type: "integer" } },
                  { name: "X-Trace", in: "header", type: "string", description: "Trace id" },
                ],
                responses: { 200: { description: "Pets" } },
              },
            },
          },
        }),
      );

      expect(operation(document, "/pets", "get").parameters).toStrictEqual([
        { name: "limit", in: "query", required: false, schema: { type: "integer", format: "int32", minimum: 1 } },
        {
          name: "tags",
          in: "query",
          style: "form",
          explode: true,
          schema: { type: "array", items: { type: "string" } },
        },
        {
          name: "ids",
          in: "query",
          style: "form",
          explode: false,
          schema: { type: "array", items: { type: "integer" } },
        },
        { name: "X-Trace", in: "header", description: "Trace id", schema: { type: "string" } },
      ]);
    });

    it("should turn a body parameter into the request body in every consumed media type", () => {
      const document = convertSwagger2(
        swagger({
          consumes: ["application/json", "application/xml"],
          paths: {
            "/pets": {
              post: {
                parameters: [{ name: "pet", in: "body", required: true, schema: { $ref: "#/definitions/Pet" } }],
                responses: { 201: { description: "Created" } },
              },
            },
          },
        }),
      );

      const { parameters, requestBody } = operation(document, "/pets", "post");
      expect(parameters).toBeUndefined();
      expect(requestBody).toStrictEqual({
        required: true,
        content: {
          "application/json": { schema: { $ref: "#/components/schemas/Pet" } },
          "application/xml": { schema: { $ref: "#/components/schemas/Pet" } },
        },
      });
    });

    it("should send form fields with a file as multipart form data", () => {
      const document = convertSwagger2(
        swagger({
          paths: {
            "/pets/{petId}/photo": {
              post: {
                parameters: [
                  { name: "petId", in: "path", required: true, type: "integer" },
                  { name: "file", in: "formData", required: true, type: "file", description: "The photo" },
                  { name: "caption", in: "formData", type: "string" },
                ],
                responses: { 200: { description: "Uploaded" } },
              },
            },
          },
        }),
      );

      const { parameters, requestBody } = operation(document, "/pets/{petId}/photo", "post");
      expect(parameters).toStrictEqual([{ name: "petId", in: "path", required: true, schema: { type: "integer" } }]);
      expect(requestBody).toStrictEqual({
        required: true,
        content: {
          "multipart/form-data": {
            schema: {
              type: "object",
              properties: {
                file: { type: "string", format: "binary", description: "The photo" },
                caption: { type: "string" },
              },
              required: ["file"],
            },
          },
        },
      });
    });

    it("should send form fields without a file as url encoded", () => {
      const document = convertSwagger2(
        swagger({
          paths: {
            "/login": {
              post: {
                parameters: [{ name: "user", in: "formData", type: "string" }],
                responses: { 200: { description: "Signed in" } },
              },
            },
          },
        }),
      );

      expect(operation(document, "/login", "post").requestBody).toStrictEqual({
        content: {
          "application/x-www-form-urlencoded": { schema: { type: "object", properties: { user: { type: "string" } } } },
        },
      });
    });

    it("should keep shared parameters as references and resolve a shared body", () => {
      const document = convertSwagger2(
        swagger({
          parameters: {
            limit: { name: "limit", in: "query", type: "integer" },
            pet: { name: "pet", in: "body", schema: { $ref: "#/definitions/Pet" } },
          },
          paths: {
            "/pets": {
              post: {
                parameters: [{ $ref: "#/parameters/limit" }, { $ref: "#/parameters/pet" }],
                responses: { 200: { description: "Created" } },
              },
            },
          },
        }),
      );

      const { parameters, requestBody } = operation(document, "/pets", "post");
      expect(parameters).toStrictEqual([{ $ref: "#/components/parameters/limit" }]);
      expect(requestBody).toStrictEqual({
        content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } },
      });
      expect(document.components?.parameters).toStrictEqual({
        limit: { name: "limit", in: "query", schema: { type: "integer" } },
      });
    });

    it("should keep path parameters on the path and give its body to every operation without one", () => {
      const document = convertSwagger2(
        swagger({
          paths: {
            "/pets/{petId}": {
              parameters: [
                { name: "petId", in: "path", required: true, type: "integer" },
                { name: "pet", in: "body", schema: { $ref: "#/definitions/Pet" } },
              ],
              put: { responses: { 200: { description: "Replaced" } } },
              post: {
                parameters: [{ name: "pet", in: "body", schema: { $ref: "#/definitions/NewPet" } }],
                responses: { 200: { description: "Changed" } },
              },
            },
          },
        }),
      );

      expect(document.paths["/pets/{petId}"]!.parameters).toStrictEqual([
        { name: "petId", in: "path", required: true, schema: { type: "integer" } },
      ]);
      expect(operation(document, "/pets/{petId}", "put").requestBody).toStrictEqual({
        content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } },
      });
      expect(operation(document, "/pets/{petId}", "post").requestBody).toStrictEqual({
        content: { "application/json": { schema: { $ref: "#/components/schemas/NewPet" } } },
      });
    });
  });

  describe("when responses are converted", () => {
    it("should write the schema, examples and headers in every produced media type", () => {
      const document = convertSwagger2(
        swagger({
          produces: ["application/xml"],
          paths: {
            "/pets": {
              get: {
                produces: ["application/json"],
                responses: {
                  200: {
                    description: "Pets",
                    schema: { type: "array", items: { $ref: "#/definitions/Pet" } },
                    examples: { "application/json": [{ id: 1 }] },
                    headers: { "X-Total": { type: "integer", description: "All pets" } },
                  },
                  default: { $ref: "#/responses/Error" },
                },
              },
            },
          },
          responses: { Error: { description: "Error", schema: { $ref: "#/definitions/Error" } } },
        }),
      );

      expect(operation(document, "/pets", "get").responses).toStrictEqual({
        200: {
          description: "Pets",
          headers: { "X-Total": { description: "All pets", schema: { type: "integer" } } },
          content: {
            "application/json": {
              schema: { type: "array", items: { $ref: "#/components/schemas/Pet" } },
              example: [{ id: 1 }],
            },
          },
        },
        default: { $ref: "#/components/responses/Error" },
      });
      expect(document.components?.responses).toStrictEqual({
        Error: {
          description: "Error",
          content: { "application/xml": { schema: { $ref: "#/components/schemas/Error" } } },
        },
      });
    });

    it("should write a response without a schema without content", () => {
      const document = convertSwagger2(
        swagger({ paths: { "/pets/{id}": { delete: { responses: { 204: { description: "Deleted" } } } } } }),
      );

      expect(operation(document, "/pets/{id}", "delete").responses).toStrictEqual({ 204: { description: "Deleted" } });
    });

    it("should give a response without a description an empty one, which OpenAPI 3 requires", () => {
      const document = convertSwagger2(swagger({ paths: { "/pets/{id}": { delete: { responses: { 204: {} } } } } }));

      expect(operation(document, "/pets/{id}", "delete").responses).toStrictEqual({ 204: { description: "" } });
    });
  });

  describe("when path items are converted", () => {
    it("should keep the summary, description and extensions of the path", () => {
      const document = convertSwagger2(
        swagger({
          paths: {
            "/pets": {
              summary: "Pets",
              description: "Every pet",
              "x-internal": true,
              get: { responses: { 200: { description: "Pets" } } },
            },
          },
        }),
      );

      expect(document.paths["/pets"]).toStrictEqual({
        summary: "Pets",
        description: "Every pet",
        "x-internal": true,
        get: { responses: { 200: { description: "Pets" } } },
      });
    });
  });

  describe("when security definitions are converted", () => {
    it("should write security schemes", () => {
      const document = convertSwagger2(
        swagger({
          securityDefinitions: {
            basic: { type: "basic" },
            key: { type: "apiKey", name: "api_key", in: "header", description: "The key" },
            oauth: {
              type: "oauth2",
              flow: "accessCode",
              authorizationUrl: "https://example.com/authorize",
              tokenUrl: "https://example.com/token",
              scopes: { "read:pets": "Read pets" },
            },
            machine: { type: "oauth2", flow: "application", tokenUrl: "https://example.com/token" },
          },
        }),
      );

      expect(document.components?.securitySchemes).toStrictEqual({
        basic: { type: "http", scheme: "basic" },
        key: { type: "apiKey", name: "api_key", in: "header", description: "The key" },
        oauth: {
          type: "oauth2",
          flows: {
            authorizationCode: {
              authorizationUrl: "https://example.com/authorize",
              tokenUrl: "https://example.com/token",
              scopes: { "read:pets": "Read pets" },
            },
          },
        },
        machine: {
          type: "oauth2",
          flows: { clientCredentials: { tokenUrl: "https://example.com/token", scopes: {} } },
        },
      });
    });

    it("should read an oauth2 scheme without a known flow as implicit and keep unknown types", () => {
      const document = convertSwagger2(
        swagger({
          securityDefinitions: {
            legacy: { type: "oauth2", authorizationUrl: "https://example.com/authorize", scopes: {} },
            custom: { type: "x-signature", "x-header": "X-Signature" },
          },
        }),
      );

      expect(document.components?.securitySchemes).toStrictEqual({
        legacy: {
          type: "oauth2",
          flows: { implicit: { authorizationUrl: "https://example.com/authorize", scopes: {} } },
        },
        custom: { type: "x-signature", "x-header": "X-Signature" },
      });
    });
  });

  describe("when the SDK is generated", () => {
    it("should give the body parameter as the payload and every operation a request model", async () => {
      const fixture = fs.readJsonSync(path.resolve(__dirname, "../schemas/v2/petstore-expanded.json"));

      const { sdkSchema, schemaTypes } = await new OpenapiRequestGenerator(
        convertSwagger2(fixture),
      ).generateRequestsFromSchema();

      expect(sdkSchema).toBe(
        [
          "export type SdkSchema = {",
          "  pets: {",
          '    $get: RequestModel<{ response: FindPetsResponseType; queryParams?: FindPetsQueryParams; error: FindPetsErrorType; endpoint: "/pets" }>;',
          '    $post: RequestModel<{ response: AddPetResponseType; payload: AddPetRequestBody; error: AddPetErrorType; endpoint: "/pets" }>;',
          "    $id: {",
          '      $get: RequestModel<{ response: FindPetByIdResponseType; error: FindPetByIdErrorType; endpoint: "/pets/:id" }>;',
          '      $delete: RequestModel<{ response: DeletePetResponseType; error: DeletePetErrorType; endpoint: "/pets/:id" }>;',
          "    };",
          "  };",
          "}",
        ].join("\n"),
      );
      expect(schemaTypes).toMatch(/namespace AddPet \{\s+export type RequestBody = Components\.Schemas\.NewPet;/);
    });
  });
});
