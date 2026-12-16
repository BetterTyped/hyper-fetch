import { getEmitterOperations } from "codegen/emitters/operations";
import type { Document } from "codegen/openapi/openapi.types";

const document = (paths?: unknown) =>
  ({ openapi: "3.0.0", info: { title: "Api", version: "1.0.0" }, paths }) as Document;

describe("Codegen [ Emitter operations ]", () => {
  describe("When the document has no operations", () => {
    it("should list none for a document without paths or with an empty path item", () => {
      expect(getEmitterOperations(document())).toStrictEqual([]);
      expect(getEmitterOperations(document({ "/pets": undefined }))).toStrictEqual([]);
    });
  });

  describe("When a path item shares parameters", () => {
    it("should replace a shared parameter only with one of the same name and location", () => {
      const [operation] = getEmitterOperations(
        document({
          "/pets/{petId}": {
            parameters: [
              { name: "petId", in: "path", required: true, schema: { type: "string" } },
              { name: "limit", in: "query", schema: { type: "integer" } },
            ],
            get: {
              operationId: "getPet",
              parameters: [
                { name: "petId", in: "path", required: true, schema: { type: "integer" } },
                { name: "limit", in: "header", schema: { type: "string" } },
              ],
              responses: {},
            },
          },
        }),
      );

      expect(operation.parameters.map(({ name, in: location }) => `${location}:${name}`)).toStrictEqual([
        "query:limit",
        "path:petId",
        "header:limit",
      ]);
      expect(operation.parameters[1].schema).toStrictEqual({ type: "integer" });
    });
  });
});
