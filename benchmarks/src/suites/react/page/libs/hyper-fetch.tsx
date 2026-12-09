import { createClient } from "@hyper-fetch/core";
import { useFetch } from "@hyper-fetch/react";

import type { User } from "../../../../shared/fixtures";
import { type ReactLib, type UserProps, UserView, install } from "../harness";

const client = createClient({ url: "http://stub.local" });
const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });

/** A component of its own, as in an app: React Compiler compiles components, not functions inside an object */
const UserRow = ({ id, index }: UserProps) => {
  const { data } = useFetch(getUser.setParams({ userId: id }));
  return <UserView index={index} user={data} />;
};

install({
  Root: ({ children }) => <>{children}</>,
  User: UserRow,
  refetchAll: () => client.cache.invalidate(/.*/),
  writeCache: (user) => {
    client.cache.update(getUser.setParams({ userId: user.id }), { data: user });
  },
} satisfies ReactLib);
