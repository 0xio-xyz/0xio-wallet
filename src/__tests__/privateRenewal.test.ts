// @vitest-environment node
import { it, describe, expect, afterEach, vi } from 'vitest';
import { networkService, privacyNetworkService } from 'src/services/network/NetworkService';
import { PrivacyNetworkService } from 'src/services/network/PrivacyNetworkService';
import { privateStatusOf } from 'src/services/privacy/privateStatus';
import { migrationAvailable, switchRoute } from 'src/services/pvac/keySwitchPolicy';
import { CHECK_FAILED, WAIT_CONFIRMATION, NEED_RENEWAL } from 'src/services/privacy/renewal';
import { cryptoManager } from 'src/services/crypto/CryptoManager';
import { DEVNET_CHAIN } from 'src/utils/octra/txSigning';

const address = 'octA';
const pin = { networkId: 'devnet', rpcUrl: 'https://dev.example', address } as const;
const profile = { chain: DEVNET_CHAIN, domain: DEVNET_CHAIN, mode: 'historical' } as const;
const status = {
  address,
  cipher_format: 'proven',
  cipher_class: 'v3',
  key_class: 'current',
  proof_math: 'wide',
  proof_key: true,
  can_key_switch: false,
  can_v3_migrate: true,
  history_recovery: false,
  migration_route: 'bound_migration',
};
const engine = vi.hoisted(() => ({ layers: 2, bound: true }));
vi.mock('src/services/pvac/PvacManager', () => ({
  pvacManager: {
    getCipherBytes: () => new Uint8Array([2]),
    checkBoundProvable: async () => ({ baseLayers: engine.layers }),
    hasKeyBoundMaterial: async () => engine.bound,
    makeKeyOwnerProof: async () => ({ owner_cipher: 'oc', owner_proof: 'op' }),
  },
}));
afterEach(() => {
  vi.restoreAllMocks();
  engine.layers = 2;
  engine.bound = true;
});
const row = (op_type: string, epoch = 5, from = address) => ({ from, op_type, epoch });
function fixture() {
  const history = vi
    .fn()
    .mockResolvedValue({ address, offset: 0, transactions: [row('key_switch')] });
  const migration = vi.fn().mockResolvedValue(status);
  const balance = vi.fn().mockResolvedValue({ success: true, nonce: 4, pendingNonce: 4 });
  const svc = new PrivacyNetworkService({
    jsonRpcCall: history,
    getPvacMigrationStatus: migration,
    getBalance: balance,
    readSigningProfile: async () => profile,
  } as never);
  const cipher = vi.spyOn(svc, 'fetchCipherOnly').mockResolvedValue('cipher');
  const read = () => svc.privateOperationState(address, 'pk', 'pub', pin);
  const requireOp = (op: string, nonce = 5) =>
    svc.requirePrivateOperation(address, 'pk', 'pub', pin, op, nonce);
  return { read, requireOp, history, migration, balance, cipher, svc };
}
describe('devnet equality proofs', () => {
  it('keeps Home and the historical signer in agreement', () => {
    expect(privateStatusOf(status)).toEqual({ kind: 'open', reason: null });
    expect(switchRoute(status, address, profile, 3, 'bound')).toBe('bound');
    for (const delta of [
      { can_v3_migrate: false },
      { migration_route: 'unrecognized' },
      { history_recovery: true },
      { key_switch_admitted: false },
    ]) {
      const s = { ...status, ...delta };
      expect(migrationAvailable(s)).toBe(false);
      expect(() => switchRoute(s, address, profile, 3, 'bound')).toThrow();
    }
    expect(() => switchRoute(status, 'other', profile, 3, 'bound')).toThrow();
    expect(() =>
      switchRoute(status, address, { ...profile, mode: 'opening' }, 3, 'bound')
    ).toThrow();
  });
  it('uses the pre-opening key switch format and rechecks the source and route', async () => {
    const { svc, migration, cipher } = fixture();
    const build = vi.spyOn(svc, 'buildHfheTransaction').mockResolvedValue({} as never);
    await svc.buildKeySwitchTransaction({
      from: address,
      nonce: 5,
      privateKey: 'pk',
      publicKey: 'pub',
      newPubkeyB64: 'new',
      aesKat: 'kat',
      pubkeyHashPrefix: 'abc',
      policy: 3,
      ou: '1000000',
      at: pin,
      preparedRoute: 'bound',
      migration: {
        new_cipher: 'out',
        source_cipher_hash: await svc.sourceCipherHash('cipher'),
        old_zero_proof: 'op',
        new_zero_proof: 'np',
        amount_commitment: 'amount',
      },
    });
    const tx = build.mock.calls[0][0];
    expect(tx.message).toBe('encryption key switch | new_key:abc');
    expect(JSON.parse(tx.encryptedData)).toMatchObject({
      new_cipher: 'out',
      owner_proof: 'op',
      old_zero_proof: 'op',
    });
    await tx.validateSwitch!(profile);
    engine.bound = false;
    await expect(tx.validateSwitch!(profile)).rejects.toThrow(/key-bound/);
    engine.bound = true;
    cipher.mockResolvedValueOnce('changed');
    await expect(tx.validateSwitch!(profile)).rejects.toThrow(/balance changed/);
    migration.mockResolvedValueOnce({ ...status, can_v3_migrate: false });
    await expect(tx.validateSwitch!(profile)).rejects.toThrow();
  });
});
describe('one private operation between confirmed renewals', () => {
  it('allows initial funding of a verified empty balance', async () => {
    const { cipher, migration, requireOp, history } = fixture();
    cipher.mockResolvedValue(null);
    migration.mockResolvedValue({ address, cipher_class: 'empty' });
    await requireOp('encrypt');
    await requireOp('claim');
    await expect(requireOp('decrypt')).rejects.toThrow(/No private balance/);
    expect(history).not.toHaveBeenCalled();
  });
  it.each(['encrypt', 'decrypt', 'stealth', 'claim'])(
    'blocks another operation after %s even at two layers',
    async (op) => {
      const { history, requireOp, read } = fixture();
      history.mockResolvedValue({
        address,
        offset: 0,
        transactions: [
          row('standard', 9),
          row('key_switch', 8, 'other'),
          row(op, 7),
          row('key_switch', 4),
        ],
      });
      expect((await read()).state).toBe('migrate');
      for (const next of ['encrypt', 'decrypt', 'claim', 'stealth'])
        await expect(requireOp(next)).rejects.toThrow(NEED_RENEWAL);
      history.mockResolvedValue({
        address,
        offset: 0,
        transactions: [row('key_switch', 10), row(op, 7)],
        rejected: [row('encrypt', 12)],
      });
      await requireOp('encrypt');
    }
  );
  it('requires migration for the reported encrypt then decrypt sequence, including zero plaintext', async () => {
    const { read, history, migration } = fixture();
    engine.layers = 4;
    expect((await read()).state).toBe('migrate');
    expect(history).not.toHaveBeenCalled();
    migration.mockResolvedValue({ ...status, can_v3_migrate: false });
    expect((await read()).state).toBe('held');
  });
  it('pages on the selected network past unrelated transfers', async () => {
    const { read, history } = fixture();
    history.mockResolvedValueOnce({
      address,
      offset: 0,
      transactions: [row('standard', 8)],
      has_more: true,
    });
    history.mockResolvedValueOnce({ address, offset: 1, transactions: [row('claim', 7)] });
    expect((await read()).state).toBe('migrate');
    expect(history).toHaveBeenLastCalledWith(
      'octra_transactionsByAddress',
      [address, 50, 1],
      true,
      pin
    );
  });
  it('does not trust missing or mismatched balance, layers or history', async () => {
    const { cipher, migration, read, history } = fixture();
    migration.mockResolvedValueOnce({ ...status, address: 'other' });
    await expect(read()).rejects.toThrow(CHECK_FAILED);
    cipher.mockResolvedValueOnce(null);
    await expect(read()).rejects.toThrow(CHECK_FAILED);
    history.mockResolvedValueOnce({
      address: 'other',
      offset: 0,
      transactions: [row('key_switch')],
    });
    await expect(read()).rejects.toThrow(CHECK_FAILED);
    history.mockResolvedValueOnce({ address, offset: 0, transactions: [] });
    await expect(read()).rejects.toThrow(CHECK_FAILED);
    engine.layers = 0;
    await expect(read()).rejects.toThrow(CHECK_FAILED);
  });
  it('blocks stale or pending nonces even when the visible cipher is refreshed', async () => {
    const { balance, requireOp } = fixture();
    await expect(requireOp('claim', 6)).rejects.toThrow(WAIT_CONFIRMATION);
    balance.mockResolvedValue({ success: true, nonce: 4, pendingNonce: 5 });
    await expect(requireOp('encrypt')).rejects.toThrow(WAIT_CONFIRMATION);
  });
  it('refuses signing inside the nonce rollback boundary if state changes after review', async () => {
    vi.spyOn(networkService, 'readSigningProfile').mockResolvedValue(profile);
    const release = vi.spyOn(networkService, 'releaseNonce').mockImplementation(() => {});
    const sign = vi.spyOn(cryptoManager, 'signTransaction');
    vi.spyOn(privacyNetworkService, 'privateOperationState').mockResolvedValue({
      state: 'migrate',
      cipher: 'cipher',
      layers: 4,
    });
    await expect(
      privacyNetworkService.buildHfheTransaction({
        scope: pin,
        from: address,
        to: address,
        amount: '1',
        nonce: 5,
        ou: '1000000',
        opType: 'encrypt',
        encryptedData: 'data',
        privateKey: 'pk',
      })
    ).rejects.toThrow(NEED_RENEWAL);
    expect(sign).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledWith(address, 5, 'devnet');
  });
});
