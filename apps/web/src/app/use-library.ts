import type { NotebookDocument } from "@notebook/document-model";
import {
  createVault,
  DocumentSaveQueue,
  hasVault,
  type LocalDocument,
  openRememberedVault,
  unlockVault,
  type Vault,
} from "@shared/local-data";
import {
  type AccountSession,
  auth,
  SessionExpired,
  syncTransport,
} from "@shared/transport";
import { useCallback, useEffect, useRef, useState } from "react";

function vaultError(existing: boolean, unlocked: boolean) {
  if (unlocked) {
    return "Your passphrase worked, but a saved document could not be verified or uses an unsupported format. Download an encrypted backup before recovering.";
  }
  return existing
    ? "Could not unlock this vault. Check your passphrase."
    : "Could not create the vault. Use 12 or more characters and a trusted connection.";
}
async function restoreRememberedSession() {
  const exists = await hasVault();
  const session = exists ? await openRememberedVault() : undefined;
  if (!session) {
    return { exists };
  }
  try {
    return { exists, session, rows: await session.list() };
  } catch {
    session.close();

    return {
      exists,
      error: "Automatic unlock failed. Open the vault with your passphrase.",
    };
  }
}

export function useLibrary() {
  const vault = useRef<Vault | null>(null);
  const revisions = useRef(new Map<string, number>());
  const queue = useRef<DocumentSaveQueue | null>(null);
  const saveTimes = useRef<number[]>([]);
  const dirty = useRef(new Map<string, NotebookDocument>());
  const failures = useRef(new Map<string, string>());
  const [exists, setExists] = useState(false);
  const [opened, setOpened] = useState(false);
  const [loading, setLoading] = useState(true);
  const [documents, setDocuments] = useState<NotebookDocument[]>([]);
  const [account, setAccount] = useState<AccountSession | null>(null);
  const [syncStatus, setSyncStatus] = useState("Only on this device");
  const activeSync = useRef<AbortController | null>(null);
  const syncEdits = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const identityGeneration = useRef(0);
  function connected(value: AccountSession | null) {
    identityGeneration.current++;
    activeSync.current?.abort();
    setAccount(value);
  }
  const [status, setStatus] = useState("Saved on this device");
  const [error, setError] = useState("");

  const updateSaveStatus = useCallback(() => {
    const failure = failures.current.values().next().value;
    if (failure) {
      setStatus("Unsaved changes");
      setError(failure);
    } else {
      setStatus(dirty.current.size ? "Saving on this device…" : "Saved on this device");
      setError("");
    }
  }, []);

  const persist = useCallback(
    async (session: Vault, document: NotebookDocument, queuedAt: number) => {
      try {
        const revision = await session.save(
          document,
          revisions.current.get(document.id) ?? 0,
        );
        revisions.current.set(document.id, revision);
        saveTimes.current.push(performance.now() - queuedAt);
        if (saveTimes.current.length > 128) {
          saveTimes.current.shift();
        }
        if (dirty.current.get(document.id) === document) {
          dirty.current.delete(document.id);
        }

        failures.current.delete(document.id);
      } catch (reason) {
        failures.current.set(
          document.id,
          reason instanceof Error
            ? reason.message
            : "Could not save. Export a recovery copy.",
        );
      }
      updateSaveStatus();
    },
    [updateSaveStatus],
  );

  const openSession = useCallback(
    (session: Vault, rows: LocalDocument[]) => {
      revisions.current = new Map(
        rows.map(({ document, revision }) => [document.id, revision]),
      );
      vault.current = session;
      queue.current = new DocumentSaveQueue((document, queuedAt) =>
        persist(session, document, queuedAt),
      );

      setDocuments(rows.map((row) => row.document));
      setOpened(true);
      setExists(true);
      setStatus("Saved on this device");
    },
    [persist],
  );

  useEffect(() => {
    let active = true;

    restoreRememberedSession()
      .then(({ exists, session, rows, error }) => {
        if (!active) {
          session?.close();
          return;
        }
        setExists(exists);
        if (error) {
          setError(error);
        }
        if (session && rows) {
          openSession(session, rows);
        }
      })
      .catch(() => {
        if (active) {
          setError("Local storage is unavailable in this browser.");
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [openSession]);

  async function enter(input: string | Vault, remember = false) {
    let session: Vault | undefined;
    setLoading(true);
    setError("");
    try {
      const openVault = exists ? unlockVault : createVault;
      session = typeof input === "string" ? await openVault(input) : input;
      const rows = await session.list();
      if (typeof input === "string") {
        await session.setRemembered(remember).catch(() => {
          setError("Could not change the automatic unlock setting on this device.");
        });
      }

      openSession(session, rows);
    } catch {
      session?.close();
      setError(vaultError(exists, Boolean(session)));
      setExists(await hasVault().catch(() => exists));
    } finally {
      setLoading(false);
    }
  }

  function save(document: NotebookDocument) {
    if (!queue.current) {
      return;
    }
    generation.current++;
    syncEdits.current?.abort();
    dirty.current.set(document.id, document);
    failures.current.delete(document.id);
    setSyncStatus("Pending sync");
    setDocuments((current) => [
      document,
      ...current.filter((item) => item.id !== document.id),
    ]);
    updateSaveStatus();
    queue.current.enqueue(document);
  }

  const reportSyncFailure = useCallback((reason: unknown, signal: AbortSignal) => {
    if (signal.aborted) {
      return;
    }
    if (reason instanceof SessionExpired) {
      setAccount(null);
    }

    setSyncStatus(
      reason instanceof Error
        ? reason.message
        : "Sync paused. Your local edits are preserved.",
    );
  }, []);

  const applyRows = useCallback((rows: LocalDocument[]) => {
    const changes = rows.filter(
      ({ document, revision }) =>
        !dirty.current.has(document.id) &&
        revision > (revisions.current.get(document.id) ?? 0),
    );
    if (!changes.length) {
      return;
    }
    const changedIds = new Set<string>();
    for (const { document, revision } of changes) {
      revisions.current.set(document.id, revision);
      changedIds.add(document.id);
    }
    setDocuments((current) => [
      ...changes.map((row) => row.document),
      ...current.filter((item) => !changedIds.has(item.id)),
    ]);
  }, []);

  const synchronize = useCallback(async () => {
    const session = vault.current;
    if (!session || !account || activeSync.current) {
      return;
    }
    const controller = new AbortController();
    activeSync.current = controller;

    const edits = new AbortController();
    syncEdits.current = edits;
    try {
      await queue.current?.flush();
      if (dirty.current.size) {
        throw new Error("Save or recover local changes before syncing.");
      }
      setSyncStatus("Syncing…");
      const remaining = await session.sync.run(
        account.ownerId,
        syncTransport(account, controller.signal),
        {
          edits: AbortSignal.any([edits.signal, controller.signal]),
          applied: (rows) => {
            if (vault.current === session && !controller.signal.aborted) {
              applyRows(rows);
            }
          },
        },
      );
      controller.signal.throwIfAborted();
      edits.signal.throwIfAborted();
      const changes = await session.list(revisions.current);
      controller.signal.throwIfAborted();
      edits.signal.throwIfAborted();
      applyRows(changes);
      setSyncStatus(remaining ? "Pending sync" : "Data synced");
    } catch (reason) {
      if (
        edits.signal.aborted &&
        reason instanceof Error &&
        reason.name === "AbortError"
      ) {
        setSyncStatus("Pending sync");
      } else {
        reportSyncFailure(reason, controller.signal);
      }
    } finally {
      activeSync.current = null;
      syncEdits.current = null;
    }
  }, [account, reportSyncFailure, applyRows]);

  useEffect(() => {
    if (!opened) {
      return;
    }
    const controller = new AbortController();
    let attempt = 0;
    async function discover() {
      const current = ++attempt;
      const previousIdentity = identityGeneration.current;

      try {
        const identity = await auth.session(controller.signal);
        if (
          !controller.signal.aborted &&
          current === attempt &&
          previousIdentity === identityGeneration.current
        ) {
          setAccount(identity);
        }
      } catch {
        /* Offline vault access remains available. */
      }
    }
    void discover();
    window.addEventListener("online", discover);

    return () => {
      controller.abort();
      window.removeEventListener("online", discover);
    };
  }, [opened]);

  const lock = useCallback(async () => {
    await queue.current?.flush();
    if (dirty.current.size) {
      setError("Some edits are unsaved. Export a recovery copy before locking.");
      return false;
    }
    const session = vault.current;
    if (session?.remembered) {
      try {
        await session.setRemembered(false);
      } catch {
        setError("Could not turn off automatic unlock. Try locking the vault again.");
        return false;
      }
    }
    activeSync.current?.abort();
    session?.close();
    vault.current = null;
    queue.current = null;
    setAccount(null);
    setSyncStatus("Only on this device");
    revisions.current.clear();
    failures.current.clear();
    saveTimes.current = [];
    setDocuments([]);
    setOpened(false);
    setError("");
    return true;
  }, []);

  useEffect(() => {
    if (!opened) {
      return;
    }
    let lastActivity = Date.now();
    const touch = () => {
      lastActivity = Date.now();
    };

    const tick = () => {
      if (!vault.current?.remembered && Date.now() - lastActivity >= 15 * 60 * 1000) {
        void lock();
      }
    };

    const flush = () => {
      void queue.current?.flush();
    };

    const visibilityChanged = () => {
      if (document.hidden) {
        flush();
      }

      tick();
    };

    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty.current.size > 0) {
        event.preventDefault();
      }
    };

    const timer = window.setInterval(tick, 10000);
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("pagehide", flush);
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", touch);
    window.addEventListener("pageshow", tick);
    document.addEventListener("visibilitychange", visibilityChanged);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      window.removeEventListener("pageshow", tick);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [opened, lock]);
  async function recoverEdits() {
    await queue.current?.flush();
    const session = vault.current;
    if (!session) {
      return;
    }
    try {
      const snapshot = generation.current;
      for (const item of [...dirty.current.values()]) {
        const recovered = {
          ...item,
          id: crypto.randomUUID(),
          title: `${item.title.slice(0, 160)} (recovered copy)`,
        };
        await session.save(recovered, 0);
        if (dirty.current.get(item.id) === item) {
          dirty.current.delete(item.id);
          failures.current.delete(item.id);
        }
      }
      const rows = await session.list();
      if (vault.current !== session || generation.current !== snapshot) {
        return;
      }
      revisions.current = new Map(
        rows.map(({ document, revision }) => [document.id, revision]),
      );

      setDocuments(rows.map((row) => row.document));
      setError("");
      setStatus("Saved on this device");
    } catch {
      setError("Could not save a recovery copy. Export an editable copy from Details.");
    }
  }
  async function transfer() {
    const session = vault.current;
    const snapshot = generation.current;
    await queue.current?.flush();
    if (!session || session !== vault.current || dirty.current.size) {
      throw new Error("Save or recover local changes before exporting the vault.");
    }
    const archive = await session.exportTransfer();
    if (session !== vault.current || snapshot !== generation.current) {
      throw new Error("The vault changed. Export it again to include the latest edits.");
    }
    return archive;
  }
  return {
    exists,
    opened,
    loading,
    documents,
    status,
    error,
    enter,
    transfer,
    saveTimes: saveTimes.current,
    restored: () => {
      setExists(true);
      setError("");
    },
    save,
    lock,
    account,
    setAccount: connected,
    syncStatus,
    synchronize,
    session: vault.current,
    recoverEdits,
  };
}
