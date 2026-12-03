import type { Abi, Address, Hash, TransactionReceipt, WalletClient } from "viem";
import { publicClient } from "./chain";

type Write = {
  address: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
};

/**
 * Simulates first, so a revert is reported before the wallet prompt, then sends and waits for the receipt.
 * The wallet itself shows the amount and destination for the user to confirm.
 */
export async function writeAndWait(wallet: WalletClient, req: Write): Promise<TransactionReceipt> {
  const account = wallet.account;
  if (!account) throw new Error("Connect a wallet first.");
  const { request } = (await publicClient.simulateContract({ ...req, account } as never)) as unknown as { request: never };
  const hash: Hash = await wallet.writeContract(request);
  return waitFor(hash);
}

export async function sendNative(wallet: WalletClient, to: Address, value: bigint): Promise<TransactionReceipt> {
  const account = wallet.account;
  if (!account) throw new Error("Connect a wallet first.");
  const hash = await wallet.sendTransaction({ account, chain: wallet.chain, to, value });
  return waitFor(hash);
}

async function waitFor(hash: Hash): Promise<TransactionReceipt> {
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`Transaction ${hash} reverted.`);
  return receipt;
}
