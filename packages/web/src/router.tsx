import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { useAppStore } from "./store.js";
import { Settings } from "./routes/Settings.js";
import { SessionsLayout } from "./routes/SessionsLayout.js";
import { SessionView } from "./routes/SessionView.js";
import { NewSession } from "./routes/NewSession.js";
import { EmptyState } from "./routes/EmptyState.js";

const rootRoute = createRootRoute({
  component: () => <Outlet />,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: Settings,
});

// All other routes live behind the key gate; redirect to /settings when
// no api-key has been pasted yet.
const appLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: () => {
    if (!useAppStore.getState().apiKey) {
      throw redirect({ to: "/settings" });
    }
  },
  component: SessionsLayout,
});

const indexRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: "/",
  component: EmptyState,
});

const newSessionRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: "/new",
  component: NewSession,
});

const sessionViewRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: "/sessions/$id",
  component: SessionView,
});

const routeTree = rootRoute.addChildren([
  settingsRoute,
  appLayoutRoute.addChildren([indexRoute, newSessionRoute, sessionViewRoute]),
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
