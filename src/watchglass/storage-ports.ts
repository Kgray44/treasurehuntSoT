import type { ProtectedMedia } from "@prisma/client";
import type { PrivateObjectDescriptor, PrivateStorageProvider } from "@/private-content/contracts";

/** Sealed Hold resolves opaque, authorized custody references. Watchglass receives no independent store. */
export interface WatchglassProtectedMediaPort {
  resolveForCreator(input: {
    actorAccountId: string;
    mediaRef: string;
    expectedSha256: string;
  }): Promise<Pick<ProtectedMedia, "id"> | null>;
}

export interface WatchglassPackageStoragePort {
  resolveForAuthorizedVersion(input: {
    versionId: string;
    packageSha256: string;
  }): Promise<PrivateObjectDescriptor | null>;
  store: Pick<PrivateStorageProvider, "health" | "read" | "exists">;
}
