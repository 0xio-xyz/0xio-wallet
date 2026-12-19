import { networkService, privacyNetworkService } from '../network/NetworkService';
import { pvacManager } from '../pvac/PvacManager';
import { proofPolicyFor } from '../pvac/proofPolicy';
import {
  computeClaimPub,
  computeClaimSecret,
  computePrivateTag,
  ecdhSharedSecret,
  encryptPrivateAmount,
  generateEphemeralKeypair,
} from '../crypto/PrivateCrypto';
import { base64ToBytes, bytesToBase64, bytesToHex } from 'src/lib/encoding';
import { logger } from 'src/utils/logger';
import type { BalanceResult, EncryptedBalanceResult } from 'src/types/network';
import type { TxScope } from '../network/txScope';
import {
  ProofAbandoned,
  ProofAhead,
  type AheadControl,
  type AheadInputs,
  type ProofSnapshot,
} from './proofAhead';

export interface PrivateSendRequest {
  scope: TxScope;
  to: string;
  amountRaw: number;
  ou: string;
  privateKey: string;
  publicKey: string;
}

export interface PrivateSendReads {
  snapshot: ProofSnapshot;
  viewPubB64: string | null;
  ebal: EncryptedBalanceResult;
  publicBal: BalanceResult;
}

export interface PrivateSendBuilt {
  privateTransferData: string;
  policy: number;
}

export const privateSendInputs = (req: PrivateSendRequest): AheadInputs => ({
  op: 'stealth',
  scope: req.scope,
  recipient: req.to,
  amountRaw: String(req.amountRaw),
  ou: req.ou,
});

export async function readPrivateSend(req: PrivateSendRequest): Promise<PrivateSendReads> {
  const from = req.scope.address;
  const [viewPubB64, ebal, publicBal, policy] = await Promise.all([
    privacyNetworkService.getViewPubkey(req.to, req.scope),
    privacyNetworkService.getEncryptedBalanceDevnet(from, req.privateKey, req.publicKey, req.scope),
    networkService.getBalance(from, true, req.scope),
    proofPolicyFor(from, req.scope),
  ]);
  return {
    viewPubB64,
    ebal,
    publicBal,
    snapshot: {
      ...privateSendInputs(req),
      nonce: publicBal.pendingNonce ?? publicBal.nonce ?? -1,
      cipherHash: ebal.cipher ? await privacyNetworkService.sourceCipherHash(ebal.cipher) : '',
      recipientKey: viewPubB64 ?? '',
      policy,
    },
  };
}

/** The encrypted_data of a private send (version 5), proven over exactly `reads`. */
export async function provePrivateSend(
  req: PrivateSendRequest,
  reads: PrivateSendReads,
  ctl: AheadControl
): Promise<PrivateSendBuilt> {
  const { viewPubB64, ebal } = reads;
  const { amountRaw } = req;
  const { policy } = reads.snapshot;
  const from = req.scope.address;
  if (!viewPubB64 || !ebal.success || !ebal.cipher || ebal.encryptedRaw < amountRaw) {
    throw new Error('Private send is not provable from this balance');
  }
  const live = () => {
    if (ctl.abandoned()) throw new ProofAbandoned();
  };

  const { ephSk, ephPub } = generateEphemeralKeypair();
  const shared = await ecdhSharedSecret(ephSk, base64ToBytes(viewPubB64));
  const [tag, claimSecret] = await Promise.all([
    computePrivateTag(shared),
    computeClaimSecret(shared),
  ]);
  const claimPubHex = bytesToHex(await computeClaimPub(claimSecret, req.to));

  ctl.step(1);
  await pvacManager.initialize(req.privateKey);
  await pvacManager.verifyRegistration(
    from,
    req.privateKey,
    req.publicKey,
    privacyNetworkService,
    false,
    req.scope.networkId
  );
  live();

  const rBlind = crypto.getRandomValues(new Uint8Array(32));
  const encAmount = await encryptPrivateAmount(shared, amountRaw, rBlind);
  const { cipherBytes: ctDelta, commitmentBytes } = await pvacManager.encryptRawAsync(amountRaw);
  const currentCtBytes = pvacManager.getCipherBytes(ebal.cipher);
  if (currentCtBytes.length > 500_000) {
    logger.warn(
      `[PrivateSend] Balance cipher bloated (${(currentCtBytes.length / 1024).toFixed(0)}KB, ${ebal.cipher.length} chars) - using as-is (server must match)`
    );
  }
  const newBalanceCtBytes = await pvacManager.ctSubRawAsync(currentCtBytes, ctDelta);
  const newBalanceVal = ebal.encryptedRaw - amountRaw;
  live();

  ctl.step(2);
  const t0 = Date.now();
  const [rpDeltaStr, rpBalanceStr, sendZeroProof] = await Promise.all([
    pvacManager.makeBoundRangeProof(ctDelta, amountRaw, policy),
    pvacManager.makeBoundRangeProof(newBalanceCtBytes, newBalanceVal, policy),
    pvacManager.makeBoundProof(ctDelta, amountRaw, rBlind, policy),
  ]);
  logger.debug(`[PrivateSend] proofs done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const amountCommitmentB64 = await pvacManager.pedersenCommitAsync(amountRaw, rBlind);
  ctl.step(3);

  return {
    policy,
    privateTransferData: JSON.stringify({
      version: 5,
      delta_cipher: pvacManager.encodeCipher(ctDelta),
      commitment: bytesToBase64(commitmentBytes),
      range_proof_delta: rpDeltaStr,
      range_proof_balance: rpBalanceStr,
      eph_pub: bytesToBase64(ephPub),
      stealth_tag: bytesToHex(tag),
      enc_amount: encAmount,
      claim_pub: claimPubHex,
      amount_commitment: amountCommitmentB64,
      send_zero_proof: sendZeroProof,
    }),
  };
}

export const privateSendAhead = new ProofAhead<PrivateSendReads, PrivateSendBuilt>();

/** Proves while the review is on screen; a confirm takes the result only for the same snapshot. */
export function provePrivateSendAhead(req: PrivateSendRequest): void {
  privateSendAhead.start(privateSendInputs(req), {
    read: () => readPrivateSend(req),
    prove: (reads, ctl) => provePrivateSend(req, reads, ctl),
  });
}
