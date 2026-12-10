export { exportRecoveryArchive, restoreRecoveryArchive } from "./recovery";
export { DocumentSaveQueue } from "./save-queue";
export type { RemoteVersion, SyncTransport } from "./sync";
export { changedHistoryMessage } from "./sync";
export {
  createVault,
  hasVault,
  importVaultTransfer,
  type LocalDocument,
  openRememberedVault,
  unlockVault,
  type Vault,
} from "./vault";
