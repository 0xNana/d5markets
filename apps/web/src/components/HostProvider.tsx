"use client";

import { createContext, useContext, type ReactNode } from "react";

const HostContext = createContext("localhost");

export function HostProvider({
  host,
  children,
}: {
  host: string;
  children: ReactNode;
}) {
  return <HostContext.Provider value={host}>{children}</HostContext.Provider>;
}

export function useSiteHost(): string {
  return useContext(HostContext);
}
