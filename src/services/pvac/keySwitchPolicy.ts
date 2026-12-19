import type { PvacMigrationStatus as Status } from '../network/NetworkService';
import type { SigningProfile } from 'src/utils/octra/txSigning';
import { bindsKey, cipherProofRoute } from './proofPolicy';

export type SwitchRoute =
  | 'ordinary'
  | 'wallet_entry'
  | 'wallet_renewal'
  | 'cipher_proof'
  | 'keyed'
  | 'bound';
export const isProven = (s?: Status | null) =>
  s?.cipher_class === 'proven' || s?.cipher_class === 'v3' || s?.cipher_class === 'key_bound';

// Pre-opening WebCLI (a9a6ce6) uses a separate permission for v3 equality proofs.
// can_key_switch alone only describes ordinary key updates.
function boundMigration(s: Status): boolean {
  return (
    s.migration_route === 'bound_migration' &&
    s.cipher_class === 'v3' &&
    s.can_v3_migrate === true &&
    s.key_switch_admitted === undefined &&
    (s.history_recovery === undefined || s.history_recovery === false)
  );
}

// UI availability only. Actual submission also checks the local cipher and the pinned network.
export function migrationAvailable(s?: Status | null) {
  if (!s || !isProven(s) || s.history_recovery || s.migration_route === 'history_migration')
    return false;
  return (
    boundMigration(s) ||
    cipherProofRoute(s) ||
    (s.migration_route === 'keyed_migration'
      ? s.key_switch_admitted === false
        ? s.proof_key === true
        : s.can_keyed_migrate === true
      : !s.migration_route && s.can_v3_migrate === true)
  );
}

export function switchRoute(
  s: Status | null,
  address: string,
  profile: SigningProfile,
  policy: number,
  kind: 'empty' | 'legacy' | 'bound'
): SwitchRoute {
  if (!s || s.address !== address) throw new Error('Invalid PVAC migration status');
  const opening = profile.mode === 'opening';
  const admitted = s.key_switch_admitted;
  if (admitted !== undefined && typeof admitted !== 'boolean')
    throw new Error('Invalid key switch permission');
  if (kind === 'empty' && s.cipher_class !== 'empty')
    throw new Error('A key update requires a balance review');
  if (kind === 'empty' && opening && s.wallet_entry != null) {
    if (
      !bindsKey(policy) ||
      s.wallet_entry.chain_id !== profile.chain ||
      s.wallet_entry.domain !== profile.domain
    )
      throw new Error('Invalid wallet entry offer or missing ownership policy');
    return 'wallet_entry';
  }
  if (kind === 'bound') {
    if (
      !isProven(s) ||
      (s.history_recovery !== undefined && s.history_recovery !== false) ||
      s.migration_route === 'history_migration'
    )
      throw new Error('This balance needs a different migration');
    if (!opening && boundMigration(s)) return 'bound';
    if (
      opening &&
      admitted === false &&
      s.migration_route === 'keyed_migration' &&
      bindsKey(policy)
    )
      return 'wallet_renewal';
  }
  if (admitted === false || (opening && admitted !== true))
    throw new Error('Network does not admit ordinary key switch');
  if (kind === 'legacy' && s.legacy_public_replay?.can_public_migrate !== true)
    throw new Error('Legacy migration is unavailable');
  if (kind !== 'bound') return 'ordinary';
  if (cipherProofRoute(s)) return 'cipher_proof';
  if (s.migration_route === 'keyed_migration' && s.can_keyed_migrate === true) return 'keyed';
  if (!opening && !s.migration_route && s.can_v3_migrate === true) return 'keyed';
  throw new Error('Network does not permit this migration');
}

export function switchFields(route: SwitchRoute, fields: Record<string, unknown>) {
  if (route !== 'wallet_entry' && route !== 'wallet_renewal') return fields;
  const names = ['aes_kat', 'new_pubkey', 'owner_cipher', 'owner_proof'];
  if (route === 'wallet_renewal')
    names.push(
      'amount_commitment',
      'new_cipher',
      'new_zero_proof',
      'old_zero_proof',
      'source_cipher_hash'
    );
  return Object.fromEntries(
    names.sort().map((name) => {
      const value = fields[name];
      if (typeof value !== 'string' || !value) throw new Error('Missing key switch field ' + name);
      return [name, value];
    })
  );
}
