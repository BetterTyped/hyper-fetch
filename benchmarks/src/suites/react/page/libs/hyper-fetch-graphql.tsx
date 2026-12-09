import { createClient } from "@hyper-fetch/core";
import { GraphqlAdapter } from "@hyper-fetch/graphql";
import { useFetch } from "@hyper-fetch/react";
import gql from "graphql-tag";

import type { User } from "../../../../shared/fixtures";
import { type ReactLib, type UserProps, UserView, install } from "../harness";

const client = createClient({ url: "http://stub.local/graphql" }).setAdapter(GraphqlAdapter());

const getUser = client.createRequest<{ response: { user: User }; payload: { id: number } }>()({
  endpoint: gql`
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
  `,
});

/** A component of its own, as in an app: React Compiler compiles components, not functions inside an object */
const UserRow = ({ id, index }: UserProps) => {
  const { data } = useFetch(getUser.setPayload({ id }));
  return <UserView index={index} user={data?.user} />;
};

install({
  Root: ({ children }) => <>{children}</>,
  User: UserRow,
  refetchAll: () => client.cache.invalidate(/.*/),
  writeCache: (user) => {
    client.cache.update(getUser.setPayload({ id: user.id }), { data: { user } });
  },
} satisfies ReactLib);
