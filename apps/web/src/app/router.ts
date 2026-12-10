import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { App } from "./App";

const root = createRootRoute({ component: App });
const library = createRoute({ getParentRoute: () => root, path: "/" });
const documentPage = createRoute({
  getParentRoute: () => root,
  path: "/documents/$id/pages/$pageId",
});

export const router = createRouter({
  routeTree: root.addChildren([library, documentPage]),
  history: createHashHistory(),
});
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
