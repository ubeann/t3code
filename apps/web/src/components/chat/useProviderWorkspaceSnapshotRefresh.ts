import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  createProviderWorkspaceSnapshotRefreshAtomFamily,
  isProviderWorkspaceSnapshotScanning,
  type ProviderWorkspaceSnapshotRefreshState,
} from "@t3tools/client-runtime/providerSkills";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";

import { serverEnvironment } from "../../state/server";

const providerWorkspaceSnapshotRefresh = createProviderWorkspaceSnapshotRefreshAtomFamily({
  providers: serverEnvironment.providersValueAtom,
  refreshProviders: serverEnvironment.refreshProviders,
});

const idleRefreshAtom: Atom.Atom<ProviderWorkspaceSnapshotRefreshState | undefined> = Atom.make<
  ProviderWorkspaceSnapshotRefreshState | undefined
>(undefined).pipe(Atom.withLabel("provider-workspace-snapshot-refresh:idle"));

/**
 * Keeps a provider's workspace snapshot fresh for the composer's cwd while
 * mounted. Returns a check to run when the user types, and whether the cwd's
 * skills are still being scanned.
 */
export function useProviderWorkspaceSnapshotRefresh(input: {
  readonly environmentId: EnvironmentId | null;
  readonly gitCwd: string | null;
  readonly instanceId: ProviderInstanceId | undefined;
}): { readonly refresh: () => void; readonly scanning: boolean } {
  const { environmentId, gitCwd, instanceId } = input;
  const atom =
    environmentId && gitCwd && instanceId
      ? providerWorkspaceSnapshotRefresh({ environmentId, instanceId, cwd: gitCwd })
      : idleRefreshAtom;
  return {
    refresh: useAtomRefresh(atom),
    scanning: isProviderWorkspaceSnapshotScanning(useAtomValue(atom)),
  };
}

const workspaceSnapshotsScanning = Atom.family(
  (target: {
    readonly environmentId: EnvironmentId;
    readonly cwd: string;
    readonly instanceIds: ReadonlyArray<ProviderInstanceId>;
  }) =>
    Atom.make((get) =>
      target.instanceIds
        .map((instanceId) =>
          get(
            providerWorkspaceSnapshotRefresh({
              environmentId: target.environmentId,
              instanceId,
              cwd: target.cwd,
            }),
          ),
        )
        .some(isProviderWorkspaceSnapshotScanning),
    ).pipe(Atom.withLabel("provider-workspace-snapshots-scanning")),
);
const notScanningAtom = Atom.make(false).pipe(
  Atom.withLabel("provider-workspace-snapshots-scanning:idle"),
);

/**
 * The same for several providers at once. True while any of them is still scanning the cwd. It holds
 * on to every provider it was given for the cwd, since one that is let go forgets when it last tried
 * and scans again as soon as it is back.
 */
export function useProviderWorkspaceSnapshotsScanning(input: {
  readonly environmentId: EnvironmentId | null;
  readonly gitCwd: string | null;
  readonly instanceIds: ReadonlyArray<ProviderInstanceId>;
}): boolean {
  const { environmentId, gitCwd } = input;
  const [held, setHeld] = useState(input);
  const known =
    held.environmentId === environmentId && held.gitCwd === gitCwd ? held.instanceIds : [];
  const added = input.instanceIds.filter((instanceId) => !known.includes(instanceId));
  const instanceIds = added.length > 0 ? [...known, ...added] : known;
  if (added.length > 0) setHeld({ environmentId, gitCwd, instanceIds });
  return useAtomValue(
    environmentId && gitCwd
      ? workspaceSnapshotsScanning({ environmentId, cwd: gitCwd, instanceIds })
      : notScanningAtom,
  );
}
