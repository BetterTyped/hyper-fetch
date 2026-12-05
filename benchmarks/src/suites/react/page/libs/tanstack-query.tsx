import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";

import type { User } from "../../../../shared/fixtures";
import { type ReactLib, UserView, install } from "../harness";

const queryClient = new QueryClient();
const getUser = async (id: number): Promise<User> => (await fetch(`http://stub.local/users/${id}`)).json();

install({
  Root: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  User: ({ id, index }) => {
    const { data } = useQuery({ queryKey: ["user", id], queryFn: () => getUser(id) });
    return <UserView index={index} user={data} />;
  },
  refetchAll: () => queryClient.invalidateQueries(),
  writeCache: (user) => {
    queryClient.setQueryData(["user", user.id], user);
  },
} satisfies ReactLib);
