import useSWR, { mutate } from "swr";

import type { User } from "../../../../shared/fixtures";
import { type ReactLib, UserView, install } from "../harness";

const fetcher = async (url: string): Promise<User> => (await fetch(url)).json();

install({
  Root: ({ children }) => <>{children}</>,
  User: ({ id, index }) => {
    const { data } = useSWR(`http://stub.local/users/${id}`, fetcher);
    return <UserView index={index} user={data} />;
  },
  refetchAll: () => mutate(() => true),
  writeCache: (user) => {
    mutate(`http://stub.local/users/${user.id}`, user, { revalidate: false });
  },
} satisfies ReactLib);
