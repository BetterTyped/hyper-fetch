import { useEffect } from "react";
import { Client, Provider, cacheExchange, fetchExchange, gql, useQuery } from "urql";

import type { User } from "../../../../shared/fixtures";
import { type ReactLib, UserView, install } from "../harness";

const client = new Client({ url: "http://stub.local/graphql", exchanges: [cacheExchange, fetchExchange] });

const GET_USER = gql`
  query GetUser($id: ID!) {
    user(id: $id) {
      id
      version
      name
      username
      email
      phone
      website
      address {
        street
        suite
        city
        zipcode
        geo {
          lat
          lng
        }
      }
      company {
        name
        catchPhrase
        bs
      }
      tags
    }
  }
`;

/* urql has no "refetch everything" call: each query hands out its own reexecute function */
const refetchers = new Set<() => void>();

install({
  Root: ({ children }) => <Provider value={client}>{children}</Provider>,
  User: ({ id, index }) => {
    const [{ data }, reexecute] = useQuery<{ user: User }>({ query: GET_USER, variables: { id } });
    useEffect(() => {
      const refetch = () => reexecute({ requestPolicy: "network-only" });
      refetchers.add(refetch);
      return () => {
        refetchers.delete(refetch);
      };
    }, [reexecute]);
    return <UserView index={index} user={data?.user} />;
  },
  refetchAll: () => {
    refetchers.forEach((refetch) => refetch());
  },
} satisfies ReactLib);
