import { describe, expect, it, vi } from 'vitest';
import {
  ProofAhead,
  inputsKey,
  snapshotKey,
  type AheadControl,
  type ProofSnapshot,
} from 'src/services/privacy/proofAhead';

const snap = (over: Partial<ProofSnapshot> = {}): ProofSnapshot => ({
  op: 'stealth',
  scope: { networkId: 'mainnet', rpcUrl: 'https://octra.network', address: 'octA' },
  recipient: 'octB',
  amountRaw: '2000000',
  ou: '5000',
  nonce: 7,
  cipherHash: 'aa',
  recipientKey: 'view',
  policy: 3,
  ...over,
});

const changes: Array<[string, Partial<ProofSnapshot>]> = [
  ['network', { scope: { networkId: 'devnet', rpcUrl: 'https://octra.network', address: 'octA' } }],
  ['rpc', { scope: { networkId: 'mainnet', rpcUrl: 'https://other', address: 'octA' } }],
  [
    'address',
    { scope: { networkId: 'mainnet', rpcUrl: 'https://octra.network', address: 'octC' } },
  ],
  ['recipient', { recipient: 'octD' }],
  ['amount', { amountRaw: '2000001' }],
  ['fee', { ou: '5001' }],
  ['nonce', { nonce: 8 }],
  ['balance cipher', { cipherHash: 'bb' }],
  ['recipient view key', { recipientKey: 'other' }],
  ['proof policy', { policy: 1 }],
];

const work = (made: ProofSnapshot = snap()) => {
  let ctl: AheadControl | null = null;
  let finish: (v: string) => void = () => {};
  let fail: (e: Error) => void = () => {};
  const read = vi.fn(async () => ({ snapshot: made }));
  const prove = vi.fn(
    (_reads: { snapshot: ProofSnapshot }, c: AheadControl) =>
      new Promise<string>((ok, no) => {
        ctl = c;
        finish = ok;
        fail = no;
      })
  );
  return {
    read,
    prove,
    ctl: () => ctl!,
    finish: (v = 'payload') => finish(v),
    fail: (e: Error) => fail(e),
  };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('proof snapshot key', () => {
  it('is equal for equal snapshots', () => {
    expect(snapshotKey(snap())).toBe(snapshotKey(snap()));
  });

  it.each(changes)('changes with the %s', (_name, over) => {
    expect(snapshotKey(snap(over))).not.toBe(snapshotKey(snap()));
  });

  it('keeps fields apart', () => {
    expect(inputsKey(snap({ recipient: 'oct', amountRaw: 'B1' }))).not.toBe(
      inputsKey(snap({ recipient: 'octB', amountRaw: '1' }))
    );
  });
});

describe('proof made during the review', () => {
  it('is handed to a confirm with the same snapshot, once', async () => {
    const ahead = new ProofAhead<{ snapshot: ProofSnapshot }, string>();
    const w = work();
    ahead.start(snap(), w);
    await tick();
    w.finish();
    expect(await ahead.take(snap())).toBe('payload');
    expect(w.prove).toHaveBeenCalledTimes(1);
    expect(await ahead.take(snap())).toBeNull();
  });

  it.each(changes)('is dropped when the %s changed before confirm', async (_name, over) => {
    const ahead = new ProofAhead<{ snapshot: ProofSnapshot }, string>();
    const w = work();
    ahead.start(snap(), w);
    await tick();
    expect(await ahead.take(snap(over))).toBeNull();
    expect(w.ctl().abandoned()).toBe(true);
    expect(ahead.active).toBe(false);
  });

  it('joins a proof still running and follows its step', async () => {
    const ahead = new ProofAhead<{ snapshot: ProofSnapshot }, string>();
    const w = work();
    ahead.start(snap(), w);
    await tick();
    w.ctl().step(2);
    const steps: number[] = [];
    const taking = ahead.take(snap(), (n) => steps.push(n));
    await tick();
    w.ctl().step(3);
    w.finish();
    expect(await taking).toBe('payload');
    expect(steps).toEqual([2, 3]);
    expect(w.prove).toHaveBeenCalledTimes(1);
  });

  it('is abandoned when the review is cancelled', async () => {
    const ahead = new ProofAhead<{ snapshot: ProofSnapshot }, string>();
    const w = work();
    ahead.start(snap(), w);
    await tick();
    ahead.cancel();
    expect(w.ctl().abandoned()).toBe(true);
    w.finish();
    expect(await ahead.take(snap())).toBeNull();
  });

  it('never proves when cancelled before its reads return', async () => {
    const ahead = new ProofAhead<{ snapshot: ProofSnapshot }, string>();
    const w = work();
    ahead.start(snap(), w);
    ahead.cancel();
    await tick();
    expect(w.prove).not.toHaveBeenCalled();
  });

  it('keeps one proof for unchanged inputs and replaces it for new ones', async () => {
    const ahead = new ProofAhead<{ snapshot: ProofSnapshot }, string>();
    const first = work();
    ahead.start(snap(), first);
    ahead.start(snap(), work());
    await tick();
    expect(first.prove).toHaveBeenCalledTimes(1);
    const second = work(snap({ amountRaw: '3000000' }));
    ahead.start(snap({ amountRaw: '3000000' }), second);
    await tick();
    expect(first.ctl().abandoned()).toBe(true);
    second.finish('second');
    expect(await ahead.take(snap({ amountRaw: '3000000' }))).toBe('second');
  });

  it('gives nothing when the proof failed', async () => {
    const ahead = new ProofAhead<{ snapshot: ProofSnapshot }, string>();
    const w = work();
    ahead.start(snap(), w);
    await tick();
    w.fail(new Error('worker lost'));
    expect(await ahead.take(snap())).toBeNull();
  });

  it('gives nothing when the reads failed', async () => {
    const ahead = new ProofAhead<{ snapshot: ProofSnapshot }, string>();
    const prove = vi.fn(async () => 'payload');
    ahead.start(snap(), {
      read: async () => {
        throw new Error('rpc');
      },
      prove,
    });
    expect(await ahead.take(snap())).toBeNull();
    expect(prove).not.toHaveBeenCalled();
  });
});
