import useSWR, { mutate } from "swr";

import type { User } from "../../../../shared/fixtures";
import { type ReactLib, type UserProps, UserView, install } from "../harness";

const fetcher = async (url: string): Promise<User> => (await fetch(url)).json();

/** A component of its own, as in an app: React Compiler compiles components, not functions inside an object */
const UserRow = ({ id, index }: UserProps) => {
  const { data } = useSWR(`http://stub.local/users/${id}`, fetcher);
  return <UserView index={index} user={data} />;
};

install({
  Root: ({ children }) => <>{children}</>,
  User: UserRow,
  refetchAll: () => mutate(() => true),
  writeCache: (user) => {
    mutate(`http://stub.local/users/${user.id}`, user, { revalidate: false });
  },
} satisfies ReactLib);
