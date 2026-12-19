import type { Wallet } from 'src/types/wallet';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { networkService, privacyNetworkService } from 'src/services/network/NetworkService';
import { pvacManager } from 'src/services/pvac/PvacManager';
import { passwordManager } from 'src/services/crypto/PasswordManager';
import { getPendingKeySwitch } from 'src/services/pvac/keySwitchService';
import SetupPrivateSheet from 'src/features/wallet/home/SetupPrivateSheet';
import PrivacyScreen from 'src/features/privacy/screens/PrivacyScreen';

const wallet: Wallet = {
  address: 'octAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  privateKey: 'test',
  publicKey: 'pub',
  type: 'standard' as const,
  name: 'Test',
  id: '1',
  mnemonic: null,
  isActive: true,
  metadata: { source: 'generated' as const, createdAt: 1, isPadded: false },
};

vi.mock('src/contexts/WalletContext', () => ({
  useWallet: () => ({
    activeWallet: wallet,
    networkId: 'mainnet',
    balance: '2',
    privateBalance: '0',
    setPvacForeign: vi.fn(),
    showMessage: vi.fn(),
  }),
}));
vi.mock('src/shared/ui/Header', () => ({ default: (): null => null }));
vi.mock('src/lib/router', () => ({
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams()],
}));
vi.mock('src/hooks/privacy/usePvacBlocked', () => ({ usePvacBlocked: () => false }));
vi.mock('src/hooks/privacy/usePrivacyFees', () => ({
  usePrivacyFees: () => ({ fees: null as null, view: () => ({ state: 'loading' }) }),
}));
vi.mock('src/hooks/privacy/useClaim', () => ({
  useClaim: () => ({ privateOutputs: [] as unknown[] }),
}));

it('goes from Home setup to Check setup status to Review encrypt with only one submission', async () => {
  vi.useFakeTimers();
  const storage: Record<string, unknown> = {};
  vi.mocked(chrome.storage.local.get).mockImplementation(async () => structuredClone(storage));
  vi.mocked(chrome.storage.local.set).mockImplementation(async (items) => {
    Object.assign(storage, structuredClone(items));
  });
  vi.spyOn(passwordManager, 'suppressAutoLock').mockResolvedValue(undefined);
  vi.spyOn(passwordManager, 'resumeAutoLock').mockResolvedValue(undefined);
  vi.spyOn(pvacManager, 'initialize').mockResolvedValue(undefined);
  vi.spyOn(pvacManager, 'getPublicKeyAsync').mockResolvedValue('LOCAL');
  const submit = vi
    .spyOn(privacyNetworkService, 'registerPvacViaKeySwitch')
    .mockResolvedValue('one');
  vi.spyOn(privacyNetworkService, 'privateOperationState').mockResolvedValue({
    state: 'empty',
    cipher: null,
    layers: 0,
  });
  let key: string | null = null;
  vi.spyOn(networkService, 'jsonRpcCall').mockImplementation(async (method) => {
    if (method === 'octra_transaction') return { status: 'confirmed' };
    if (method === 'octra_pvacPubkey') return { address: wallet.address, pvac_pubkey: key };
    throw new Error(method);
  });
  const scope = { networkId: 'mainnet', address: wallet.address };
  try {
    const done = vi.fn();
    const home = render(
      <SetupPrivateSheet
        open
        wallet={wallet}
        networkId="mainnet"
        feeRaw="49000"
        onClose={vi.fn()}
        onDone={done}
      />
    );
    await act(async () => {
      fireEvent.click(screen.getByText('Turn on'));
    });
    expect(done).toHaveBeenCalledWith(true);
    home.unmount();
    const view = render(<PrivacyScreen />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByText('Set up private balance')).toBeNull();
    expect(screen.getByText('Check setup status')).toBeTruthy();
    expect(await getPendingKeySwitch(scope)).toMatchObject({ txId: 'one' });
    key = 'LOCAL';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(screen.getByText('Review encrypt')).toBeTruthy();
    expect(await getPendingKeySwitch(scope)).toBeNull();
    expect(submit).toHaveBeenCalledTimes(1);
    view.unmount();
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});
