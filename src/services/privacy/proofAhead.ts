import type { TxScope } from '../network/txScope';

export type AheadOp = 'stealth';

/** What the review shows: fixed before any read. */
export interface AheadInputs {
  op: AheadOp;
  scope: TxScope;
  recipient: string;
  amountRaw: string;
  ou: string;
}

/** The inputs plus what the node said when the proof was made. */
export interface ProofSnapshot extends AheadInputs {
  nonce: number;
  cipherHash: string;
  recipientKey: string;
  policy: number;
}

export const inputsKey = (i: AheadInputs): string =>
  JSON.stringify([
    i.op,
    i.scope.networkId,
    i.scope.rpcUrl,
    i.scope.address,
    i.scope.siteKey ?? '',
    i.recipient,
    i.amountRaw,
    i.ou,
  ]);

export const snapshotKey = (s: ProofSnapshot): string =>
  JSON.stringify([inputsKey(s), s.nonce, s.cipherHash, s.recipientKey, s.policy]);

export interface AheadControl {
  step(n: number): void;
  abandoned(): boolean;
}

export class ProofAbandoned extends Error {
  constructor() {
    super('Proof abandoned');
    this.name = 'ProofAbandoned';
  }
}

interface Job<R, P> {
  key: string;
  reads: Promise<R>;
  payload: Promise<P>;
  step: number;
  dropped: boolean;
  onStep: ((n: number) => void) | null;
}

/**
 * One proof made while its review is on screen. It is used once, and only for a confirm whose
 * live snapshot equals the one it was made for; anything else drops it and proves again.
 */
export class ProofAhead<R extends { snapshot: ProofSnapshot }, P> {
  private job: Job<R, P> | null = null;

  get active(): boolean {
    return this.job !== null;
  }

  start(
    inputs: AheadInputs,
    work: { read: () => Promise<R>; prove: (reads: R, ctl: AheadControl) => Promise<P> }
  ): void {
    const key = inputsKey(inputs);
    if (this.job?.key === key) return;
    this.cancel();
    const job = { key, step: 0, dropped: false, onStep: null } as Job<R, P>;
    const ctl: AheadControl = {
      step: (n) => {
        job.step = n;
        job.onStep?.(n);
      },
      abandoned: () => job.dropped,
    };
    job.reads = work.read();
    job.payload = job.reads.then((reads) => {
      if (job.dropped) throw new ProofAbandoned();
      return work.prove(reads, ctl);
    });
    job.payload.catch(() => {});
    this.job = job;
  }

  cancel(): void {
    if (!this.job) return;
    this.job.dropped = true;
    this.job.onStep = null;
    this.job = null;
  }

  async take(live: ProofSnapshot, onStep?: (n: number) => void): Promise<P | null> {
    const job = this.job;
    this.job = null;
    if (!job) return null;
    try {
      if (job.key !== inputsKey(live)) throw new ProofAbandoned();
      const made = await job.reads;
      if (snapshotKey(made.snapshot) !== snapshotKey(live)) throw new ProofAbandoned();
      job.onStep = onStep ?? null;
      onStep?.(job.step);
      return await job.payload;
    } catch {
      job.dropped = true;
      job.onStep = null;
      return null;
    }
  }
}
