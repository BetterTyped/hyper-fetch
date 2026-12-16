import { createSdk as coreCreateSdk } from "@hyper-fetch/core";
import type { ClientInstance, RequestModel } from "@hyper-fetch/core";

declare namespace Components {
  namespace Schemas {
    export interface Category {
      id?: number; // int64
      name?: string;
    }
    export interface Pet {
      id?: number; // int64
      /**
       * example:
       * doggie
       */
      name: string;
      category?: Category;
      photoUrls: string[];
      /**
       * The pet's status in the store
       */
      status?: "available" | "pending" | "sold";
    }
  }
}
declare namespace Paths {
  namespace FindPetsByStatus {
    namespace Parameters {
      export type Status = "available" | "pending" | "sold";
    }
    export interface QueryParameters {
      status: Parameters.Status;
    }
    namespace Responses {
      export type $200 = Components.Schemas.Pet[];
      export interface $400 {}
    }
  }
  namespace GetPetById {
    namespace Parameters {
      export type PetId = number; // int64
    }
    export interface PathParameters {
      petId: Parameters.PetId /* int64 */;
    }
    namespace Responses {
      export type $200 = Components.Schemas.Pet;
      export interface $404 {}
    }
  }
}

export type FindPetsByStatusQueryParams = Paths.FindPetsByStatus.QueryParameters;
export type FindPetsByStatusErrorType = Paths.FindPetsByStatus.Responses.$400;
export type FindPetsByStatusResponseType = Paths.FindPetsByStatus.Responses.$200;

export type GetPetByIdPathParams = Paths.GetPetById.PathParameters;
export type GetPetByIdErrorType = Paths.GetPetById.Responses.$404;
export type GetPetByIdResponseType = Paths.GetPetById.Responses.$200;

export type SdkSchema = {
  pet: {
    findByStatus: {
      $get: RequestModel<{
        response: FindPetsByStatusResponseType;
        queryParams: FindPetsByStatusQueryParams;
        error: FindPetsByStatusErrorType;
        endpoint: "/pet/findByStatus";
      }>;
    };
    $petId: {
      $get: RequestModel<{ response: GetPetByIdResponseType; error: GetPetByIdErrorType; endpoint: "/pet/:petId" }>;
    };
  };
};

export type { Components };

/** URL segments of the keys which the SDK would not turn into the path of the schema */
export const sdkPathSegments: Record<string, string> = { findByStatus: "findByStatus" };

export const createSdk = <Client extends ClientInstance>(
  client: Client,
  options?: Parameters<typeof coreCreateSdk>[1] | undefined,
) => {
  return coreCreateSdk<Client, SdkSchema>(client, {
    ...options,
    pathSegments: { ...sdkPathSegments, ...options?.pathSegments },
  });
};
