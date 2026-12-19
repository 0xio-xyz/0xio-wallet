import type { NetworkPin } from '../network/txScope';
import type { NetworkService } from '../network/NetworkService';

export const CHECK_FAILED = 'Could not verify the private balance. Try again.';
export const NEED_RENEWAL =
  'Open Privacy and choose Migrate balance before the next private operation.';
export const WAIT_CONFIRMATION = 'Wait for pending transactions to confirm, then try again.';

export type PrivateReadiness = 'empty' | 'ready' | 'migrate' | 'held';
const mutations = new Set(['encrypt', 'decrypt', 'stealth', 'claim']);

// Both a first deposit/claim and a refreshed balance have two base layers.
// Only a successful key switch starts another turn. Use the node's confirmed
// list, never the merged Activity feed (which also contains rejected rows).
export async function lastPrivateWasSwitch(
  rpc: Pick<NetworkService, 'jsonRpcCall'>,
  address: string,
  pin: NetworkPin
): Promise<boolean> {
  let offset = 0;
  let epoch = Infinity;
  for (let page = 0; page < 10; page++) {
    const result = await rpc.jsonRpcCall(
      'octra_transactionsByAddress',
      [address, 50, offset],
      true,
      pin
    );
    if (
      result?.address !== address ||
      result.offset !== offset ||
      !Array.isArray(result.transactions) ||
      !result.transactions.length ||
      result.history_incomplete === true
    )
      throw new Error(CHECK_FAILED);
    for (const row of result.transactions) {
      if (
        !row ||
        typeof row.from !== 'string' ||
        typeof row.op_type !== 'string' ||
        !Number.isSafeInteger(row.epoch) ||
        row.epoch < 0 ||
        row.epoch > epoch
      )
        throw new Error(CHECK_FAILED);
      epoch = row.epoch;
      if (row.from !== address) continue;
      if (mutations.has(row.op_type)) return false;
      if (row.op_type === 'key_switch') return true;
    }
    if (result.has_more !== true) break;
    offset += result.transactions.length;
  }
  // Missing history cannot justify a new fee or another private signature.
  throw new Error(CHECK_FAILED);
}
