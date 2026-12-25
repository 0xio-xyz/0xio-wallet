// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { txSigningJson, computeTxHash } from 'src/utils/octra/txHash';

const clock = vi.hoisted(() => ({ now: 0 }));
vi.mock('src/utils/txTimestamp', () => ({ txTimestamp: () => clock.now }));

import { captureTxScope } from 'src/services/network/txScope';
import {
  signingProfile,
  txSigningBytes,
  MAINNET_CHAIN,
  DEVNET_CHAIN,
} from 'src/utils/octra/txSigning';
import { ZeroXIOConfig } from 'src/utils/config';
import { cryptoManager } from 'src/services/crypto/CryptoManager';
import {
  networkService,
  privacyNetworkService,
  rpcNonce,
} from 'src/services/network/NetworkService';

const SEED = new Uint8Array(32).map((_, i) => i + 1);
const PRIVATE_KEY = btoa(String.fromCharCode(...SEED));
const FROM = 'oct7r3ANFFNoFyQJAtiK7JdF65mT62dXLPas7d1CEDmNvEB';
const TO = 'oct8UYokvM1DR2QpEVM7oCLvJLPvJqvvvjv5aDVAhSmuE3F';
const PUB = 'ebVWLo/mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ=';

// Reference results from WebCLI 8788a535, sign_for_network + tx_hash (seed 0x01..0x20).
const scope = {
  networkId: 'mainnet' as const,
  rpcUrl: ZeroXIOConfig.NETWORKS.mainnet.rpc_url,
  address: FROM,
};
// Chrome's callback overload returns void. Mock the promise form used by the wallet.
const local = chrome.storage.local as { get: (keys: unknown) => Promise<Record<string, unknown>> };
const opening = { chain_id: MAINNET_CHAIN, tx_signing: { mode: 'opening', domain: MAINNET_CHAIN } };
const historicalSignature =
  'LEvmQfbKjHaFpwEI82uhnmsUq7LQZNLveMRBTg/06u7IQn7y8l5cZULJjKUch4pCYdIdJKnFMXZRYddId8zqCw==';
const historicalCall =
  'hzhehT3p9IZuYR4tYW5IULKUvTYixE4lT/CPLg1Zth5RPHMamq7Fh7vVZi1ZvDTRVqHhFAWGaz4YaXlk/P9cDQ==';
afterEach(() => {
  vi.restoreAllMocks();
});

const MEMO_SIGNING =
  `{"from":"${FROM}","to_":"${TO}","amount":"2500","nonce":7,"ou":"10000","timestamp":1762300000.0,` +
  '"op_type":"standard","message":"hi \\"there\\"\\n\\u0001\\u007f end"}';
const MEMO_SIGNATURE =
  'uVVQd4ovD99uUSqs5uL6KLZBKxzfUkFlLW0ZcD8GD4A4n4G7iQU9YN+TqL+7Ca+oczmyUxPgi8jivl9Xt/ciDQ==';
const MEMO_HASH = '069a8285b1d0f593ba05a1ee7f0e29b93a761a4113bcc6b252193c23501dcb5b';
const CALL_SIGNING =
  `{"from":"${FROM}","to_":"${TO}","amount":"0","nonce":9,"ou":"1000","timestamp":1762300123.456,` +
  `"op_type":"call","encrypted_data":"transfer","message":"[\\"${TO}\\",12345678901234567890123]"}`;
const CALL_SIGNATURE =
  '6GqHJDEYW5JdPGh7b+ywz4Fxt6bl+4ylsXjDX1Qy9W74OGsxRxP/nazX0DaQq9WWfryQqgNUcUmANSfG6v1wAQ==';

describe('tx signing text', () => {
  beforeEach(() => {
    vi.spyOn(networkService, 'jsonRpcCall').mockResolvedValue(opening);
  });

  it('writes the reference signing bytes', () => {
    expect(
      txSigningJson({
        from: FROM,
        to_: TO,
        amount: '0002500',
        nonce: 7,
        ou: '010000',
        timestamp: 1762300000,
        op_type: 'standard',
        message: 'hi "there"\n\u0001\u007f end',
      })
    ).toBe(MEMO_SIGNING);
    expect(() =>
      txSigningJson({ from: FROM, to_: TO, amount: '-1', nonce: 1, ou: '1', timestamp: 1 })
    ).toThrow();
  });

  it('signs a send with a DEL memo and padded units exactly like the reference', async () => {
    clock.now = 1762300000;
    const tx = await networkService.buildAndSignTransaction({
      scope,
      from: FROM,
      to: TO,
      amount: '0002500',
      nonce: 7,
      ou: '010000',
      message: 'hi "there"\n\u0001\u007f end',
      privateKey: PRIVATE_KEY,
      publicKey: PUB,
    });
    expect(tx.amount).toBe('2500');
    expect(tx.ou).toBe('10000');
    expect(tx.signature).toBe(MEMO_SIGNATURE);
    expect(computeTxHash(tx as never)).toBe(MEMO_HASH);
  });

  it('signs a contract call with a big integer argument exactly like the reference', async () => {
    clock.now = 1762300123.456;
    const tx = await networkService.buildContractCallTransaction({
      scope,
      from: FROM,
      contract: TO,
      method: 'transfer',
      callParams: null,
      rawMessage: `["${TO}",12345678901234567890123]`,
      nonce: 9,
      ou: '1000',
      privateKey: PRIVATE_KEY,
      publicKey: PUB,
    });
    expect(txSigningJson(tx as never)).toBe(CALL_SIGNING);
    expect(tx.signature).toBe(CALL_SIGNATURE);
  });

  it('signs a circle call in the circle family with op_type circle_call', async () => {
    clock.now = 1762300123.456;
    const tx = await networkService.buildContractCallTransaction({
      scope,
      from: FROM,
      contract: TO,
      method: 'trade',
      callParams: null,
      rawMessage: '[1]',
      nonce: 9,
      ou: '1000',
      opType: 'circle_call',
      privateKey: PRIVATE_KEY,
      publicKey: PUB,
    });
    expect(tx.op_type).toBe('circle_call');
    const bytes = txSigningBytes(
      tx as never,
      signingProfile({ chain: MAINNET_CHAIN, domain: MAINNET_CHAIN }, opening)
    );
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('octra:transaction:circle');
    expect(text).not.toContain('octra:transaction:program');
  });

  it('sends no empty optional field: the node would sign and hash it', async () => {
    clock.now = 1762300000;
    const send = await networkService.buildAndSignTransaction({
      scope,
      from: FROM,
      to: TO,
      amount: '1000',
      amountInOCT: 0.001,
      nonce: 1,
      privateKey: PRIVATE_KEY,
      publicKey: PUB,
      message: '',
      ou: '1000',
    });
    expect(send).not.toHaveProperty('message');
    const call = await networkService.buildContractCallTransaction({
      scope,
      from: FROM,
      contract: TO,
      method: 'ping',
      callParams: [],
      rawMessage: '',
      amount: '0',
      nonce: 2,
      ou: '1000',
      privateKey: PRIVATE_KEY,
      publicKey: PUB,
    });
    expect(call).not.toHaveProperty('message');
    expect(call).toMatchObject({ encrypted_data: 'ping', public_key: PUB });
  });

  it('hashes a site record exactly as posted, an empty message included', () => {
    expect(
      computeTxHash({
        from: 'octEwb4krH6vW3Pr23hps9r8pTZ78dKpdpdmiY612FynidH',
        to_: 'octHd7nZVgp1iUy6rDNywdBEK4C8MsoLFFjE5ukrDGuL8Ra',
        amount: '11000000',
        nonce: 36673,
        ou: '1000',
        timestamp: 1793915581.996,
        op_type: 'standard',
        signature: 'c2lnbmF0dXJl',
        message: '',
      })
    ).toBe('e8c57de561589b618874d89a6b495d4275099dae6f066bfa2766c5b892c39568');
  });

  it('refuses a fee that is not plain digits', async () => {
    await expect(
      networkService.buildContractCallTransaction({
        scope,
        from: FROM,
        contract: TO,
        method: 'transfer',
        callParams: [],
        nonce: 9,
        ou: '1e3',
        privateKey: PRIVATE_KEY,
      })
    ).rejects.toThrow();
  });
});

describe('WebCLI network signatures', () => {
  const memo = JSON.parse(MEMO_SIGNING);
  const send = {
    scope,
    from: FROM,
    to: TO,
    amount: '2500',
    nonce: 7,
    ou: '10000',
    message: memo.message,
    privateKey: PRIVATE_KEY,
  };
  const pin = { chain: MAINNET_CHAIN, domain: MAINNET_CHAIN };
  const sign = (tx: typeof memo, profile: ReturnType<typeof signingProfile>) =>
    cryptoManager.signTransaction(txSigningBytes(tx, profile), PRIVATE_KEY);

  it('signs every transfer in a batch after one pinned runtime read', async () => {
    clock.now = 1762300000;
    const rpc = vi
      .spyOn(networkService, 'jsonRpcCall')
      .mockResolvedValue({ ...opening, tx_signing: { mode: 'opening', domain: '' } });
    const batch = await networkService.buildTransferBatch({ scope, privateKey: PRIVATE_KEY }, [
      send,
      { ...send, nonce: 8 },
    ]);
    expect(batch[0].signature).toBe(MEMO_SIGNATURE);
    expect(batch[1].signature).not.toBe(MEMO_SIGNATURE);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('octra_runtimeVersion', [], true, scope, { timeoutMs: 5000 });
  });

  it('accepts historical devnet only when tx_signing is absent', () => {
    const dev = { chain: DEVNET_CHAIN, domain: DEVNET_CHAIN };
    const historical = signingProfile(dev, { chain_id: DEVNET_CHAIN });
    expect(sign(memo, historical)).toBe(historicalSignature);
    expect(sign(JSON.parse(CALL_SIGNING), historical)).toBe(historicalCall);
    const profile = signingProfile(dev, {
      chain_id: DEVNET_CHAIN,
      tx_signing: { mode: 'opening', domain: '' },
    });
    expect(sign(memo, profile)).toBe(
      'qLiK2nySW1iuZOqP5yp4UxTBuNDiFshSmW7N12THAqSGKANaScMVWWlAN4Mm9BQ/QEF2UUzRQvNdd8uZQef4Aw=='
    );
    expect(() => signingProfile(dev, { chain_id: DEVNET_CHAIN, tx_signing: null })).toThrow();
  });

  it('binds a custom RPC to its configured chain and separate signing domain', async () => {
    clock.now = 1762300000;
    const keys = ZeroXIOConfig.STORAGE.KEYS;
    const net = {
      id: 'custom_test',
      rpc_url: 'https://my.example',
      chain_id: 'private-1',
      signing_domain: 'scope.2',
    };
    const get = vi
      .spyOn(local, 'get')
      .mockResolvedValue({ [keys.CURRENT_NETWORK]: net.id, [keys.CUSTOM_NETWORKS]: [net] });
    const custom = await captureTxScope(FROM);
    vi.spyOn(networkService, 'jsonRpcCall').mockResolvedValue({
      chain_id: 'private-1',
      tx_signing: { mode: 'opening', domain: 'scope.2' },
    });
    expect(
      (await networkService.buildAndSignTransaction({ ...send, scope: custom })).signature
    ).toBe(
      'h5AVrNEF2z5wKIRcPfS5er4n8L5cveohvyVO9VMhK7+5BbCo1Rt3JK6jeLuFiitU39/B6+/HDpPxTHyJXG6jAw=='
    );
    get.mockResolvedValue({
      [keys.CURRENT_NETWORK]: net.id,
      [keys.CUSTOM_NETWORKS]: [{ ...net, chain_id: undefined }],
    });
    await expect(
      networkService.buildAndSignTransaction({ ...send, scope: custom })
    ).rejects.toThrow(/chain ID/);
    get.mockResolvedValue({});
  });

  it.each([
    null,
    {},
    { chain_id: DEVNET_CHAIN },
    { chain_id: MAINNET_CHAIN },
    { ...opening, tx_signing: null },
    { ...opening, tx_signing: { mode: 'opening' } },
    { ...opening, tx_signing: { mode: 'historical', domain: MAINNET_CHAIN } },
    { ...opening, tx_signing: { mode: 'opening', domain: 'wrong' } },
  ])('refuses an invalid mainnet report %j', (runtime) => {
    expect(() => signingProfile(pin, runtime)).toThrow();
  });

  it('does not sign or submit when the runtime is unreachable and frees the nonce', async () => {
    const rpc = vi.spyOn(networkService, 'jsonRpcCall').mockRejectedValue(new Error('timeout'));
    const signer = vi.spyOn(cryptoManager, 'signTransaction');
    const release = vi.spyOn(networkService, 'releaseNonce');
    await expect(networkService.buildAndSignTransaction(send)).rejects.toThrow(/verify/);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(signer).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledWith(FROM, 7, 'mainnet');
  });

  it('leaves rollback to the caller for externally managed nonces', async () => {
    vi.spyOn(networkService, 'jsonRpcCall').mockResolvedValue({ chain_id: DEVNET_CHAIN });
    const release = vi.spyOn(networkService, 'releaseNonce');
    await expect(
      networkService.buildAndSignTransaction({ ...send, callerOwnsNonce: true })
    ).rejects.toThrow(/chain ID/);
    expect(release).not.toHaveBeenCalled();
  });

  it('checks for a network switch during the runtime read', async () => {
    const get = vi.spyOn(local, 'get').mockResolvedValue({});
    vi.spyOn(networkService, 'jsonRpcCall').mockImplementation(async () => {
      get.mockResolvedValue({ [ZeroXIOConfig.STORAGE.KEYS.CURRENT_NETWORK]: 'devnet' });
      return opening;
    });
    await expect(networkService.buildAndSignTransaction(send)).rejects.toThrow(/network changed/);
    get.mockResolvedValue({});
  });

  it('keeps plain message signing separate and refuses framed transaction bytes', () => {
    const bytes = txSigningBytes(memo, signingProfile(pin, opening));
    expect(() => networkService.signMessage(new TextDecoder().decode(bytes), PRIVATE_KEY)).toThrow(
      /transaction approval/
    );
    expect(networkService.signMessage('hello', PRIVATE_KEY)).toBe(
      cryptoManager.signTransaction('hello', PRIVATE_KEY)
    );
  });

  it('refuses a raw key switch without the permission check', async () => {
    vi.spyOn(networkService, 'jsonRpcCall').mockResolvedValue(opening);
    await expect(
      privacyNetworkService.buildHfheTransaction({
        scope,
        from: FROM,
        to: FROM,
        amount: '0',
        nonce: 9,
        ou: '1000000',
        opType: 'key_switch',
        encryptedData: 'demo',
        privateKey: PRIVATE_KEY,
        callerOwnsNonce: true,
      })
    ).rejects.toThrow('Invalid key switch request');
  });

  it.each([
    [
      'claim',
      '3qtAz+/mB6nSX6Jns26By7j8DpKI5UOJWWXLDj5QyjcmPibaptXbhZp3Z5FbSnzu4WXKld6iOMCvKK7PAdUaCQ==',
    ],
    [
      'key_switch',
      'KaOtvmY1qwLHh7PR7AeUNVGvp9UMPFjbntDuZu2byIxdnXjWSIAMGl3GrfAbnmWL7g9hrKXu/GEX79t9nov7CQ==',
    ],
    [
      'encrypt',
      'OA55wU1RNMn6WYYofXpSGOEnpLawTIphNZjR9FP+MS66hndLAzIRK/1R2Efh8FT94Sud6u9yfApZWgRNPvRgDg==',
    ],
    [
      'decrypt',
      '0Rk+tNnmeK2A0456M5j1r7ZRn8otbxMtW7D3iIGBDAUgKJI1GdOFGTO4IL5JfbflJI5JzEKpdJV1DOi/4S8rBw==',
    ],
    [
      'stealth',
      'bfNRitcRSg1TbzZd7oGMSCvUjhJtVnWwPLnZf+CL2ox7rmaqAmc6jS5xjYUMyEPsFYcsrxQjY8bpkba0F4+wCg==',
    ],
  ] as const)(
    'signs UTF-8 %s payloads with the reference operation label',
    async (opType, signature) => {
      vi.spyOn(networkService, 'jsonRpcCall').mockResolvedValue(opening);
      clock.now = 1762300123.456;
      const check = vi
        .spyOn(privacyNetworkService, 'requirePrivateOperation')
        .mockResolvedValue(undefined);
      const validateSwitch = vi.fn(async () => {});
      const signed = await privacyNetworkService.buildHfheTransaction({
        validateSwitch,
        scope,
        from: FROM,
        to: opType === 'stealth' ? 'stealth' : FROM,
        amount: '0',
        nonce: 9,
        ou: '1000000',
        opType,
        encryptedData: 'demo',
        message: 'café 🐙',
        privateKey: PRIVATE_KEY,
      });
      expect(check).toHaveBeenCalledTimes(opType === 'key_switch' ? 0 : 1);
      expect(validateSwitch).toHaveBeenCalledTimes(opType === 'key_switch' ? 1 : 0);
      expect(signed.signature).toBe(signature);
    }
  );
});

describe('staged nonce', () => {
  const pin = { networkId: 'devnet' as const, rpcUrl: 'https://dev.example' };

  it('reads the highest own nonce from staging_view the webcli way', async () => {
    const call = vi.spyOn(networkService, 'jsonRpcCall');
    call.mockResolvedValueOnce({
      transactions: [
        { from: FROM, nonce: 4 },
        { from: TO, nonce: 99 },
        { from: FROM, nonce: 6 },
      ],
    });
    expect(await networkService.stagingNonce(FROM, pin)).toBe(6);
    call.mockResolvedValueOnce({ transactions: [] });
    expect(await networkService.stagingNonce(FROM, pin)).toBe(0);
    call.mockResolvedValueOnce({});
    await expect(networkService.stagingNonce(FROM, pin)).rejects.toThrow();
    call.mockResolvedValueOnce({ transactions: [{ from: FROM }] });
    await expect(networkService.stagingNonce(FROM, pin)).rejects.toThrow();
    call.mockRestore();
  });

  it('accepts only whole JSON number nonces', () => {
    expect(rpcNonce(5)).toBe(5);
    expect(rpcNonce('5')).toBeNull();
    expect(rpcNonce(-1)).toBeNull();
    expect(rpcNonce(1.5)).toBeNull();
  });
});
