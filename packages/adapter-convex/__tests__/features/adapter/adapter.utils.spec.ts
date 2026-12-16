import { getConvexFunctionName } from "../../../src";
import { getConvexArgsKey } from "../../../src/adapter/adapter.utils";

describe("ConvexAdapter [ Utils ]", () => {
  describe("getConvexFunctionName", () => {
    it("turns an endpoint or topic into the function name of its module", () => {
      expect(getConvexFunctionName("/messages/list")).toBe("messages:list");
      expect(getConvexFunctionName("messages/list")).toBe("messages:list");
      expect(getConvexFunctionName("/folder/file/fn")).toBe("folder/file:fn");
      expect(getConvexFunctionName("/my-module/send")).toBe("my-module:send");
    });

    it("keeps a function name as it is, so mapping it again changes nothing", () => {
      expect(getConvexFunctionName("messages:list")).toBe("messages:list");
      expect(getConvexFunctionName(getConvexFunctionName("/folder/file/fn"))).toBe("folder/file:fn");
    });

    it("keeps a module name alone, which Convex reads as its default export", () => {
      expect(getConvexFunctionName("/messages")).toBe("messages");
      expect(getConvexFunctionName("")).toBe("");
    });
  });

  describe("getConvexArgsKey", () => {
    it("is the same for the same arguments in another order", () => {
      expect(getConvexArgsKey({ a: 1, b: { c: 2, d: 3 } })).toBe(getConvexArgsKey({ b: { d: 3, c: 2 }, a: 1 }));
    });

    it("is the same for no arguments and empty arguments", () => {
      expect(getConvexArgsKey()).toBe(getConvexArgsKey({}));
      expect(getConvexArgsKey(null)).toBe(getConvexArgsKey({}));
    });

    it("tells apart values JSON would write the same", () => {
      const keys = [
        { value: 1n },
        { value: "1" },
        { value: 1 },
        { value: NaN },
        { value: Infinity },
        { value: null },
        { value: new Uint8Array([1, 2]).buffer },
        { value: [1, 2] },
      ].map(getConvexArgsKey);

      expect(new Set(keys).size).toBe(keys.length);
    });
  });
});
