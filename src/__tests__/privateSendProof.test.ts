import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('src/services/network/NetworkService', () => ({
  privacyNetworkService: {
    getViewPubkey: vi.fn(),
    getEncryptedBalanceDevnet: vi.fn(),
    sourceCipherHash: vi.fn(async (c: string) => `hash(${c})`),
  },
  networkService: { getBalance: vi.fn() },
}));
vi.mock('src/services/pvac/proofPolicy', () => ({ proofPolicyFor: vi.fn(async () => 3) }));
vi.mock('src/services/pvac/PvacManager', () => ({
  pvacManager: {
    initialize: vi.fn(async () => {}),
    verifyRegistration: vi.fn(async () => true),
    encryptRawAsync: vi.fn(async () => ({
      cipherBytes: new Uint8Array([1]),
      commitmentBytes: new Uint8Array([2]),
    })),
    getCipherBytes: vi.fn(() => new Uint8Array([3])),
    ctSubRawAsync: vi.fn(async () => new Uint8Array([4])),
    makeBoundRangeProof: vi.fn(async () => 'rp_v1|x'),
    pedersenCommitAsync: vi.fn(async () => 'commit'),
    makeBoundProof: vi.fn(async () => 'zkzp_v2|z'),
    encodeCipher: vi.fn(() => 'hfhe_v1|d'),
  },
}));
vi.mock('src/services/crypto/PrivateCrypto', () => ({
  generateEphemeralKeypair: vi.fn(() => ({
    ephSk: new Uint8Array(32),
    ephPub: new Uint8Array(32),
  })),
  ecdhSharedSecret: vi.fn(async () => new Uint8Array(32)),
  computePrivateTag: vi.fn(async () => new Uint8Array(16)),
  computeClaimSecret: vi.fn(async () => new Uint8Array(32)),
  computeClaimPub: vi.fn(async () => new Uint8Array(32)),
  encryptPrivateAmount: vi.fn(async () => 'enc'),
}));

import {
  privateSendAhead,
  provePrivateSend,
  provePrivateSendAhead,
  readPrivateSend,
  type PrivateSendRequest,
} from 'src/services/privacy/privateSendProof';
import { networkService, privacyNetworkService } from 'src/services/network/NetworkService';
import { pvacManager } from 'src/services/pvac/PvacManager';
import { proofPolicyFor } from 'src/services/pvac/proofPolicy';

const net = privacyNetworkService as unknown as Record<string, ReturnType<typeof vi.fn>>;
const ns = networkService as unknown as Record<string, ReturnType<typeof vi.fn>>;
const pvac = pvacManager as unknown as Record<string, ReturnType<typeof vi.fn>>;
const policy = proofPolicyFor as unknown as ReturnType<typeof vi.fn>;

const request = (over: Partial<PrivateSendRequest> = {}): PrivateSendRequest => ({
  scope: { networkId: 'mainnet', rpcUrl: 'https://octra.network', address: 'octA' },
  to: 'octB',
  amountRaw: 2_000_000,
  ou: '5000',
  privateKey: 'pk',
  publicKey: 'pub',
  ...over,
});
const node = (cipher = 'hfhe_v1|c', pendingNonce = 7) => {
  net.getEncryptedBalanceDevnet.mockResolvedValue({ success: true, cipher, encryptedRaw: 5e6 });
  ns.getBalance.mockResolvedValue({ success: true, balance: 1, nonce: 6, pendingNonce });
};
const settle = () => new Promise((r) => setTimeout(r, 0));

/** Confirm as the send screen does it: live reads, the review's proof if it still fits, else prove. */
const confirm = async (req: PrivateSendRequest) => {
  const reads = await readPrivateSend(req);
  const ahead = await privateSendAhead.take(reads.snapshot);
  const built =
    ahead ?? (await provePrivateSend(req, reads, { step: () => {}, abandoned: () => false }));
  return { ahead, built };
};

beforeEach(() => {
  vi.clearAllMocks();
  privateSendAhead.cancel();
  net.getViewPubkey.mockResolvedValue('AAAA');
  policy.mockResolvedValue(3);
  node();
});

describe('private send proven during the review', () => {
  it('proves nothing until a review asks for it', async () => {
    await readPrivateSend(request());
    expect(pvac.makeBoundProof).not.toHaveBeenCalled();
    expect(pvac.makeBoundRangeProof).not.toHaveBeenCalled();
  });

  it('reads the snapshot from the network, address, node and form', async () => {
    const { snapshot } = await readPrivateSend(request());
    expect(snapshot).toEqual({
      op: 'stealth',
      scope: request().scope,
      recipient: 'octB',
      amountRaw: '2000000',
      ou: '5000',
      nonce: 7,
      cipherHash: 'hash(hfhe_v1|c)',
      recipientKey: 'AAAA',
      policy: 3,
    });
    expect(ns.getBalance).toHaveBeenCalledWith('octA', true, request().scope);
  });

  it('confirm uses the proof when nothing changed', async () => {
    provePrivateSendAhead(request());
    await settle();
    const { ahead, built } = await confirm(request());
    expect(ahead).not.toBeNull();
    expect(pvac.makeBoundProof).toHaveBeenCalledTimes(1);
    expect(pvac.makeBoundRangeProof).toHaveBeenCalledTimes(2);
    expect(JSON.parse(built.privateTransferData).version).toBe(5);
    expect(built.policy).toBe(3);
  });

  it('a changed balance discards the proof and proves again', async () => {
    provePrivateSendAhead(request());
    await settle();
    node('hfhe_v1|moved');
    const { ahead } = await confirm(request());
    expect(ahead).toBeNull();
    expect(pvac.makeBoundProof).toHaveBeenCalledTimes(2);
    expect(pvac.getCipherBytes).toHaveBeenLastCalledWith('hfhe_v1|moved');
  });

  it('a changed nonce discards the proof and proves again', async () => {
    provePrivateSendAhead(request());
    await settle();
    node('hfhe_v1|c', 8);
    const { ahead } = await confirm(request());
    expect(ahead).toBeNull();
    expect(pvac.makeBoundProof).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['amount', { amountRaw: 2_000_001 }],
    ['recipient', { to: 'octC' }],
    ['fee', { ou: '6000' }],
    ['network', { scope: { networkId: 'devnet', rpcUrl: 'https://d', address: 'octA' } }],
    [
      'address',
      { scope: { networkId: 'mainnet', rpcUrl: 'https://octra.network', address: 'octZ' } },
    ],
  ] as Array<[string, Partial<PrivateSendRequest>]>)(
    'a changed %s discards the proof',
    async (_name, over) => {
      provePrivateSendAhead(request());
      await settle();
      const { ahead } = await confirm(request(over));
      expect(ahead).toBeNull();
    }
  );

  it('a changed recipient view key or proof policy discards the proof', async () => {
    provePrivateSendAhead(request());
    await settle();
    net.getViewPubkey.mockResolvedValue('BBBB');
    expect((await confirm(request())).ahead).toBeNull();

    provePrivateSendAhead(request());
    await settle();
    policy.mockResolvedValue(1);
    expect((await confirm(request())).ahead).toBeNull();
  });

  it('a cancelled review leaves nothing to confirm with', async () => {
    provePrivateSendAhead(request());
    privateSendAhead.cancel();
    await settle();
    expect(pvac.makeBoundProof).not.toHaveBeenCalled();
    const reads = await readPrivateSend(request());
    expect(await privateSendAhead.take(reads.snapshot)).toBeNull();
  });

  it('does not prove from a balance that cannot cover the amount', async () => {
    net.getEncryptedBalanceDevnet.mockResolvedValue({
      success: true,
      cipher: 'hfhe_v1|c',
      encryptedRaw: 1,
    });
    provePrivateSendAhead(request());
    await settle();
    expect(pvac.makeBoundProof).not.toHaveBeenCalled();
  });
});
