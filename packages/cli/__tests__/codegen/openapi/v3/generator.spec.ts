/* eslint-disable @typescript-eslint/ban-ts-comment */
/**
 * @vitest-environment node
 */

import type { Document, Operation } from "codegen/openapi";
import { OpenapiRequestGenerator, getAvailableOperations } from "codegen/openapi";
import { HttpMethod } from "codegen/openapi/http-methods.enum";
import { promises as fsPromises } from "fs";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "path";

const expectedMetadata = {
  findPets: {
    id: "findPets",
    pathParametersType: undefined,
    queryParametersType: "Paths.FindPets.QueryParameters",
    requestBodyType: undefined,
    responseType: "Paths.FindPets.Responses.$200",
    path: "/pets",
    method: "GET",
  },
  addPet: {
    id: "addPet",
    pathParametersType: undefined,
    queryParametersType: undefined,
    requestBodyType: "Paths.AddPet.RequestBody",
    responseType: "Paths.AddPet.Responses.$200",
    path: "/pet",
    method: "POST",
  },
  find_pet_by_id: {
    id: "find_pet_by_id",
    pathParametersType: "Paths.FindPetById.PathParameters",
    queryParametersType: undefined,
    requestBodyType: undefined,
    responseType: "Paths.FindPetById.Responses.$200",
    path: "/pet/:id",
    method: "GET",
  },
  deletePet: {
    id: "deletePet",
    pathParametersType: "Paths.DeletePet.PathParameters",
    queryParametersType: undefined,
    requestBodyType: undefined,
    responseType: "any",
    path: "/pet/:petId",
    method: "DELETE",
  },
  updatePet: {
    id: "updatePet",
    pathParametersType: undefined,
    queryParametersType: undefined,
    requestBodyType: "Paths.UpdatePet.RequestBody",
    responseType: "Paths.UpdatePet.Responses.$200",
    path: "/pet",
    method: "PUT",
  },
};
const expectedOperationTypes = {
  FindPetsQueryParams: "export type FindPetsQueryParams = Paths.FindPets.QueryParameters",
  FindPetsResponseType: "export type FindPetsResponseType = Paths.FindPets.Responses.$200",
  AddPetRequestBody: "export type AddPetRequestBody = Paths.AddPet.RequestBody",
  AddPetResponseType: "export type AddPetResponseType = Paths.AddPet.Responses.$200",
  AddPetErrorType: "export type AddPetErrorType = Paths.AddPet.Responses.$405",
  FindPetByIdPathParams: "export type FindPetByIdPathParams = Paths.FindPetById.PathParameters",
  FindPetByIdResponseType: "export type FindPetByIdResponseType = Paths.FindPetById.Responses.$200",
  DeletePetPathParams: "export type DeletePetPathParams = Paths.DeletePet.PathParameters",
  DeletePetResponseType: "export type DeletePetResponseType = any",
  DeletePetErrorType: "export type DeletePetErrorType = Paths.DeletePet.Responses.$400",
  UpdatePetRequestBody: "export type UpdatePetRequestBody = Paths.UpdatePet.RequestBody",
  UpdatePetResponseType: "export type UpdatePetResponseType = Paths.UpdatePet.Responses.$200",
  UpdatePetErrorType:
    "export type UpdatePetErrorType = Paths.UpdatePet.Responses.$400 | Paths.UpdatePet.Responses.$404 | Paths.UpdatePet.Responses.$405",
};
const expectedRequests = [
  `export const findPets = client.createRequest<{response:FindPetsResponseType,queryParams?:FindPetsQueryParams}>()({method: "GET", endpoint: "/pets"})`,
  `export const addPet = client.createRequest<{response:AddPetResponseType,payload:AddPetRequestBody,error:AddPetErrorType}>()({method: "POST", endpoint: "/pet"})`,
  `export const deletePet = client.createRequest<{response:DeletePetResponseType,error:DeletePetErrorType}>()({method: "DELETE", endpoint: "/pet/:petId"})`,
  `export const updatePet = client.createRequest<{response:UpdatePetResponseType,payload:UpdatePetRequestBody,error:UpdatePetErrorType}>()({method: "PUT", endpoint: "/pet"})`,
];

describe("Generator", () => {
  let schema: string;

  beforeAll(async () => {
    const file = await fsPromises.readFile(path.resolve(__dirname, "../schemas/v3/petstore-expanded.json"), "utf8");
    schema = JSON.parse(file);

    // Ensure the directory exists before writing the file
    await fs.ensureDir(path.join(__dirname, "../__temp__"));
  });

  it("should generate hyper fetch requests", async () => {
    const { exportedTypes } = await OpenapiRequestGenerator.prepareSchema(schema as unknown as Document);
    getAvailableOperations(schema as unknown as Document).forEach((operation) => {
      const meta = OpenapiRequestGenerator.generateMethodMetadata(operation, exportedTypes);
      const operationTypes = OpenapiRequestGenerator.generateTypes(meta);
      const generatedRequest = OpenapiRequestGenerator.generateHyperFetchRequest(meta, operationTypes);

      if (expectedMetadata[meta.id as keyof typeof expectedMetadata]) {
        expect(meta).toMatchObject(expectedMetadata[meta.id as keyof typeof expectedMetadata]);

        Object.entries(operationTypes).forEach(([name, value]) => {
          expect(value).toStrictEqual(expectedOperationTypes[name as keyof typeof expectedOperationTypes]);
        });
        expect(expectedRequests).toContain(generatedRequest);
      }
    });
  });

  it("Should generate file with default name", async () => {
    const generator = new OpenapiRequestGenerator(schema);
    const generatedFileNamePath = await generator.generateFile({
      config: {
        tsx: true,
        aliases: { api: "api", hooks: "hooks", ui: "ui", components: "components", lib: "lib" },
        resolvedPaths: {
          cwd: __dirname,
          api: path.join(__dirname, "../__temp__"),
          hooks: path.join(__dirname, "hooks"),
          ui: path.join(__dirname, "ui"),
          components: path.join(__dirname, "components"),
          lib: path.join(__dirname, "lib"),
        },
      },
      fileName: "openapi.client",
    });
    expect(generatedFileNamePath).toEndWith("openapi.client.ts");
  });

  it("Should create the output directory when it does not exist", async () => {
    const outputDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-generate-"));
    const apiDirectory = path.join(outputDirectory, "src", "api");
    const generator = new OpenapiRequestGenerator(schema);

    try {
      const generatedFileNamePath = await generator.generateFile({
        config: {
          tsx: true,
          aliases: { api: "src/api", hooks: "hooks", ui: "ui", components: "components", lib: "lib" },
          resolvedPaths: {
            cwd: outputDirectory,
            api: apiDirectory,
            hooks: path.join(outputDirectory, "hooks"),
            ui: path.join(outputDirectory, "ui"),
            components: path.join(outputDirectory, "components"),
            lib: path.join(outputDirectory, "lib"),
          },
        },
        fileName: "openapi.client",
      });

      expect(generatedFileNamePath).toBe(path.join(apiDirectory, "openapi.client.ts"));
      expect(fs.existsSync(generatedFileNamePath)).toBeTrue();
    } finally {
      fs.removeSync(outputDirectory);
    }
  });

  it("Should generate file with js extension", async () => {
    const generator = new OpenapiRequestGenerator(schema);
    const generatedFileNamePath = await generator.generateFile({
      config: {
        tsx: false,
        aliases: { api: "api", hooks: "hooks", ui: "ui", components: "components", lib: "lib" },
        resolvedPaths: {
          cwd: __dirname,
          api: path.join(__dirname, "../__temp__"),
          hooks: path.join(__dirname, "hooks"),
          ui: path.join(__dirname, "ui"),
          components: path.join(__dirname, "components"),
          lib: path.join(__dirname, "lib"),
        },
      },
      fileName: "openapi.client",
    });
    expect(generatedFileNamePath).toEndWith("openapi.client.js");
  });

  it("Should generate file with provided name", async () => {
    const generator = new OpenapiRequestGenerator(schema);
    const generatedFileNamePath = await generator.generateFile({
      config: {
        tsx: true,
        aliases: { api: "api", hooks: "hooks", ui: "ui", components: "components", lib: "lib" },
        resolvedPaths: {
          cwd: __dirname,
          api: path.join(__dirname, "../__temp__"),
          hooks: path.join(__dirname, "hooks"),
          ui: path.join(__dirname, "ui"),
          components: path.join(__dirname, "components"),
          lib: path.join(__dirname, "lib"),
        },
      },
      fileName: "schemaApiRequests",
    });
    expect(generatedFileNamePath).toEndWith("schemaApiRequests.ts");
  });

  it("Should generate file with provided name without duplication for .ts ending if provided", async () => {
    const generator = new OpenapiRequestGenerator(schema);
    const generatedFileNamePath = await generator.generateFile({
      config: {
        tsx: true,
        aliases: { api: "api", hooks: "hooks", ui: "ui", components: "components", lib: "lib" },
        resolvedPaths: {
          cwd: __dirname,
          api: path.join(__dirname, "../__temp__"),
          hooks: path.join(__dirname, "hooks"),
          ui: path.join(__dirname, "ui"),
          components: path.join(__dirname, "components"),
          lib: path.join(__dirname, "lib"),
        },
      },
      fileName: "schemaApiRequests.ts",
    });
    expect(generatedFileNamePath).toEndWith("schemaApiRequests.ts");
  });

  // it("Should generate file with provided baseUrl", async () => {
  //   const baseUrl = "http://baseurl.com";
  //   const generator = new OpenapiRequestGenerator(schema);
  //   const generatedFileNamePath = await generator.generateFile({ url: "http://baseurl.com" });
  //   const imported = await import(generatedFileNamePath);
  //   expect(imported.client.url).toEqual(baseUrl);
  //
  // });

  describe("Operations without operationId", () => {
    let noIdSchema: Document;

    beforeAll(async () => {
      const file = await fsPromises.readFile(path.resolve(__dirname, "../schemas/v3/no-operation-id.json"), "utf8");
      noIdSchema = JSON.parse(file);
    });

    it("should resolve types by path and method", async () => {
      const { exportedTypes } = await OpenapiRequestGenerator.prepareSchema(noIdSchema);
      const operation = getAvailableOperations(noIdSchema).find(
        (op) => op.path === "/users/{userId}/posts-list" && op.method === "get",
      );

      const meta = OpenapiRequestGenerator.generateMethodMetadata(operation!, exportedTypes);

      expect(meta).toMatchObject({
        id: "get_Users$userIdPosts_list",
        pathParametersType: "Paths.Users$UserIdPostsList.PathParameters",
        queryParametersType: "Paths.Users$UserIdPostsList.Get.QueryParameters",
        requestBodyType: undefined,
        responseType: "Paths.Users$UserIdPostsList.Get.Responses.$200",
        errorType: "Paths.Users$UserIdPostsList.Get.Responses.$404",
        path: "/users/:userId/posts-list",
        method: "GET",
        queryParamsRequired: true,
      });
    });

    it("should use path level parameters for operations with operationId", async () => {
      const { exportedTypes } = await OpenapiRequestGenerator.prepareSchema(noIdSchema);
      const operation = getAvailableOperations(noIdSchema).find((op) => op.operationId === "createPost");

      const meta = OpenapiRequestGenerator.generateMethodMetadata(operation!, exportedTypes);

      expect(meta).toMatchObject({
        id: "createPost",
        pathParametersType: "Paths.Users$UserIdPostsList.PathParameters",
        requestBodyType: "Paths.CreatePost.RequestBody",
        responseType: "Paths.CreatePost.Responses.$201",
      });
    });

    it("should populate the SdkSchema", async () => {
      const { sdkSchema, generatedTypes } = await new OpenapiRequestGenerator(noIdSchema).generateRequestsFromSchema();
      const compact = sdkSchema.replaceAll(/\s+/g, " ");

      expect(compact).toContain(
        'users: { $userId: { postsList: { $get: RequestModel<{ response: GetUsers$userIdPostsListResponseType; queryParams: GetUsers$userIdPostsListQueryParams; error: GetUsers$userIdPostsListErrorType; endpoint: "/users/:userId/posts-list" }>;',
      );
      expect(compact).toContain(
        '$post: RequestModel<{ response: CreatePostResponseType; payload: CreatePostRequestBody; error: CreatePostErrorType; endpoint: "/users/:userId/posts-list" }>;',
      );
      expect(compact).toContain(
        '$get: RequestModel<{ response: GetResponseType; error: GetErrorType; endpoint: "/" }>;',
      );
      expect(compact).toContain("export type SdkSchema = {");
      expect(generatedTypes.join("\n")).toContain(
        "export type GetUsers$userIdPostsListResponseType = Paths.Users$UserIdPostsList.Get.Responses.$200",
      );
    });
  });

  describe("HTTP Method handling", () => {
    it("should use provided HTTP method in uppercase", async () => {
      const { exportedTypes } = await OpenapiRequestGenerator.prepareSchema(schema as unknown as Document);
      const operations = getAvailableOperations(schema as unknown as Document);

      // Find the POST operation (addPet)
      const postOperation = operations.find((op) => op.method === "post");
      const meta = OpenapiRequestGenerator.generateMethodMetadata(postOperation!, exportedTypes);

      expect(meta.method).toBe("POST");
    });

    it("should default to GET when no method is provided", async () => {
      const { exportedTypes } = await OpenapiRequestGenerator.prepareSchema(schema as unknown as Document);
      const operation = {
        // Minimal operation object without method
        operationId: "testOperation",
        path: "/test",
        method: undefined as any,
      };

      const meta = OpenapiRequestGenerator.generateMethodMetadata(operation, exportedTypes);

      expect(meta.method).toBe("get");
    });
  });

  describe("Error type handling", () => {
    let exportedTypes: any;

    beforeEach(async () => {
      exportedTypes = (await OpenapiRequestGenerator.prepareSchema(schema as unknown as Document)).exportedTypes;
    });

    it("should generate both error and response types when both are present", async () => {
      const operation: { operationId: string; path: string; method: string } & Partial<Operation> = {
        operationId: "testOperation",
        path: "/test",
        method: HttpMethod.GET,

        responses: {
          "200": { content: { "application/json": { schema: { type: "object" } } }, description: "" },
          "400": { content: { "application/json": { schema: { type: "object" } } }, description: "" },
        },
      };

      const meta = OpenapiRequestGenerator.generateMethodMetadata(operation, exportedTypes);
      meta.errorType = "ErrorType";
      meta.responseType = "ResponseType";

      const types = OpenapiRequestGenerator.generateTypes(meta);

      // Verify exact type strings are generated
      expect(types.TestOperationErrorType).toBe("export type TestOperationErrorType = ErrorType");
      expect(types.TestOperationResponseType).toBe("export type TestOperationResponseType = ResponseType");
    });

    it("should generate only response type when error type is null", async () => {
      const operation: { operationId: string; path: string; method: string } & Partial<Operation> = {
        operationId: "testOperation",
        path: "/test",
        method: HttpMethod.GET,
        responses: {
          "200": { content: { "application/json": { schema: { type: "object" } } }, description: "" },
        },
      };

      const meta = OpenapiRequestGenerator.generateMethodMetadata(operation, exportedTypes);
      // @ts-expect-error
      meta.errorType = null;
      meta.responseType = "ResponseType";

      const types = OpenapiRequestGenerator.generateTypes(meta);

      // Verify only response type is generated
      expect(types.TestOperationErrorType).toBeUndefined();
      expect(types.TestOperationResponseType).toBe("export type TestOperationResponseType = ResponseType");
    });

    it("should generate only error type when response type is null", async () => {
      const operation: { operationId: string; path: string; method: string } & Partial<Operation> = {
        operationId: "testOperation",
        path: "/test",
        method: HttpMethod.GET,
        responses: {
          "400": { content: { "application/json": { schema: { type: "object" } } }, description: "" },
        },
      };

      const meta = OpenapiRequestGenerator.generateMethodMetadata(operation, exportedTypes);
      meta.errorType = "ErrorType";
      // @ts-expect-error
      meta.responseType = null;

      const types = OpenapiRequestGenerator.generateTypes(meta);

      // Verify only error type is generated
      expect(types.TestOperationErrorType).toBe("export type TestOperationErrorType = ErrorType");
      expect(types.TestOperationResponseType).toBeUndefined();
    });

    it("should not generate any types when both are null", async () => {
      const operation: { operationId: string; path: string; method: string } & Partial<Operation> = {
        operationId: "testOperation",
        path: "/test",
        method: HttpMethod.GET,
      };

      const meta = OpenapiRequestGenerator.generateMethodMetadata(operation, exportedTypes);
      // @ts-expect-error
      meta.errorType = null;
      // @ts-expect-error
      meta.responseType = null;

      const types = OpenapiRequestGenerator.generateTypes(meta);

      // Verify no types are generated
      expect(types.TestOperationErrorType).toBeUndefined();
      expect(types.TestOperationResponseType).toBeUndefined();
    });
  });

  describe("Generic type handling", () => {
    let exportedTypes: any;

    beforeEach(async () => {
      exportedTypes = (await OpenapiRequestGenerator.prepareSchema(schema as unknown as Document)).exportedTypes;
    });

    it("should include generic type when present", async () => {
      const operation: { operationId: string; path: string; method: string } & Partial<Operation> = {
        operationId: "testOperation",
        path: "/test",
        method: HttpMethod.GET,
        responses: {
          "200": { content: { "application/json": { schema: { type: "object" } } }, description: "" },
        },
      };

      const meta = OpenapiRequestGenerator.generateMethodMetadata(operation, exportedTypes);

      const request = OpenapiRequestGenerator.generateHyperFetchRequest(meta, {
        TestOperationResponseType: "string",
      });
      expect(request).toBe(
        'export const testOperation = client.createRequest<{response:TestOperationResponseType}>()({method: "GET", endpoint: "/test"})',
      );
    });

    it("should generate basic request when genericType is falsy", async () => {
      const operation: { operationId: string; path: string; method: string } & Partial<Operation> = {
        operationId: "testOperation",
        path: "/test",
        method: HttpMethod.GET,
        responses: {
          "200": { content: { "application/json": { schema: { type: "object" } } }, description: "" },
        },
      };

      const meta = OpenapiRequestGenerator.generateMethodMetadata(operation, exportedTypes);

      const request = OpenapiRequestGenerator.generateHyperFetchRequest(meta, {});
      expect(request).toBe('export const testOperation = client.createRequest()({method: "GET", endpoint: "/test"})');
    });
  });

  describe("Request model type", () => {
    it("should type only the endpoint when the operation has no types", () => {
      expect(OpenapiRequestGenerator.generateRequestModelType({ id: "getUsers", path: "/users" }, {})).toBe(
        'RequestModel<{ endpoint: "/users" }>',
      );
    });

    it("should mark required query params as required", () => {
      const types = { GetUsersQueryParams: "export type GetUsersQueryParams = { page: number }" };

      expect(
        OpenapiRequestGenerator.generateRequestModelType(
          { id: "getUsers", path: "/users", queryParamsRequired: true },
          types,
        ),
      ).toBe('RequestModel<{ queryParams: GetUsersQueryParams; endpoint: "/users" }>');
      expect(
        OpenapiRequestGenerator.generateHyperFetchRequest(
          { id: "getUsers", path: "/users", method: "GET", queryParamsRequired: true },
          types,
        ),
      ).toBe(
        'export const getUsers = client.createRequest<{queryParams:GetUsersQueryParams}>()({method: "GET", endpoint: "/users"})',
      );
    });
  });

  describe("Schema tree", () => {
    it("should quote path keys which cannot be camelCased", async () => {
      const generator = new OpenapiRequestGenerator({
        openapi: "3.0.0",
        info: { title: "Reports", version: "1.0.0" },
        paths: {
          "/reports/q-1": {
            get: {
              operationId: "getFirstQuarter",
              responses: {
                "200": { description: "Report", content: { "application/json": { schema: { type: "string" } } } },
              },
            },
          },
        },
      });

      const { sdkSchema } = await generator.generateRequestsFromSchema();

      expect(sdkSchema).toContain('"q-1": {');
      expect(sdkSchema).toContain('endpoint: "/reports/q-1"');
    });
  });

  describe("Schema validation", () => {
    it("should reject references which end with a slash", async () => {
      const file = await fsPromises.readFile(path.resolve(__dirname, "../schemas/v3/broken-schema.json"), "utf8");
      const generator = new OpenapiRequestGenerator(JSON.parse(file));

      await expect(generator.generateRequestsFromSchema()).rejects.toThrow(
        /Schema validation failed[\s\S]*Invalid reference "#\/components\/schemas\/" - reference path cannot end with '\/'/,
      );
    });
  });
});
