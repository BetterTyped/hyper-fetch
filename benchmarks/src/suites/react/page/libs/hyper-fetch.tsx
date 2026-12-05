import { createClient } from "@hyper-fetch/core";
import { useFetch } from "@hyper-fetch/react";

import type { User } from "../../../../shared/fixtures";
import { type ReactLib, UserView, install } from "../harness";

const client = createClient({ url: "http://stub.local" });
const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });

install({
  Root: ({ children }) => <>{children}</>,
  User: ({ id, index }) => {
    const { data } = useFetch(getUser.setParams({ userId: id }));
    return <UserView index={index} user={data} />;
  },
  refetchAll: () => client.cache.invalidate(/.*/),
  writeCache: (user) => {
    client.cache.update(getUser.setParams({ userId: user.id }), { data: user });
  },
} satisfies ReactLib);
