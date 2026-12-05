import { configureStore } from "@reduxjs/toolkit";
import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import { Provider } from "react-redux";

import type { User } from "../../../../shared/fixtures";
import { type ReactLib, UserView, install } from "../harness";

const api = createApi({
  baseQuery: fetchBaseQuery({ baseUrl: "http://stub.local" }),
  tagTypes: ["User"],
  endpoints: (build) => ({
    getUser: build.query<User, number>({ query: (id) => `/users/${id}`, providesTags: ["User"] }),
  }),
});

const store = configureStore({
  reducer: { [api.reducerPath]: api.reducer },
  middleware: (getDefault) => getDefault().concat(api.middleware),
});

install({
  Root: ({ children }) => <Provider store={store}>{children}</Provider>,
  User: ({ id, index }) => {
    const { data } = api.useGetUserQuery(id);
    return <UserView index={index} user={data} />;
  },
  refetchAll: () => {
    store.dispatch(api.util.invalidateTags(["User"]));
  },
  writeCache: (user) => {
    store.dispatch(api.util.upsertQueryData("getUser", user.id, user));
  },
} satisfies ReactLib);
