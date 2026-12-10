import { setupUsernamePassword } from "@convex-dev/auth/methods/username-password/server";
import { setupConvexAuth } from "@convex-dev/auth/server";

import { components, internal } from "./_generated/api";

const auth = setupConvexAuth({
  component: components.auth,
  usersTable: "adminAccounts",
});

export const { isAuthenticated, refreshSession, signOut } = auth;

export const {
  changePassword,
  signInWithUsernamePassword,
  signUpWithUsernamePassword,
} = setupUsernamePassword(auth, {
  component: components.authPassword,
  usernameComponent: components.authUsername,
}).attachUserCallbacks({
  createUser: internal.adminAuth.ops.createAccount,
  onSignIn: internal.adminAuth.ops.onSignIn,
});
