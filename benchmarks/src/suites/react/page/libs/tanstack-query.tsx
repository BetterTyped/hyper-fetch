import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";

import type { User } from "../../../../shared/fixtures";
import { type ReactLib, type UserProps, UserView, install } from "../harness";

const queryClient = new QueryClient();
const getUser = async (id: number): Promise<User> => (await fetch(`http://stub.local/users/${id}`)).json();

/** A component of its own, as in an app: React Compiler compiles components, not functions inside an object */
const UserRow = ({ id, index }: UserProps) => {
  const { data } = useQuery({ queryKey: ["user", id], queryFn: () => getUser(id) });
  return <UserView index={index} user={data} />;
};

install({
  Root: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  User: UserRow,
  refetchAll: () => queryClient.invalidateQueries(),
  writeCache: (user) => {
    queryClient.setQueryData(["user", user.id], user);
  },
} satisfies ReactLib);
