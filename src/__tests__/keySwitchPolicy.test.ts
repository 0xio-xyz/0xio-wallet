// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { switchFields, switchRoute } from 'src/services/pvac/keySwitchPolicy';
import 'src/services/network/NetworkService';
import { PrivacyNetworkService } from 'src/services/network/PrivacyNetworkService';

vi.mock('src/services/pvac/PvacManager', () => ({
  pvacManager: {
    makeKeyOwnerProof: async () => ({ owner_cipher: 'oc', owner_proof: 'op' }),
    hasKeyBoundMaterial: async (cipher: string) => cipher === 'bound',
  },
}));

const profile = { chain: 'test', domain: 'test-domain', mode: 'opening' } as const;
const address = 'octAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const entry = {
  address,
  cipher_class: 'empty',
  key_switch_admitted: false,
  wallet_entry: { chain_id: 'test', domain: 'test-domain' },
  proof_math: 'wide',
  proof_key: true,
};
const renewal = {
  address,
  cipher_class: 'proven',
  key_switch_admitted: false,
  migration_route: 'keyed_migration',
  history_recovery: false,
  proof_math: 'wide',
  proof_key: true,
};

describe('WebCLI 8788a535 key switch permissions', () => {
  it('pins entry to wallet, chain, domain, empty balance and proof policy', () => {
    expect(switchRoute(entry, address, profile, 3, 'empty')).toBe('wallet_entry');
    for (const s of [
      { ...entry, address: 'wrong' },
      { ...entry, cipher_class: 'proven' },
      { ...entry, wallet_entry: { ...entry.wallet_entry, domain: 'wrong' } },
      { ...entry, wallet_entry: { ...entry.wallet_entry, chain_id: 'wrong' } },
    ])
      expect(() => switchRoute(s, address, profile, 3, 'empty')).toThrow();
    expect(() => switchRoute(entry, address, profile, 1, 'empty')).toThrow();
    expect(() => switchRoute(entry, address, profile, 3, 'legacy')).toThrow();
  });
  it('requires explicit permission on opening profiles and retains historical ordinary signing', () => {
    const plain = { address, cipher_class: 'empty' };
    expect(() => switchRoute(plain, address, profile, 3, 'empty')).toThrow();
    expect(switchRoute({ ...plain, key_switch_admitted: true }, address, profile, 3, 'empty')).toBe(
      'ordinary'
    );
    expect(switchRoute(plain, address, { ...profile, mode: 'historical' }, 1, 'empty')).toBe(
      'ordinary'
    );
    expect(() =>
      switchRoute(
        { ...plain, key_switch_admitted: false },
        address,
        { ...profile, mode: 'historical' },
        1,
        'empty'
      )
    ).toThrow();
  });
  it('requires keyed migration and refuses history recovery and malformed permission', () => {
    expect(switchRoute(renewal, address, profile, 3, 'bound')).toBe('wallet_renewal');
    for (const patch of [
      { history_recovery: true },
      { migration_route: 'history_migration' },
      { key_switch_admitted: 'false' },
      { cipher_class: 'empty' },
      { key_switch_admitted: true },
    ])
      expect(() =>
        switchRoute({ ...renewal, ...patch } as typeof renewal, address, profile, 3, 'bound')
      ).toThrow();
    expect(
      switchRoute(
        { ...renewal, key_switch_admitted: true, can_keyed_migrate: true },
        address,
        profile,
        3,
        'bound'
      )
    ).toBe('keyed');
    expect(() => switchFields('wallet_renewal', {})).toThrow();
  });

  for (const route of ['wallet_entry', 'wallet_renewal'] as const) {
    it('checks ' + route + ' again before the signature', async () => {
      const status = route === 'wallet_entry' ? entry : renewal;
      const current = vi.fn().mockResolvedValue(status);
      const ns = {
        readSigningProfile: async () => profile,
        getPvacMigrationStatus: current,
        readPvacMigrationStatus: async () => ({ kind: 'ok', status }),
        jsonRpcCall: async () => ({ address, pvac_pubkey: null as string | null }),
      };
      const svc = new PrivacyNetworkService(ns as never);
      const hfhe = vi.spyOn(svc, 'buildHfheTransaction').mockResolvedValue({} as never);
      const cipher = vi
        .spyOn(svc, 'fetchCipherOnly')
        .mockResolvedValue(route === 'wallet_entry' ? null : 'bound');
      const migration =
        route === 'wallet_entry'
          ? undefined
          : {
              new_zero_proof: 'new',
              old_zero_proof: 'old',
              amount_commitment: 'amount',
              new_cipher: 'cipher',
              source_cipher_hash: await svc.sourceCipherHash('bound'),
              extra: 'omit',
            };
      await svc.buildKeySwitchTransaction({
        from: address,
        at: { networkId: 'mainnet', rpcUrl: 'https://test', address },
        policy: 3,
        nonce: 1,
        privateKey: 'sk',
        newPubkeyB64: 'pk',
        aesKat: 'kat',
        pubkeyHashPrefix: '00',
        ou: '5000',
        migration,
        preparedRoute: route,
      });
      const body = hfhe.mock.calls[0][0];
      expect(body).toMatchObject({
        opType: 'key_switch',
        message: route,
        to: address,
        amount: '0',
      });
      const data = JSON.parse(body.encryptedData);
      expect(data.owner_proof).toBe('op');
      expect(Object.keys(data)).toHaveLength(route === 'wallet_entry' ? 4 : 9);
      expect(data.extra).toBeUndefined();
      await body.validateSwitch!(profile);
      cipher.mockResolvedValueOnce('changed');
      await expect(body.validateSwitch!(profile)).rejects.toThrow(/balance changed/);
      current.mockResolvedValueOnce({
        ...status,
        key_switch_admitted: true,
        wallet_entry: undefined,
        can_keyed_migrate: true,
      });
      await expect(body.validateSwitch!(profile)).rejects.toThrow(/permission changed/);
    });
  }
});
