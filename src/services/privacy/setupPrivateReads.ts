import { networkService, privacyNetworkService } from '../network/NetworkService';
import { isDeadStatus } from '../wallet/historyRows';
import { clearPendingKeySwitch, getPendingKeySwitch } from '../pvac/keySwitchService';
import { ttlCache, type SetupPrivateReads } from './setupPrivate';
import { resolveNetworkPin } from '../network/txScope';
import type { NetworkId } from 'src/utils/config';

const TTL_MS = 60_000;
type MigrationStatus = NonNullable<
  Awaited<ReturnType<typeof networkService.getPvacMigrationStatus>>
>;

const migrationCache = ttlCache<MigrationStatus>(TTL_MS);
const migrationInflight = new Map<string, Promise<MigrationStatus | null>>();
const feeCache = ttlCache<string>(TTL_MS);

export function readMigrationStatus(
  networkId: NetworkId,
  address: string
): Promise<MigrationStatus | null> {
  const key = `${networkId}:${address}`;
  const running = migrationInflight.get(key);
  if (running) return running;
  const job = migrationCache
    .get(key, async () =>
      networkService.getPvacMigrationStatus(address, await resolveNetworkPin(networkId))
    )
    .finally(() => migrationInflight.delete(key));
  migrationInflight.set(key, job);
  return job;
}

// A receipt alone cannot establish that the wallet key is visible. Only a definitive
// failure releases a setup for a new review before the matching key is read.
export async function setupPending(networkId: NetworkId, address: string): Promise<boolean> {
  const scope = { networkId, address };
  const record = await getPendingKeySwitch(scope);
  if (record?.kind !== 'setup') return !!record;
  const tx = await networkService.getTransactionStatus(
    record.txId,
    await resolveNetworkPin(networkId)
  );
  if (
    tx.confirmed ||
    tx.status === 'confirmed' ||
    tx.finality === 'confirmed' ||
    (tx.txHash && tx.txHash !== record.txId) ||
    (tx.from && tx.from !== address) ||
    (!isDeadStatus(tx.status) && !isDeadStatus(tx.finality))
  )
    return true;
  await clearPendingKeySwitch(scope, record.txId);
  return !!(await getPendingKeySwitch(scope));
}

export const nodeReads = (networkId: NetworkId, address: string): SetupPrivateReads => {
  return {
    pending: () => setupPending(networkId, address),
    remoteKey: async () =>
      privacyNetworkService.getPvacPubkey(address, await resolveNetworkPin(networkId)),
    migration: () => readMigrationStatus(networkId, address),
    feeRaw: async () =>
      feeCache.get(networkId, async () =>
        privacyNetworkService.getKeySwitchFeeQuote(
          'recommended',
          await resolveNetworkPin(networkId)
        )
      ),
  };
};
