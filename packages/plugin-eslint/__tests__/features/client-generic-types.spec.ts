import tsParser from "@typescript-eslint/parser";
import { RuleTester } from "@typescript-eslint/rule-tester";
import { clientGenericTypes } from "client-generic-types";

const ruleTester = new RuleTester({
  languageOptions: { parser: tsParser },
});

ruleTester.run("client-generics-types", clientGenericTypes, {
  valid: [
    {
      code: `
      import { createClient } from "@hyper-fetch/core";
      const someClient = createClient<{error: any}>();
      `,
      options: [],
    },
    {
      code: `
      import { createClient } from "other-lib";
      const someClient = createClient<{foo: any, bar: any, baz: any}>();
      `,
      options: [],
    },
    {
      code: `
      import { createClient } from "other-lib";
      const someClient = createClient<number>();
      `,
      options: [],
    },
    {
      code: `
      const someClient = createClient<boolean>();
      `,
      options: [],
    },
    {
      code: `
      import { createClient } from "@hyper-fetch/core";
      const someClient = createClient<BaseClient & { error: ApiError }>();
      `,
      options: [],
    },
    {
      // a type reference is checked by TypeScript against the constraint
      code: `
      import { createClient } from "@hyper-fetch/core";
      const someClient = createClient<ClientType>();
      `,
    },
    {
      // other named imports from core are not createClient
      code: `
      import { Client } from "@hyper-fetch/core";
      const someClient = createClient<{foo: any}>();
      `,
    },
    {
      // a namespace member that is not createClient
      code: `
      import * as HF from "@hyper-fetch/core";
      const someClient = HF.createSomething<{foo: any}>();
      `,
    },
    {
      // createClient on an object that is not a HyperFetch import
      code: `
      import * as HF from "@hyper-fetch/core";
      const someClient = other.createClient<{foo: any}>();
      `,
    },
    {
      // createClient on a nested member
      code: `
      import * as HF from "@hyper-fetch/core";
      const someClient = HF.nested.createClient<{foo: any}>();
      `,
    },
    {
      // computed access is not followed
      code: `
      import * as HF from "@hyper-fetch/core";
      const someClient = HF["createClient"]<{foo: any}>();
      `,
    },
    {
      // a private name is never the exported createClient
      code: `
      import * as HF from "@hyper-fetch/core";
      class Factory {
        #createClient = 1;
        make() {
          return HF.#createClient<{foo: any}>();
        }
      }
      `,
    },
  ],
  invalid: [
    {
      // an import named with a string is the same createClient
      code: `
      import { "createClient" as makeClient } from "@hyper-fetch/core";
      const someClient = makeClient<{eror: any}>();`,
      errors: [{ messageId: "unexpectedGenerics", data: { items: "eror" } }],
    },
    {
      // imports are hoisted, a call above the import is still a HyperFetch client
      code: `
      const someClient = createClient<{eror: any}>();
      import { createClient } from "@hyper-fetch/core";`,
      errors: [{ messageId: "unexpectedGenerics", data: { items: "eror" } }],
    },
    {
      // unknown key inside an intersection
      code: `
      import { createClient } from "@hyper-fetch/core";
      const someClient = createClient<BaseClient & { eror: any }>();`,
      errors: [{ messageId: "unexpectedGenerics", data: { items: "eror" } }],
    },
    {
      // namespace import
      code: `
      import * as HF from "@hyper-fetch/core";
      const someClient = HF.createClient<{eror: any}>();`,
      errors: [{ messageId: "unexpectedGenerics", data: { items: "eror" } }],
    },
    {
      // default import
      code: `
      import HF from "@hyper-fetch/core";
      const someClient = HF.createClient<{eror: any}>();`,
      errors: [{ messageId: "unexpectedGenerics", data: { items: "eror" } }],
    },
    {
      // an index signature has no key name, it is reported by its node type
      code: `
      import { createClient } from "@hyper-fetch/core";
      const someClient = createClient<{[key: string]: any}>();`,
      errors: [{ messageId: "unexpectedGenerics", data: { items: "TSIndexSignature" } }],
    },
    {
      // a computed key that is not a literal is reported by its node type
      code: `
      import { createClient } from "@hyper-fetch/core";
      const someClient = createClient<{[key]: any}>();`,
      errors: [{ messageId: "unexpectedGenerics", data: { items: "TSPropertySignature" } }],
    },
    {
      // typo check
      code: `
      import { createClient } from "@hyper-fetch/core";
      const someClient = createClient<{adapt: any}>();`,
      options: [],
      errors: [{ messageId: "unexpectedGenerics", data: { items: "adapt" } }],
    },
    {
      // extending check
      code: `
      import { createClient } from "@hyper-fetch/core";
      const someClient = createClient<{nonExisting: any}>();`,
      errors: [{ messageId: "unexpectedGenerics", data: { items: "nonExisting" } }],
    },
    {
      // empty check
      code: `
      import { createClient } from "@hyper-fetch/core";
      const someClient = createClient<{}>();`,
      errors: [{ messageId: "emptyGeneric" }],
    },
    {
      // not matching check
      code: `
      import { createClient } from "@hyper-fetch/core";
      const someClient = createClient<string>();`,
      errors: [{ messageId: "notMatchingGenerics" }],
    },
  ],
});
