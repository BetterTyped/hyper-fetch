import { useFetch } from "@hyper-fetch/react";
import { useState } from "react";

import type { Components } from "./api/petstore.sdk";
import { sdk } from "./client";

// Add a status to the enum in openapi.yaml and save: the SDK is generated again and this type follows.
type Status = NonNullable<Components.Schemas.Pet["status"]>;
const statuses: Status[] = ["available", "pending", "sold"];

const PetDetails = ({ petId }: { petId: number }) => {
  // `{petId}` in the schema path types `setParams()`.
  const { data, error, loading } = useFetch(sdk.pet.$petId.$get.setParams({ petId }));

  if (loading && !data) return <p aria-busy="true">Loading pet {petId}...</p>;
  if (error || !data) return <p className="error">Pet {petId} was not found.</p>;
  return (
    <p>
      <strong>{data.name}</strong> <mark>{data.status}</mark> {data.category?.name}
    </p>
  );
};

export const App = () => {
  const [status, setStatus] = useState<Status>("available");
  const [petId, setPetId] = useState<number | null>(null);

  // `status` is a required query param in openapi.yaml, so leaving it out does not compile.
  const { data, error, loading } = useFetch(sdk.pet.findByStatus.$get.setQueryParams({ status }));

  return (
    <main className="container">
      <hgroup>
        <h1>Pet store</h1>
        <p>An SDK the Vite plugin generates from openapi.yaml, again on every save of the schema.</p>
      </hgroup>
      <div role="group">
        {statuses.map((item) => (
          <button
            key={item}
            type="button"
            className={item === status ? undefined : "outline"}
            onClick={() => setStatus(item)}
          >
            {item}
          </button>
        ))}
      </div>
      {petId !== null && <PetDetails petId={petId} />}
      {loading && !data && <p aria-busy="true">Loading pets...</p>}
      {error && <p className="error">Could not load pets.</p>}
      <ul className="list">
        {data?.slice(0, 12).map((pet) => (
          <li key={pet.id}>
            <span>{pet.name}</span>
            {/* The shared demo data has ids too large for a JavaScript number, those can't be looked up. */}
            {pet.id !== undefined && Number.isSafeInteger(pet.id) && (
              <button type="button" className="outline secondary" onClick={() => setPetId(pet.id ?? null)}>
                #{pet.id}
              </button>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
};
