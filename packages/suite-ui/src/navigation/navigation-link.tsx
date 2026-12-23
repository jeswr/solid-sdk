// AUTHORED-BY Claude Opus 5.6
"use client";

import { type ComponentProps, type ComponentType, createContext, useContext } from "react";

export type NavigationLinkProps = ComponentProps<"a"> & { href: string };

const LinkComponent = createContext<ComponentType<NavigationLinkProps> | "a">("a");

/**
 * Supply the host framework's link, so moving between apps does not reload the page. A reload
 * is slow, and it drops writes an app starts as it closes. Plain anchors remain the default.
 */
export const NavigationLinkProvider = LinkComponent.Provider;

export function NavigationLink(props: NavigationLinkProps) {
  const Link = useContext(LinkComponent);
  return <Link {...props} />;
}
