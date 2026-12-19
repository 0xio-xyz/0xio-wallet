// Exact-OU signing per octra-labs/webcli 8788a535, lib/tx_signing.hpp.
import { txSigningJson, type UnsignedTx } from './txHash';

export const MAINNET_CHAIN = 'octra-mainnet';
export const DEVNET_CHAIN = 'octra-devnet-9871-cluster';

export interface TxProfile {
  chain: string;
  domain: string;
}

export type SigningProfile = TxProfile & { mode: 'historical' | 'opening' };

export const validTxLabel = (s: unknown): s is string =>
  typeof s === 'string' && /^[a-zA-Z0-9._-]{1,1024}$/.test(s);

const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** The RPC confirms wallet settings. It never chooses the chain or domain. */
export function signingProfile(pin: TxProfile, runtime: unknown): SigningProfile {
  const { chain, domain } = pin;
  if (!validTxLabel(chain) || !validTxLabel(domain)) {
    throw new Error('Check the chain ID and signing domain in network settings.');
  }
  if (!record(runtime) || runtime.chain_id !== chain) {
    throw new Error('The Octra RPC chain ID does not match the selected network.');
  }
  if (!('tx_signing' in runtime)) {
    if (chain === MAINNET_CHAIN) {
      throw new Error('Mainnet requires an RPC that reports the opening signing profile.');
    }
    return { chain, domain, mode: 'historical' };
  }
  const report = runtime.tx_signing;
  if (
    !record(report) ||
    report.mode !== 'opening' ||
    (report.domain === '' ? chain : report.domain) !== domain
  ) {
    throw new Error('The Octra RPC signing mode or domain does not match the selected network.');
  }
  return { chain, domain, mode: 'opening' };
}

const PROGRAM_OPS = new Set([
  'call',
  'program_deploy',
  'program_exec',
  'multi_exec',
  'upgrade',
  'program_upgrade',
]);

export const PACKAGE_REQUIRED =
  'This network requires a program package. Raw bytecode deployment is unavailable.';

function operationFamily(op: string): string | null {
  if (op === 'deploy') throw new Error(PACKAGE_REQUIRED);
  if (PROGRAM_OPS.has(op)) return 'program';
  if (op === 'deploy_circle' || op.startsWith('circle_')) return 'circle';
  if (op === 'stealth' || op === 'claim') return op;
  return null;
}

const encoder = new TextEncoder();

/** Each length is a big-endian uint32 counting UTF-8 bytes, including for JSON with Unicode. */
function frame(fields: string[]): Uint8Array {
  const parts = fields.map((s) => encoder.encode(s));
  const bytes = new Uint8Array(parts.reduce((n, part) => n + 4 + part.length, 0));
  const view = new DataView(bytes.buffer);
  let offset = 0;
  for (const part of parts) {
    view.setUint32(offset, part.length, false);
    bytes.set(part, offset + 4);
    offset += part.length + 4;
  }
  return bytes;
}

export function txSigningBytes(tx: UnsignedTx, profile: SigningProfile): Uint8Array {
  const body = txSigningJson(tx);
  const { chain, domain, mode } = profile;
  if (mode === 'historical') return encoder.encode(body);
  const family = operationFamily(tx.op_type || 'standard');
  if (!family && chain === domain) return frame(['octra:transaction:network', domain, body]);
  return frame(['octra:transaction:' + (family ?? 'scope'), chain, domain, body]);
}
