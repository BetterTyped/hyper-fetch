import { ApolloClient, HttpLink, InMemoryCache, gql } from "@apollo/client";
import { ApolloProvider, useQuery } from "@apollo/client/react";

import type { User } from "../../../../shared/fixtures";
import { type ReactLib, UserView, install } from "../harness";

const client = new ApolloClient({
  link: new HttpLink({ uri: "http://stub.local/graphql" }),
  cache: new InMemoryCache(),
});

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

const withTypename = (u: User) => ({
  ...u,
  __typename: "User",
  address: { ...u.address, __typename: "Address", geo: { ...u.address.geo, __typename: "Geo" } },
  company: { ...u.company, __typename: "Company" },
});

install({
  Root: ({ children }) => <ApolloProvider client={client}>{children}</ApolloProvider>,
  User: ({ id, index }) => {
    const { data } = useQuery<{ user: User }>(GET_USER, { variables: { id } });
    return <UserView index={index} user={data?.user} />;
  },
  refetchAll: () => client.refetchQueries({ include: "active" }),
  writeCache: (user) => {
    client.writeQuery({ query: GET_USER, variables: { id: user.id }, data: { user: withTypename(user) } });
  },
} satisfies ReactLib);
