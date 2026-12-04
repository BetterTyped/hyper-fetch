import { Client } from "@hyper-fetch/core";
import type { FirebaseAdminAdapter, FirestoreQueryParams } from "adapter";

import type { Tea } from "../../../../utils";

export const errorsTestSuite = (adapterFunction: () => ReturnType<typeof FirebaseAdminAdapter>) => {
  describe("when a method fails", () => {
    it("should resolve with the Firebase error instead of rejecting", async () => {
      const client = new Client({ url: "teas/" }).setAdapter(adapterFunction());
      const addReq = client.createRequest<{ response: Tea; payload: { name: string | undefined } }>()({
        endpoint: "",
        method: "addDoc",
      });
      const getReq = client.createRequest<{ response: Tea[] }>()({ endpoint: "", method: "getDocs" });

      const { data, error, status, success, extra } = await addReq.send({ payload: { name: undefined } });

      expect(data).toBeNull();
      expect(error).toBeInstanceOf(Error);
      expect(String(error)).toContain("undefined");
      expect(status).toBe("error");
      expect(success).toBe(false);
      expect(extra).toStrictEqual({});

      const { data: teas } = await getReq.send();
      expect(teas).toHaveLength(10);
    });

    it("should resolve with an error for a constraint it does not know", async () => {
      const client = new Client({ url: "teas/" }).setAdapter(adapterFunction());
      const req = client.createRequest<{ response: Tea[]; queryParams?: FirestoreQueryParams }>()({
        endpoint: "",
        method: "getDocs",
      });

      const { data, error, status } = await req.send({
        // @ts-expect-error - not a Firestore constraint
        queryParams: [{ type: "near", values: [] }],
      });

      expect(data).toBeNull();
      expect(error).toStrictEqual(new Error("Unknown method near"));
      expect(status).toBe("error");
    });
  });
};
